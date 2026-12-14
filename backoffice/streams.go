// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

// Terminal streams: every terminal of the console page streams its output to
// the asciinema server, live, under the student's own asciinema account.
//
// Student side (the presence listener, through the console's oauth2-proxy):
//   - POST /api/student/streams {tab, term, name, cols, rows}: the account
//     (found by email or made, asciinema.go), a new live stream titled
//     "<email> · <practice> · <stream id> · <start, UTC>", and its local id.
//   - GET /api/student/streams/{id}/ws: the page's producer WebSocket
//     (asciicast v3), passed to the server's producer endpoint. The producer
//     and run tokens stay here; only the stream's owner may connect.
//   - The practice chosen in the welcome form renames the streams of the same
//     page load (retitleTab).
//
// Admin side (the UI listener): GET /api/students, GET /api/students/{email},
// GET /api/streams/{id}/watch (the viewer WebSocket, ALiS, from the server),
// GET /api/recordings/{id}.cast (the asciicast the server made from a run).
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"
)

const maxStreamsPerTab = 12

func (s *server) studentStreamRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/student/streams", func(w http.ResponseWriter, r *http.Request) {
		email := strings.ToLower(r.Header.Get("X-Forwarded-Email"))
		if email == "" {
			http.Error(w, "no user", http.StatusUnauthorized)
			return
		}
		if s.asc == nil {
			http.Error(w, "streams are off", http.StatusNotFound)
			return
		}
		var in struct {
			Tab  string `json:"tab"`
			Term int    `json:"term"`
			Name string `json:"name"`
			Cols int    `json:"cols"`
			Rows int    `json:"rows"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 2048)).Decode(&in); err != nil || !tabIDRe.MatchString(in.Tab) ||
			in.Term < 0 || in.Term > 99 {
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
		defer cancel()
		if prev, err := s.store.StreamsOfTab(ctx, in.Tab, email); err == nil && len(prev) >= maxStreamsPerTab {
			http.Error(w, "too many streams", http.StatusTooManyRequests)
			return
		}
		_, name := s.nameOf(ctx, email)
		acc, err := s.asc.EnsureAccount(ctx, s.store, email, name)
		if err != nil {
			log.Printf("asciinema account %s: %v", email, err)
			http.Error(w, "account failed", http.StatusBadGateway)
			return
		}
		practice, _ := s.store.PracticeOfTab(ctx, in.Tab, email)
		now := time.Now()
		ns, err := s.asc.CreateStream(ctx, acc.InstallID, streamTitle(email, practice, 0, now), in.Cols, in.Rows)
		if err != nil {
			log.Printf("asciinema stream %s: %v", email, err)
			http.Error(w, "stream failed", http.StatusBadGateway)
			return
		}
		title := streamTitle(email, practice, ns.ID, now)
		if err := s.asc.SetTitle(ctx, acc.InstallID, ns.ID, title); err != nil {
			log.Printf("asciinema title %d: %v", ns.ID, err)
			title = ns.Title
		}
		t := &TermStream{Email: email, Name: name, Tab: in.Tab, Term: in.Term, TermName: trunc(in.Name, 40), Practice: practice,
			StreamID: ns.ID, PublicToken: ns.PublicToken(), ProducerToken: ns.ProducerToken(), RunToken: ns.RunToken, Title: title,
			IP: clientIP(r), UserAgent: r.UserAgent(), Created: now}
		if err := s.store.AddStream(ctx, t); err != nil {
			log.Printf("store stream: %v", err)
			http.Error(w, "store failed", http.StatusInternalServerError)
			return
		}
		log.Printf("stream %d (asciinema %d) for %s term %d%s", t.ID, ns.ID, email, in.Term, map[bool]string{true: ", new account " + acc.Username}[acc.Created])
		writeJSON(w, map[string]any{"id": t.ID, "streamId": ns.ID, "title": title})
	})

	// The producer: the page's WebSocket goes on to the server's producer endpoint.
	mux.HandleFunc("GET /api/student/streams/{id}/ws", func(w http.ResponseWriter, r *http.Request) {
		email := strings.ToLower(r.Header.Get("X-Forwarded-Email"))
		id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
		if email == "" || s.asc == nil {
			http.Error(w, "no user", http.StatusUnauthorized)
			return
		}
		t, err := s.store.Stream(r.Context(), id)
		if err != nil || t == nil || t.Email != email {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		if !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
			http.Error(w, "websocket only", http.StatusBadRequest)
			return
		}
		s.liveMu.Lock()
		busy := s.producers[id] > 0
		if !busy {
			s.producers[id]++
		}
		s.liveMu.Unlock()
		if busy {
			http.Error(w, "already streaming", http.StatusConflict)
			return
		}
		_ = s.store.StreamConnected(context.Background(), id, time.Now())
		defer func() {
			s.liveMu.Lock()
			if s.producers[id]--; s.producers[id] <= 0 {
				delete(s.producers, id)
			}
			s.liveMu.Unlock()
			_ = s.store.StreamEnded(context.Background(), id, time.Now())
		}()
		wsProxy(s.asc.producerURL(t.ProducerToken, t.RunToken)).ServeHTTP(w, r)
	})
}

// wsProxy passes a WebSocket (or any request) to one fixed URL.
func wsProxy(target *url.URL) *httputil.ReverseProxy {
	return &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.Out.URL.Scheme, pr.Out.URL.Host = target.Scheme, target.Host
			pr.Out.URL.Path, pr.Out.URL.RawPath, pr.Out.URL.RawQuery = target.Path, target.RawPath, target.RawQuery
			pr.Out.Host = target.Host
			// Only what the server needs: no cookies, no proxy headers, no origin.
			for _, h := range []string{"Cookie", "Authorization", "Origin", "X-Forwarded-Email", "X-Forwarded-User",
				"X-Forwarded-Preferred-Username", "X-Forwarded-Groups", "X-Forwarded-Access-Token", "X-Real-Ip", "X-Forwarded-For"} {
				pr.Out.Header.Del(h)
			}
		},
		ErrorLog: log.Default(),
	}
}

// retitleTab puts the practice chosen in a page load into the titles of its streams.
func (s *server) retitleTab(email, tab, practice string) {
	if s.asc == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	l, err := s.store.StreamsOfTab(ctx, tab, email)
	if err != nil || len(l) == 0 {
		return
	}
	acc, err := s.store.Account(ctx, email)
	if err != nil || acc == nil {
		return
	}
	for _, t := range l {
		if t.Practice == practice {
			continue
		}
		title := streamTitle(email, practice, t.StreamID, t.Created)
		if err := s.asc.SetTitle(ctx, acc.InstallID, t.StreamID, title); err != nil {
			log.Printf("retitle %d: %v", t.StreamID, err)
		}
		_ = s.store.SetStreamPractice(ctx, t.ID, practice, title)
	}
}

func (s *server) streaming(id int64) bool {
	s.liveMu.Lock()
	defer s.liveMu.Unlock()
	return s.producers[id] > 0
}

// StreamView is a terminal stream with what the asciinema server knows of it.
type StreamView struct {
	TermStream
	Live       bool        `json:"live"`
	Viewers    int         `json:"viewers"`
	URL        string      `json:"url"`
	Recordings []Recording `json:"recordings"`
}

func (s *server) views(ctx context.Context, l []TermStream) ([]StreamView, error) {
	ids := make([]int64, len(l))
	for i, t := range l {
		ids[i] = t.StreamID
	}
	states, err := s.asc.States(ctx, ids)
	if err != nil {
		return nil, err
	}
	recs, err := s.asc.Recordings(ctx, ids)
	if err != nil {
		return nil, err
	}
	by := map[int64][]Recording{}
	for _, r := range recs {
		by[r.StreamID] = append(by[r.StreamID], r)
	}
	out := make([]StreamView, len(l))
	for i, t := range l {
		t.Streaming = s.streaming(t.ID)
		st := states[t.StreamID]
		out[i] = StreamView{TermStream: t, Live: st.Live, Viewers: st.Viewers, URL: s.asc.public + "/s/" + t.PublicToken,
			Recordings: by[t.StreamID]}
		if out[i].Recordings == nil {
			out[i].Recordings = []Recording{}
		}
	}
	return out, nil
}

// LiveStreams lists the terminals streaming now (for /api/status).
func (s *server) liveStreams(ctx context.Context) []StreamView {
	if s.asc == nil {
		return []StreamView{}
	}
	l, err := s.store.RecentStreams(ctx, time.Now().Add(-10*time.Second))
	if err != nil {
		return []StreamView{}
	}
	var on []TermStream
	for _, t := range l {
		if s.streaming(t.ID) {
			on = append(on, t)
		}
	}
	v, err := s.views(ctx, on)
	if err != nil {
		log.Printf("live streams: %v", err)
		return []StreamView{}
	}
	return v
}

func (s *server) adminStreamRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/students", func(w http.ResponseWriter, r *http.Request) {
		rows, err := s.store.Students(r.Context())
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		accs, _ := s.store.Accounts(r.Context())
		live := map[string]bool{}
		users, _, _ := s.presence.Snapshot(time.Now())
		for _, u := range users {
			live[u.Email] = true
		}
		type row struct {
			StudentRow
			Online   bool   `json:"online"`
			Username string `json:"asciinema,omitempty"`
		}
		out := make([]row, len(rows))
		for i, x := range rows {
			out[i] = row{StudentRow: x, Online: live[x.Email], Username: accs[x.Email].Username}
		}
		writeJSON(w, map[string]any{"students": out, "practices": s.practices})
	})

	mux.HandleFunc("GET /api/students/{email}", func(w http.ResponseWriter, r *http.Request) {
		email := strings.ToLower(r.PathValue("email"))
		ctx := r.Context()
		first, name := s.nameOf(ctx, email)
		choices, err := s.store.ChoicesOf(ctx, email)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		var views []StreamView
		if s.asc != nil {
			l, err := s.store.StreamsOf(ctx, email)
			if err == nil {
				views, err = s.views(ctx, l)
			}
			if err != nil {
				http.Error(w, err.Error(), http.StatusBadGateway)
				return
			}
		}
		// Grouped by practice, in the order of PRACTICES, then the others.
		groups := map[string][]StreamView{}
		for _, v := range views {
			groups[v.Practice] = append(groups[v.Practice], v)
		}
		desks := map[string][]DesktopView{}
		if s.desk != nil {
			if l, err := s.store.DesktopsOf(ctx, email); err == nil {
				for _, v := range s.desktopViews(ctx, l) {
					desks[v.Practice] = append(desks[v.Practice], v)
					if groups[v.Practice] == nil {
						groups[v.Practice] = []StreamView{}
					}
				}
			}
		}
		type group struct {
			Practice string        `json:"practice"`
			Streams  []StreamView  `json:"streams"`
			Desktops []DesktopView `json:"desktops"`
			Seconds  float64       `json:"seconds"`
		}
		var out []group
		keys := append([]string{}, s.practices...)
		var extra []string
		for k := range groups {
			if !contains(keys, k) {
				extra = append(extra, k)
			}
		}
		sort.Strings(extra)
		for _, k := range append(keys, extra...) {
			if len(groups[k]) == 0 && len(desks[k]) == 0 {
				continue
			}
			g := group{Practice: k, Streams: groups[k], Desktops: desks[k]}
			if g.Desktops == nil {
				g.Desktops = []DesktopView{}
			}
			for _, v := range g.Streams {
				for _, rec := range v.Recordings {
					g.Seconds += rec.Duration
				}
			}
			out = append(out, g)
		}
		var acc *Account
		acc, _ = s.store.Account(ctx, email)
		live, _, _ := s.presence.Snapshot(time.Now())
		online := false
		for _, u := range live {
			online = online || u.Email == email
		}
		writeJSON(w, map[string]any{"email": email, "name": name, "firstName": first, "online": online,
			"asciinema": acc, "asciinemaUrl": s.ascUser(acc), "choices": choices, "groups": out,
			"aws": s.awsOfStudent(ctx, email), "recordings": s.recordingsOf(ctx, email)})
	})

	// A viewer's WebSocket for a stream, from the server's consumer endpoint.
	mux.HandleFunc("GET /api/streams/{id}/watch", func(w http.ResponseWriter, r *http.Request) {
		id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
		t, err := s.store.Stream(r.Context(), id)
		if err != nil || t == nil || s.asc == nil {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		wsProxy(s.asc.consumerURL(t.PublicToken)).ServeHTTP(w, r)
	})

	// A recording (asciicast file) made from one of these streams.
	mux.HandleFunc("GET /api/recordings/{file}", func(w http.ResponseWriter, r *http.Request) {
		id, err := strconv.ParseInt(strings.TrimSuffix(r.PathValue("file"), ".cast"), 10, 64)
		if err != nil || s.asc == nil {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		tok, sid, err := s.asc.RecordingToken(r.Context(), id)
		if err != nil || sid == 0 {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		u, _ := url.Parse(fmt.Sprintf("%s/a/%s.cast", s.asc.api, url.PathEscape(tok)))
		p := wsProxy(u)
		p.ModifyResponse = func(resp *http.Response) error {
			resp.Header.Del("Set-Cookie")
			resp.Header.Set("Cache-Control", "private, max-age=300")
			return nil
		}
		p.ServeHTTP(w, r)
	})
}

func (s *server) ascUser(acc *Account) string {
	if acc == nil || s.asc == nil {
		return ""
	}
	return s.asc.public + "/~" + url.PathEscape(acc.Username)
}
