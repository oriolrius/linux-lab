// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

// Backoffice of the console page: who is connected now, and who has a
// Keycloak session or an account.
//
// Two listeners, each reachable only through its own oauth2-proxy:
//   - PRESENCE_ADDR (:8081): POST /api/presence/beat and /api/presence/bye (the
//     heartbeat), GET /api/student/me and POST /api/student/practice (the welcome
//     form), GET /api/student/aws (the student's own sandbox: student_aws.go), GET
//     /api/student/frame (may the Web window frame a site: frame.go), GET
//     /api/student/control/ws (the instructor's keys and the polls: control.go, polls.go), POST
//     /api/student/polls/{id}/seen and /answer (polls.go), GET /api/student/slides/{id}/ (a deck's
//     broadcast: slides.go) from the
//     console page, through the console's oauth2-proxy (the students' realm), which
//     sets X-Forwarded-Email. Only those paths are routed here.
//   - UI_ADDR (:8080): the Vue 3 page and GET /api/status, through the backoffice
//     oauth2-proxy (the staff's realm). X-Forwarded-Preferred-Username must be in
//     ALLOWED_USERS, as a second check behind the proxy's group check. /api/deck/ (the polls and slides of
//     a Slidev deck: polls.go, slides.go) is for a program: it needs DECK_TOKEN in place of a user, and the
//     proxy must let it through without a login (oauth2-proxy: --skip-auth-route=^/api/deck/).
//
// A setting that names a deployment's hosts, realm, bucket or accounts has no default: the
// backoffice stops at the start when the feature that needs it is on and it is empty.
//
// Environment: UI_ADDR, PRESENCE_ADDR, PRESENCE_TTL (default 90s), ATTENDANCE_PHOTO_TTL (default 48h: the
// longest time an attendance photo stays when the instructor does not confirm it; attendance.go), ALLOWED_USERS (the user names that may use the
// UI listener; empty: nobody), KC_CLIENT_SECRET_FILE (empty: no Keycloak data) with KC_URL and KC_REALM (the
// students' realm; no defaults), KC_CLIENT_ID, CONSOLE_CLIENT_ID (console),
// EMAIL_DOMAINS (comma-separated; the registered accounts are the users with an email there; empty: all the realm's users), DB_PATH (SQLite, default /data/backoffice.db),
// PRACTICES (the form's choices, default P1,P2,P3), TRUSTED_PROXIES (comma-separated IPs allowed to call each listener; empty = any),
// FRAME_DENY (addresses and prefixes that the Web window's frame check never calls, besides every address that is not
// public: the deployment's own public addresses, and a NAT64 prefix of its network; none: the deployment has none;
// empty: no frame check; frame.go),
// ASCIINEMA_DB_URL_FILE (the asciinema server's PostgreSQL DSN; empty: no terminal streams) with ASCIINEMA_API
// (internal URL of the server) and ASCIINEMA_URL (its public URL), both without a default. Terminal streams: streams.go.
// Desktop sessions (desktop.go): KURENTO_URL (the media server's WebSocket, wss://<host>/kurento; empty: off) with
// KURENTO_TOKEN_URL (the OpenID Connect token endpoint that gives its bearer; no default),
// KURENTO_CLIENT_ID (kurento-app), KURENTO_CLIENT_SECRET_FILE, KURENTO_TURN_URL, KURENTO_RECORDINGS (the
// recordings directory as KMS sees it, file:///recordings), DESKTOP_DIR (the same directory here, /recordings),
// WS_ORIGINS (Origin hosts allowed on the signalling and control WebSockets, besides the host of the request
// itself: control.go), DESKTOP_CLIP_MAX (6h: a longer session is
// cut into clips), DESKTOP_WORKERS (2: clips remuxed and uploaded at a time), DESKTOP_S3_ENDPOINT (the clips'
// object storage; empty: they stay in DESKTOP_DIR/final) with DESKTOP_S3_BUCKET and DESKTOP_S3_ACCESS_KEY (no
// defaults) and DESKTOP_S3_SECRET_FILE. Clips: clips.go.
// AWS Innovation Sandbox (isb.go, awsscan.go, aws_routes.go): ISB_USERNAME (the instructor's Identity
// Center user; empty: off), ISB_PASSWORD_FILE, ISB_TOTP_FILE (the base32 MFA seed), ISB_PORTAL (the sandbox's web
// UI) and ISB_ACCESS_PORTAL (the AWS access portal, https://<id>.awsapps.com/start; not needed with
// ISB_TOKEN_FILE), both without a default,
// ISB_SSO_REGION (eu-west-1), ISB_MANAGER_ROLE (the role the backoffice uses first on an account: IsbManagersPS,
// which also names <namespace>_IsbManagersPS), ISB_CDP_URL (a running browser's CDP
// endpoint, ws://isb-browser:9222: the Lightpanda sidecar), else CHROME_PATH and ISB_PROFILE_DIR (/data/isb-chrome), SCAN_EVERY (15m), COST_EVERY (6h), SCAN_REGIONS (scanned besides the ISB
// regions and the regions with spend; eu-north-1,us-east-1), AWS_SIGNIN_ISSUER (the Issuer of the console link;
// Linux Lab backoffice). Off by default, for a local simulation: ISB_TOKEN_FILE
// (both tokens from a JSON file, no browser sign-in; ISB_PASSWORD_FILE and ISB_TOTP_FILE are then not needed),
// ISB_SSO_URL (the access portal API; empty: https://portal.sso.<ISB_SSO_REGION>.amazonaws.com), AWS_ENDPOINT_URL
// (one host for every AWS service of the scan), AWS_SIGNIN_URL and AWS_CONSOLE_URL (the console link).
// Kurento page and metrics (kurento_admin.go): KURENTO_SAMPLE (15s), KURENTO_GRAFANA_URL,
// KURENTO_PAGE_URL, METRICS_ADDR (empty: no /metrics listener).
// Tailnet (tailnet.go): HEADSCALE_URL (empty: off), HEADSCALE_API_KEY_FILE, TAILNET_TAG, TAILNET_KEY_TTL,
// TAILNET_KEYS_PER_HOUR, TAILNET_PUBLIC_URL, TAILNET_DOMAIN.
// Polls and slides from a Slidev deck (polls.go, slides.go): DECK_TOKEN_FILE (the decks' token, 32 characters or more;
// empty: no /api/deck/), SLIDES_DIR (the builds of the broadcasts; default: slides beside DB_PATH).
// Codewhale's LiteLLM keys and their usage (codewhale.go): LITELLM_URL (empty: off), LITELLM_MASTER_KEY_FILE,
// LITELLM_PUBLIC_URL, LITELLM_MODELS (no default), LITELLM_MCP_SERVERS, LITELLM_MCP_URL.
package main

import (
	"context"
	"embed"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

//go:embed all:web/dist
var webFS embed.FS

func env(k, def string) string {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		return v
	}
	return def
}

// need gives a setting that has no default: the feature that `with` turns on cannot run without it.
func need(k, with string) string {
	v := env(k, "")
	if v == "" {
		log.Fatalf("%s: required with %s", k, with)
	}
	return v
}

func list(v string) (out []string) {
	for _, s := range strings.FieldsFunc(v, func(r rune) bool { return r == ',' || r == ' ' }) {
		out = append(out, strings.ToLower(strings.TrimPrefix(strings.TrimSpace(s), "@")))
	}
	return out
}

type server struct {
	presence    *Presence
	kc          *Keycloak
	allowed     map[string]bool
	started     time.Time
	store       *Store
	practices   []string
	asc         *Asciinema
	desk        *Desktops
	isb         *ISB
	scan        *Scanner
	tailnet     *Tailnet
	kmsMon      *kmsMonitor   // the Kurento sampler (kurento_admin.go); nil without desktops
	kmsEvery    time.Duration // its period
	llm         *LiteLLM
	seats       *Seats
	ctl         *Control
	deckToken   string        // the decks' token (polls.go); empty: no /api/deck/
	slides      *Slides       // the decks' broadcasts (slides.go)
	att         attNotices    // the pages told of an attendance session (attendance.go)
	attPhotoTTL time.Duration // ATTENDANCE_PHOTO_TTL: how long an unconfirmed photo stays

	liveMu    sync.Mutex
	producers map[int64]int // terminal_stream id -> open producer connections

	kcMu   sync.Mutex
	kcData KCData
}

func main() {
	ttl, err := time.ParseDuration(env("PRESENCE_TTL", "90s"))
	if err != nil {
		log.Fatalf("PRESENCE_TTL: %v", err)
	}
	s := &server{presence: NewPresence(ttl), seats: NewSeats(), allowed: map[string]bool{}, started: time.Now(), producers: map[int64]int{}}
	if s.attPhotoTTL, err = time.ParseDuration(env("ATTENDANCE_PHOTO_TTL", "48h")); err != nil || s.attPhotoTTL < time.Hour {
		log.Fatalf("ATTENDANCE_PHOTO_TTL: %q (at least 1h)", env("ATTENDANCE_PHOTO_TTL", "48h"))
	}
	for _, p := range strings.Split(env("PRACTICES", "P1,P2,P3"), ",") {
		if p = strings.TrimSpace(p); p != "" {
			s.practices = append(s.practices, p)
		}
	}
	if s.store, err = OpenStore(env("DB_PATH", "/data/backoffice.db")); err != nil {
		log.Fatalf("DB_PATH: %v", err)
	}
	s.ctl = NewControl(list(env("WS_ORIGINS", "")))
	if s.slides, err = NewSlides(env("SLIDES_DIR", filepath.Join(filepath.Dir(env("DB_PATH", "/data/backoffice.db")), "slides")), s.store); err != nil {
		log.Fatalf("SLIDES_DIR: %v", err)
	}
	if f := env("DECK_TOKEN_FILE", ""); f != "" {
		b, err := os.ReadFile(f)
		if err != nil {
			log.Fatalf("DECK_TOKEN_FILE: %v", err)
		}
		if s.deckToken = strings.TrimSpace(string(b)); len(s.deckToken) < 32 {
			log.Fatalf("DECK_TOKEN_FILE: the token must have 32 characters or more")
		}
	}
	for _, u := range list(env("ALLOWED_USERS", "")) {
		if u != "" {
			s.allowed[u] = true
		}
	}
	if len(s.allowed) == 0 {
		log.Printf("ALLOWED_USERS is empty: the UI listener refuses every user")
	}
	if f := env("KC_CLIENT_SECRET_FILE", ""); f != "" {
		b, err := os.ReadFile(f)
		if err != nil {
			log.Fatalf("KC_CLIENT_SECRET_FILE: %v", err)
		}
		s.kc = &Keycloak{base: strings.TrimRight(need("KC_URL", "KC_CLIENT_SECRET_FILE"), "/"), realm: need("KC_REALM", "KC_CLIENT_SECRET_FILE"),
			clientID: env("KC_CLIENT_ID", "console-backoffice-reader"), secret: strings.TrimSpace(string(b)),
			consoleClient: env("CONSOLE_CLIENT_ID", "console"), domains: list(env("EMAIL_DOMAINS", "")),
			http: &http.Client{Timeout: 15 * time.Second}}
	}

	if f := env("ASCIINEMA_DB_URL_FILE", ""); f != "" {
		b, err := os.ReadFile(f)
		if err != nil {
			log.Fatalf("ASCIINEMA_DB_URL_FILE: %v", err)
		}
		if s.asc, err = OpenAsciinema(strings.TrimSpace(string(b)), need("ASCIINEMA_API", "ASCIINEMA_DB_URL_FILE"),
			need("ASCIINEMA_URL", "ASCIINEMA_DB_URL_FILE")); err != nil {
			log.Fatalf("asciinema: %v", err)
		}
	}

	if u := env("KURENTO_URL", ""); u != "" {
		b, err := os.ReadFile(env("KURENTO_CLIENT_SECRET_FILE", "/run/secrets/kurento_app"))
		if err != nil {
			log.Fatalf("KURENTO_CLIENT_SECRET_FILE: %v", err)
		}
		dir := env("DESKTOP_DIR", "/recordings")
		if err := os.MkdirAll(dir+"/final", 0o2775); err != nil {
			log.Fatalf("DESKTOP_DIR: %v", err)
		}
		s.desk = &Desktops{kms: NewKurento(u, need("KURENTO_TOKEN_URL", "KURENTO_URL"),
			env("KURENTO_CLIENT_ID", "kurento-app"), strings.TrimSpace(string(b))),
			turnURL: env("KURENTO_TURN_URL", ""), kmsDir: strings.TrimRight(env("KURENTO_RECORDINGS", "file:///recordings"), "/"),
			dir: dir, finalDir: dir + "/final", live: map[int64]*deskLive{},
			origins: list(env("WS_ORIGINS", ""))}
		clipMax, err := time.ParseDuration(env("DESKTOP_CLIP_MAX", "6h"))
		if err != nil || clipMax < time.Minute {
			log.Fatalf("DESKTOP_CLIP_MAX: %q", env("DESKTOP_CLIP_MAX", "6h"))
		}
		s.desk.clipMax = clipMax
		s.desk.started = s.started
		if s.kmsEvery, err = time.ParseDuration(env("KURENTO_SAMPLE", "15s")); err != nil || s.kmsEvery < 5*time.Second {
			log.Fatalf("KURENTO_SAMPLE: %q", env("KURENTO_SAMPLE", "15s"))
		}
		s.kmsMon = &kmsMonitor{prev: map[string]kmsCount{}}
		s.desk.queue = make(chan int64, 10000)
		s.desk.inflight = map[int64]bool{}
		if ep := env("DESKTOP_S3_ENDPOINT", ""); ep != "" {
			sk, err := os.ReadFile(env("DESKTOP_S3_SECRET_FILE", "/run/secrets/s3_desktops"))
			if err != nil {
				log.Fatalf("DESKTOP_S3_SECRET_FILE: %v", err)
			}
			if s.desk.objects, err = NewClipStore(ep, need("DESKTOP_S3_BUCKET", "DESKTOP_S3_ENDPOINT"),
				need("DESKTOP_S3_ACCESS_KEY", "DESKTOP_S3_ENDPOINT"), strings.TrimSpace(string(sk))); err != nil {
				log.Fatalf("DESKTOP_S3_ENDPOINT: %v", err)
			}
		}
		workers, _ := strconv.Atoi(env("DESKTOP_WORKERS", "2"))
		s.startClipWorkers(max(1, workers))
		go s.recoverDesktops()
	}

	// A tailnet that is not set up right stays off: the rest of the backoffice runs.
	if s.tailnet, err = newTailnet(); err != nil {
		log.Printf("tailnet off: %v", err)
	}
	// So does LiteLLM (codewhale.go).
	if s.llm, err = newLiteLLM(); err != nil {
		log.Printf("litellm off: %v", err)
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if u := env("ISB_USERNAME", ""); u != "" {
		s.setupISB(ctx, u)
	}
	if s.kc != nil {
		go s.pollKeycloak(ctx)
	}
	go s.watchAttendance(ctx)
	if s.kmsMon != nil {
		go s.watchKurento(ctx, s.kmsEvery)
		if s.desk.objects != nil {
			go s.watchBucket(ctx, 10*time.Minute)
		}
	}

	trusted := list(env("TRUSTED_PROXIES", ""))
	ui := &http.Server{Addr: env("UI_ADDR", ":8080"), Handler: onlyFrom(trusted, s.uiHandler()), ReadHeaderTimeout: 10 * time.Second}
	pr := &http.Server{Addr: env("PRESENCE_ADDR", ":8081"), Handler: onlyFrom(trusted, s.presenceHandler()), ReadHeaderTimeout: 10 * time.Second}
	servers := []*http.Server{ui, pr}
	// The metrics have their own port, which no proxy publishes: the collector on the host reads it.
	if a := env("METRICS_ADDR", ""); a != "" {
		servers = append(servers, &http.Server{Addr: a, Handler: s.metricsHandler(), ReadHeaderTimeout: 10 * time.Second})
	}
	for _, srv := range servers {
		go func(srv *http.Server) {
			log.Printf("listening on %s", srv.Addr)
			if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
				log.Fatal(err)
			}
		}(srv)
	}
	<-ctx.Done()
	sctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = ui.Shutdown(sctx)
	_ = pr.Shutdown(sctx)
}

func (s *server) pollKeycloak(ctx context.Context) {
	t := time.NewTicker(15 * time.Second)
	defer t.Stop()
	for {
		c, cancel := context.WithTimeout(ctx, 20*time.Second)
		d := s.kc.Fetch(c)
		cancel()
		if d.Error != "" {
			log.Printf("keycloak: %s", d.Error)
		}
		s.kcMu.Lock()
		s.kcData = d
		s.kcMu.Unlock()
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// onlyFrom refuses callers whose address is not in the list (when the list is set).
func onlyFrom(ips []string, h http.Handler) http.Handler {
	if len(ips) == 0 {
		return h
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host, _, _ := net.SplitHostPort(r.RemoteAddr)
		if r.URL.Path != "/healthz" && !contains(ips, host) {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		h.ServeHTTP(w, r)
	})
}

func clientIP(r *http.Request) string {
	if v := r.Header.Get("X-Real-Ip"); v != "" {
		return v
	}
	if v := r.Header.Get("X-Forwarded-For"); v != "" {
		return strings.TrimSpace(strings.Split(v, ",")[0])
	}
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	return host
}

func (s *server) presenceHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "ok\n") })
	handle := func(bye bool) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			email := r.Header.Get("X-Forwarded-Email")
			if email == "" {
				http.Error(w, "no user", http.StatusUnauthorized)
				return
			}
			var in struct {
				Tab     string `json:"tab"`
				Visible bool   `json:"visible"`
			}
			if err := json.NewDecoder(io.LimitReader(r.Body, 2048)).Decode(&in); err != nil {
				http.Error(w, "bad body", http.StatusBadRequest)
				return
			}
			now := time.Now()
			if bye {
				s.presence.Bye(in.Tab, email, now)
				s.seats.release(strings.ToLower(email), in.Tab)
			} else if s.seats.isEnded(in.Tab) { // another tab took the student's session (session.go)
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusConflict)
				io.WriteString(w, `{"ended":true}`+"\n")
				return
			} else if !s.presence.Beat(in.Tab, email, r.Header.Get("X-Forwarded-Preferred-Username"),
				clientIP(r), r.UserAgent(), in.Visible, now) {
				http.Error(w, "refused", http.StatusTooManyRequests)
				return
			}
			w.WriteHeader(http.StatusNoContent)
		}
	}
	mux.HandleFunc("POST /api/presence/beat", handle(false))
	mux.HandleFunc("POST /api/presence/bye", handle(true))
	mux.HandleFunc("GET /api/student/me", func(w http.ResponseWriter, r *http.Request) {
		email := r.Header.Get("X-Forwarded-Email")
		if email == "" {
			http.Error(w, "no user", http.StatusUnauthorized)
			return
		}
		first, name := s.nameOf(r.Context(), email)
		out := map[string]any{"email": email, "name": name, "firstName": first, "practices": s.practices}
		if c, err := s.store.LastFor(r.Context(), email); err == nil && c != nil {
			out["last"] = c.Practice
		}
		if a, err := s.studentAttendance(r.Context(), email); err != nil {
			log.Printf("attendance: %v", err)
		} else if a != nil {
			out["attendance"] = a
		}
		writeJSON(w, out)
	})
	s.studentStreamRoutes(mux)
	s.studentDesktopRoutes(mux)
	s.studentControlRoutes(mux)
	s.studentTailnetRoutes(mux)
	s.studentCodewhaleRoutes(mux)
	s.studentSessionRoutes(mux)
	s.studentAWSRoutes(mux)
	s.studentFrameRoutes(mux)
	s.studentPollRoutes(mux)
	s.studentSlideRoutes(mux)
	s.studentAttendanceRoutes(mux)
	mux.HandleFunc("POST /api/student/practice", func(w http.ResponseWriter, r *http.Request) {
		email := r.Header.Get("X-Forwarded-Email")
		if email == "" {
			http.Error(w, "no user", http.StatusUnauthorized)
			return
		}
		var in struct {
			Practice string `json:"practice"`
			Tab      string `json:"tab"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 2048)).Decode(&in); err != nil {
			http.Error(w, "bad practice", http.StatusBadRequest)
			return
		}
		// While an attendance session is on, its name is the only workshop (attendance.go).
		if ok, err := s.practiceAllowed(r.Context(), email, in.Practice); err != nil {
			storeErr(w, err)
			return
		} else if !ok {
			http.Error(w, "bad practice", http.StatusBadRequest)
			return
		}
		if !tabIDRe.MatchString(in.Tab) {
			in.Tab = ""
		}
		_, name := s.nameOf(r.Context(), email)
		c := Choice{Email: email, Name: name, Practice: in.Practice, Tab: in.Tab, IP: clientIP(r), UserAgent: r.UserAgent(), At: time.Now()}
		if err := s.store.Add(r.Context(), c); err != nil {
			log.Printf("store: %v", err)
			http.Error(w, "store failed", http.StatusInternalServerError)
			return
		}
		log.Printf("practice %s chose %s", email, in.Practice)
		if in.Tab != "" {
			go s.retitleTab(email, in.Tab, in.Practice)
			go s.retitleDesktops(email, in.Tab, in.Practice)
		}
		w.WriteHeader(http.StatusNoContent)
	})
	return mux
}

func (s *server) uiHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "ok\n") })
	mux.HandleFunc("GET /api/status", func(w http.ResponseWriter, r *http.Request) {
		now := time.Now()
		live, tabs, seen := s.presence.Snapshot(now)
		s.kcMu.Lock()
		kc := s.kcData
		s.kcMu.Unlock()
		latest, err1 := s.store.Latest(r.Context())
		recent, err2 := s.store.Recent(r.Context(), 200)
		dbErr := ""
		if err := errors.Join(err1, err2); err != nil {
			dbErr = err.Error()
		}
		writeJSON(w, map[string]any{
			"now": now, "since": s.started, "viewer": r.Header.Get("X-Forwarded-Preferred-Username"),
			"live": map[string]any{"users": live, "count": len(live), "tabs": tabs},
			"seen": seen, "keycloak": kc, "keycloakEnabled": s.kc != nil,
			"practices": s.practices, "choices": map[string]any{"latest": latest, "recent": recent, "error": dbErr},
			"streams": s.liveStreams(r.Context()), "streamsEnabled": s.asc != nil,
			"desktops": s.liveDesktops(r.Context()), "desktopsEnabled": s.desk != nil,
		})
	})
	s.adminStreamRoutes(mux)
	s.adminDesktopRoutes(mux)
	s.adminControlRoutes(mux)
	s.adminGroupRoutes(mux)
	s.adminPollRoutes(mux)
	s.adminSlideRoutes(mux)
	s.adminPresentationRoutes(mux)
	s.adminAttendanceRoutes(mux)
	s.adminTailnetRoutes(mux)
	s.adminKurentoRoutes(mux)
	s.adminLLMRoutes(mux)
	s.awsRoutes(mux)
	dist, _ := fs.Sub(webFS, "web/dist")
	files := http.FileServer(http.FS(dist))
	mux.Handle("GET /", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		files.ServeHTTP(w, r)
	}))
	deck := s.deckHandler()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/deck/") { // a program with the decks' token, no user
			deck.ServeHTTP(w, r)
			return
		}
		if r.URL.Path != "/healthz" {
			u := strings.ToLower(r.Header.Get("X-Forwarded-Preferred-Username"))
			if !s.allowed[u] {
				http.Error(w, "forbidden", http.StatusForbidden)
				return
			}
		}
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "same-origin")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; font-src 'self' data:; frame-ancestors 'none'")
		mux.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(v)
}

// nameOf gives the user's first name and full name from Keycloak (the polled
// list, else a lookup); empty when unknown.
func (s *server) nameOf(ctx context.Context, email string) (first, full string) {
	s.kcMu.Lock()
	for _, u := range s.kcData.Users {
		if strings.EqualFold(u.Email, email) {
			first, full = u.FirstName, strings.TrimSpace(u.FirstName+" "+u.LastName)
		}
	}
	s.kcMu.Unlock()
	if full != "" || s.kc == nil {
		return first, full
	}
	c, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if u, err := s.kc.UserByEmail(c, email); err == nil && u != nil {
		return u.FirstName, strings.TrimSpace(u.FirstName + " " + u.LastName)
	}
	return "", ""
}
