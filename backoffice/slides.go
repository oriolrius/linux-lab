// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

// Slides from a Slidev deck (slidev-addon/, LabBroadcast): the instructor broadcasts the deck,
// and it opens in the Web window of each student of the chosen group, on the instructor's
// slide and click. The students cannot leave it: the deck follows the instructor.
//
// The deck's program builds the deck (slidev build, without the speaker notes, with the memory
// router) and calls /api/deck/ with the decks' token, as for the polls (polls.go):
//   - POST /api/deck/slides {deck}: a new broadcast, not live yet; gives {id, base}, the base
//     path that the build must have
//   - PUT /api/deck/slides/{id}/files: the build, gzip of the JSON {files: [{path, data}]}
//     (data in base64); index.html is needed
//   - POST /api/deck/slides/{id}/start {group, page, clicks}: goes live for the group (0: every
//     connected student); the deck's other live broadcast ends
//   - POST /api/deck/slides/{id}/goto {page, clicks}: the instructor's slide and click
//   - GET /api/deck/slides/{id}: the broadcast, how many of its students are online and how
//     many watch
//   - POST /api/deck/slides/{id}/stop: the end; the files are deleted
//
// The student's page gets {type: "slides", slides} on its control WebSocket (control.go) at the
// start, at each goto and when it connects, and {type: "slidesEnd"} at the end. It frames the
// deck from GET /api/student/slides/{id}/... (only for the students of the group, only while the
// broadcast is live), moves it with postMessage (web/src/slides.ts), and says whether the slides
// show: POST /api/student/slides/{id}/view {tab, on}. A tab whose control connection closes
// watches no more.
//
// The instructors' page (UI listener): GET /api/slides (the live broadcasts with each student's
// state, and the ended ones), POST /api/slides/{id}/stop, DELETE /api/slides/{id} (an ended one),
// and GET /api/student/slides/{id}/... (the build of a live broadcast, at its base path, for the
// preview of the page Now; for any instructor, whatever the group).
//
// The broadcasts are in the table slide_broadcast, their builds in SLIDES_DIR: a restart of the
// backoffice keeps them. An ended broadcast keeps its row (deck, group, times, the most students
// that watched at once) and loses its files. The build is the instructor's own code and runs in
// the students' page origin (a same-origin frame, for the login cookie): only a program with the
// decks' token can upload one.
package main

import (
	"compress/gzip"
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	slidesBase       = "/api/student/slides/" // where the students' page reaches them (KW_STUDENT + slides/)
	slidesUploadMax  = 64 << 20               // the gzip body
	slidesUnpackMax  = 192 << 20              // the JSON in it
	slidesPendingTTL = time.Hour              // a broadcast that never went live
	slidesMax        = 20                     // broadcasts not ended
	slidesRecent     = 50                     // ended broadcasts on the instructors' page
)

var slideIDRe = regexp.MustCompile(`^[0-9a-f]{32}$`)

// Broadcast is one run of a deck's slides.
type Broadcast struct {
	ID      string     `json:"id"`
	Deck    string     `json:"deck"`
	GroupID int64      `json:"groupId"`
	Group   string     `json:"group"`
	Page    int        `json:"page"`
	Clicks  int        `json:"clicks"`
	Ready   bool       `json:"ready"` // the files are there
	Live    bool       `json:"live"`
	Created time.Time  `json:"created"`
	Started *time.Time `json:"started,omitempty"`
	Ended   *time.Time `json:"ended,omitempty"`
	Peak    int        `json:"peak"` // the most students that watched at once
	// PresentationID: the run of the deck that the broadcast is part of (presentations.go).
	PresentationID int64 `json:"presentationId"`
}

// studentSlides is what the student's page gets.
type studentSlides struct {
	ID     string `json:"id"`
	URL    string `json:"url,omitempty"`
	Deck   string `json:"deck,omitempty"`
	Page   int    `json:"page,omitempty"`
	Clicks int    `json:"clicks"`
}

// Slides holds the broadcasts that did not end, and who watches them.
type Slides struct {
	dir string
	db  *sql.DB
	mu  sync.Mutex
	all map[string]*Broadcast
	// views: broadcast -> email -> tab -> since: the tabs whose Web window shows the slides.
	views map[string]map[string]map[string]time.Time
}

func (s *Store) migrateSlides() error {
	_, err := s.db.Exec(`CREATE TABLE IF NOT EXISTS slide_broadcast (
		id TEXT PRIMARY KEY,
		deck TEXT NOT NULL,
		group_id INTEGER NOT NULL DEFAULT 0,
		group_name TEXT NOT NULL DEFAULT '',
		page INTEGER NOT NULL DEFAULT 1,
		clicks INTEGER NOT NULL DEFAULT 0,
		ready INTEGER NOT NULL DEFAULT 0,
		live INTEGER NOT NULL DEFAULT 0,
		created_at TEXT NOT NULL,
		started_at TEXT NOT NULL DEFAULT '',
		ended_at TEXT NOT NULL DEFAULT '',
		peak INTEGER NOT NULL DEFAULT 0
	);
	CREATE INDEX IF NOT EXISTS slide_broadcast_ended ON slide_broadcast(ended_at, started_at);`)
	return err
}

func scanBroadcasts(rows *sql.Rows, err error) ([]Broadcast, error) {
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Broadcast
	for rows.Next() {
		var b Broadcast
		var created, started, ended string
		if err := rows.Scan(&b.ID, &b.Deck, &b.GroupID, &b.Group, &b.Page, &b.Clicks, &b.Ready, &b.Live, &created, &started, &ended, &b.Peak, &b.PresentationID); err != nil {
			return nil, err
		}
		b.Created, _ = time.Parse(time.RFC3339Nano, created)
		b.Started, b.Ended = pts(started), pts(ended)
		out = append(out, b)
	}
	return out, rows.Err()
}

const broadcastCols = `id, deck, group_id, group_name, page, clicks, ready, live, created_at, started_at, ended_at, peak, presentation_id`

// NewSlides reads the broadcasts that did not end, and deletes the files of the others.
func NewSlides(dir string, st *Store) (*Slides, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	h := &Slides{dir: dir, db: st.db, all: map[string]*Broadcast{}, views: map[string]map[string]map[string]time.Time{}}
	l, err := scanBroadcasts(st.db.Query(`SELECT ` + broadcastCols + ` FROM slide_broadcast WHERE ended_at = ''`))
	if err != nil {
		return nil, err
	}
	for i := range l {
		b := &l[i]
		if _, err := os.Stat(filepath.Join(dir, b.ID, "index.html")); b.Ready && err != nil {
			b.Ready = false // the files are gone (another SLIDES_DIR)
		}
		if b.Live && !b.Ready {
			b.Live = false
		}
		h.all[b.ID] = b
	}
	for id, b := range h.all {
		if !b.Live && (!b.Ready || time.Since(b.Created) > slidesPendingTTL) {
			h.end(id)
		}
	}
	entries, _ := os.ReadDir(dir)
	for _, e := range entries {
		if _, keep := h.all[e.Name()]; !keep {
			_ = os.RemoveAll(filepath.Join(dir, e.Name()))
		}
	}
	return h, nil
}

func (h *Slides) save(b *Broadcast) {
	started, ended := "", ""
	if b.Started != nil {
		started = ts(*b.Started)
	}
	if b.Ended != nil {
		ended = ts(*b.Ended)
	}
	_, err := h.db.Exec(`INSERT INTO slide_broadcast (`+broadcastCols+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET group_id = excluded.group_id, group_name = excluded.group_name, page = excluded.page,
		clicks = excluded.clicks, ready = excluded.ready, live = excluded.live, started_at = excluded.started_at,
		ended_at = excluded.ended_at, peak = excluded.peak, presentation_id = excluded.presentation_id`,
		b.ID, b.Deck, b.GroupID, b.Group, b.Page, b.Clicks, b.Ready, b.Live, ts(b.Created), started, ended, b.Peak, b.PresentationID)
	if err != nil {
		log.Printf("slides: %v", err)
	}
}

func (h *Slides) get(id string) (Broadcast, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	b, ok := h.all[id]
	if !ok {
		return Broadcast{}, false
	}
	return *b, true
}

func (h *Slides) live() []Broadcast {
	h.mu.Lock()
	defer h.mu.Unlock()
	var out []Broadcast
	for _, b := range h.all {
		if b.Live {
			out = append(out, *b)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Started.After(*out[j].Started) })
	return out
}

// end ends a broadcast and deletes its files. One that never went live leaves no row.
func (h *Slides) end(id string) (Broadcast, bool) {
	h.mu.Lock()
	b, ok := h.all[id]
	delete(h.all, id)
	delete(h.views, id)
	h.mu.Unlock()
	if !ok {
		return Broadcast{}, false
	}
	_ = os.RemoveAll(filepath.Join(h.dir, id))
	if b.Started == nil {
		if _, err := h.db.Exec(`DELETE FROM slide_broadcast WHERE id = ?`, id); err != nil {
			log.Printf("slides: %v", err)
		}
	} else {
		now := time.Now()
		b.Ended, b.Live, b.Ready = &now, false, false
		h.save(b)
		if _, err := h.db.Exec(`UPDATE presentation SET last_at = ? WHERE id = ? AND last_at < ?`, ts(now), b.PresentationID, ts(now)); err != nil {
			log.Printf("slides: %v", err)
		}
	}
	return *b, true
}

func (h *Slides) create(deck string) (*Broadcast, error) {
	var stale []string
	h.mu.Lock()
	for id, b := range h.all {
		if !b.Live && time.Since(b.Created) > slidesPendingTTL {
			stale = append(stale, id)
		}
	}
	h.mu.Unlock()
	for _, id := range stale {
		h.end(id)
	}
	raw := make([]byte, 16)
	if _, err := rand.Read(raw); err != nil {
		return nil, err
	}
	b := &Broadcast{ID: hex.EncodeToString(raw), Deck: deck, Page: 1, Created: time.Now()}
	h.mu.Lock()
	if len(h.all) >= slidesMax {
		h.mu.Unlock()
		return nil, errors.New("too many broadcasts: stop one first")
	}
	h.all[b.ID] = b
	h.save(b)
	h.mu.Unlock()
	return b, nil
}

// unpack writes the build of a broadcast: gzip of {files: [{path, data}]}.
func (h *Slides) unpack(id string, body io.Reader) error {
	if _, ok := h.get(id); !ok {
		return errNoBroadcast
	}
	z, err := gzip.NewReader(body)
	if err != nil {
		return badBuild("the body is not gzip")
	}
	var in struct {
		Files []struct {
			Path string `json:"path"`
			Data []byte `json:"data"`
		} `json:"files"`
	}
	if err := json.NewDecoder(io.LimitReader(z, slidesUnpackMax)).Decode(&in); err != nil {
		if tooBig := new(http.MaxBytesError); errors.As(err, &tooBig) {
			return err
		}
		return badBuild("bad build: " + err.Error())
	}
	index := false
	tmp, err := os.MkdirTemp(h.dir, ".up-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	for _, f := range in.Files {
		p := strings.TrimPrefix(f.Path, "/")
		if !fs.ValidPath(p) || p == "." || strings.HasPrefix(path.Base(p), ".") {
			return badBuild("bad file name: " + trunc(f.Path, 100))
		}
		index = index || p == "index.html"
		dst := filepath.Join(tmp, filepath.FromSlash(p))
		if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
			return err
		}
		if err := os.WriteFile(dst, f.Data, 0o600); err != nil {
			return err
		}
	}
	if !index {
		return badBuild("the build has no index.html")
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	b, ok := h.all[id]
	if !ok {
		return errNoBroadcast
	}
	dst := filepath.Join(h.dir, id)
	_ = os.RemoveAll(dst)
	if err := os.Rename(tmp, dst); err != nil {
		return err
	}
	b.Ready = true
	h.save(b)
	return nil
}

// view says that a tab of a student shows the slides of a live broadcast (on), or not.
func (h *Slides) view(id, email, tab string, on bool) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	b, ok := h.all[id]
	if !ok || !b.Live {
		return errNotLive
	}
	who := h.views[id]
	if who == nil {
		who = map[string]map[string]time.Time{}
		h.views[id] = who
	}
	if on {
		if who[email] == nil {
			who[email] = map[string]time.Time{}
		}
		if _, was := who[email][tab]; !was {
			who[email][tab] = time.Now()
		}
	} else if who[email] != nil {
		delete(who[email], tab)
		if len(who[email]) == 0 {
			delete(who, email)
		}
	}
	if len(who) > b.Peak {
		b.Peak = len(who)
		h.save(b)
	}
	return nil
}

// dropTab: the tab's page is gone (its control connection closed), so it watches nothing.
func (h *Slides) dropTab(email, tab string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, who := range h.views {
		if tabs := who[email]; tabs != nil {
			delete(tabs, tab)
			if len(tabs) == 0 {
				delete(who, email)
			}
		}
	}
}

// watching gives the students who watch a broadcast, with since when.
func (h *Slides) watching(id string) map[string]time.Time {
	h.mu.Lock()
	defer h.mu.Unlock()
	out := map[string]time.Time{}
	for email, tabs := range h.views[id] {
		for _, since := range tabs {
			if t, ok := out[email]; !ok || since.Before(t) {
				out[email] = since
			}
		}
	}
	return out
}

// badBuild is an upload that the deck must make again.
type badBuild string

func (e badBuild) Error() string { return string(e) }

var (
	errNoBroadcast  = errors.New("no such broadcast")
	errNotReady     = errors.New("the broadcast has no files yet")
	errNotLive      = errors.New("the broadcast is not live")
	errSlidesTooBig = errors.New("the build is too big")
)

// memberTest gives the test of who is in a group (0: every student).
func (s *server) memberTest(ctx context.Context, group int64) (func(email string) bool, error) {
	if group == 0 {
		return func(string) bool { return true }, nil
	}
	groups, err := s.store.Groups(ctx)
	if err != nil {
		return nil, err
	}
	in := map[string]bool{}
	for _, g := range groups {
		if g.ID == group {
			for _, e := range g.Members {
				in[e] = true
			}
		}
	}
	return func(email string) bool { return in[strings.ToLower(email)] }, nil
}

func slidesMsg(b *Broadcast) ctlMsg {
	return ctlMsg{Type: "slides", Slides: &studentSlides{ID: b.ID, URL: slidesBase + b.ID + "/", Deck: b.Deck, Page: b.Page, Clicks: b.Clicks}}
}

// sendSlides sends a message to the connected pages of the broadcast's students; it gives how many students.
func (s *server) sendSlides(ctx context.Context, b *Broadcast, m ctlMsg) (int, error) {
	gets, err := s.memberTest(ctx, b.GroupID)
	if err != nil {
		return 0, err
	}
	n := 0
	for email, pages := range s.ctl.connected() {
		if !gets(email) {
			continue
		}
		n++
		for _, page := range pages {
			go page.send(m)
		}
	}
	return n, nil
}

// pushSlides sends a page that connects the live broadcasts of its student.
func (s *server) pushSlides(ctx context.Context, email string, page *ctlPage) {
	if s.slides == nil {
		return
	}
	for _, b := range s.slides.live() {
		if gets, err := s.memberTest(ctx, b.GroupID); err == nil && gets(email) {
			_ = page.send(slidesMsg(&b))
		}
	}
}

func (s *server) stopSlides(ctx context.Context, id string) error {
	b, ok := s.slides.end(id)
	if !ok {
		return errNoBroadcast
	}
	log.Printf("slides %s of a deck ended", id)
	if b.Started != nil {
		_, err := s.sendSlides(ctx, &b, ctlMsg{Type: "slidesEnd", Slides: &studentSlides{ID: id}})
		return err
	}
	return nil
}

// SlideStudent is a student of a live broadcast, for the instructors' page.
type SlideStudent struct {
	Email string     `json:"email"`
	Name  string     `json:"name,omitempty"`
	State string     `json:"state"` // watching, online (the lab is open, the slides do not show), offline
	Since *time.Time `json:"since,omitempty"`
}

// slideStudents gives the students of a live broadcast: the group's members, or (group 0) the
// connected students; watching first.
func (s *server) slideStudents(ctx context.Context, b *Broadcast) ([]SlideStudent, error) {
	live := s.ctl.connected()
	seen := s.slides.watching(b.ID)
	emails := map[string]bool{}
	if b.GroupID == 0 {
		for e := range live {
			emails[e] = true
		}
	} else {
		groups, err := s.store.Groups(ctx)
		if err != nil {
			return nil, err
		}
		for _, g := range groups {
			if g.ID == b.GroupID {
				for _, e := range g.Members {
					emails[e] = true
				}
			}
		}
	}
	for e := range seen {
		emails[e] = true
	}
	names := map[string]string{}
	if rows, err := s.store.db.QueryContext(ctx, `SELECT email, name FROM student_roster`); err == nil {
		for rows.Next() {
			var e, n string
			if rows.Scan(&e, &n) == nil {
				names[e] = n
			}
		}
		rows.Close()
	}
	rank := map[string]int{"watching": 0, "online": 1, "offline": 2}
	out := make([]SlideStudent, 0, len(emails))
	for e := range emails {
		st := SlideStudent{Email: e, Name: names[e], State: "offline"}
		if since, ok := seen[e]; ok {
			st.State, st.Since = "watching", &since
		} else if len(live[e]) > 0 {
			st.State = "online"
		}
		out = append(out, st)
	}
	sort.Slice(out, func(i, j int) bool {
		if rank[out[i].State] != rank[out[j].State] {
			return rank[out[i].State] < rank[out[j].State]
		}
		return out[i].Email < out[j].Email
	})
	return out, nil
}

// counts gives how many students of a broadcast are online and how many watch.
func (s *server) slideCounts(ctx context.Context, b *Broadcast) (online, watching int) {
	l, err := s.slideStudents(ctx, b)
	if err != nil {
		return 0, 0
	}
	for _, st := range l {
		if st.State != "offline" {
			online++
		}
		if st.State == "watching" {
			watching++
		}
	}
	return online, watching
}

func slidesFail(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, errNoBroadcast), errors.Is(err, errNoGroup):
		http.Error(w, err.Error(), http.StatusNotFound)
	case errors.Is(err, errNotLive):
		http.Error(w, err.Error(), http.StatusGone)
	case errors.Is(err, errNotReady):
		http.Error(w, err.Error(), http.StatusConflict)
	default:
		log.Printf("slides: %v", err)
		http.Error(w, "the backoffice failed", http.StatusInternalServerError)
	}
}

// deckSlideRoutes adds the deck's calls to /api/deck/ (deckHandler, polls.go).
func (s *server) deckSlideRoutes(mux *http.ServeMux) {
	at := func(r *http.Request) (page, clicks int) {
		var in struct{ Page, Clicks int }
		_ = json.NewDecoder(io.LimitReader(r.Body, 2048)).Decode(&in)
		return max(in.Page, 1), max(in.Clicks, 0)
	}
	mux.HandleFunc("POST /api/deck/slides", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ Deck string }
		if json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&in) != nil || strings.TrimSpace(in.Deck) == "" || len(in.Deck) > pollTextMax {
			http.Error(w, "a broadcast needs a deck", http.StatusBadRequest)
			return
		}
		b, err := s.slides.create(in.Deck)
		if err != nil {
			http.Error(w, err.Error(), http.StatusTooManyRequests)
			return
		}
		writeJSON(w, map[string]any{"id": b.ID, "base": slidesBase + b.ID + "/"})
	})
	mux.HandleFunc("PUT /api/deck/slides/{id}/files", func(w http.ResponseWriter, r *http.Request) {
		r.Body = http.MaxBytesReader(w, r.Body, slidesUploadMax)
		err := s.slides.unpack(r.PathValue("id"), r.Body)
		var tooBig *http.MaxBytesError
		var bad badBuild
		switch {
		case errors.As(err, &tooBig):
			http.Error(w, errSlidesTooBig.Error(), http.StatusRequestEntityTooLarge)
		case errors.As(err, &bad):
			http.Error(w, err.Error(), http.StatusBadRequest)
		case err != nil:
			slidesFail(w, err)
		default:
			w.WriteHeader(http.StatusNoContent)
		}
	})
	mux.HandleFunc("POST /api/deck/slides/{id}/start", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ Group, Page, Clicks int64 }
		if json.NewDecoder(io.LimitReader(r.Body, 2048)).Decode(&in) != nil {
			http.Error(w, "bad body", http.StatusBadRequest)
			return
		}
		name := "All connected students"
		if in.Group != 0 {
			groups, err := s.store.Groups(r.Context())
			if err != nil {
				slidesFail(w, err)
				return
			}
			name = ""
			for _, g := range groups {
				if g.ID == in.Group {
					name = g.Name
				}
			}
			if name == "" {
				slidesFail(w, errNoGroup)
				return
			}
		}
		id := r.PathValue("id")
		var pid int64
		if x, ok := s.slides.get(id); ok && x.Ready {
			var err error
			if x.Live && x.GroupID == in.Group && x.PresentationID != 0 {
				pid = x.PresentationID // a start again (the same group) stays in its presentation
			} else if pid, err = s.store.presentationFor(r.Context(), x.Deck, in.Group, name, time.Now()); err != nil {
				slidesFail(w, err)
				return
			}
		}
		s.slides.mu.Lock()
		b, ok := s.slides.all[id]
		var others []string
		var now Broadcast
		if ok && b.Ready {
			for o, x := range s.slides.all {
				if o != id && x.Deck == b.Deck {
					others = append(others, o)
				}
			}
			t := time.Now()
			b.GroupID, b.Group, b.Page, b.Clicks, b.Live, b.PresentationID = in.Group, name, max(int(in.Page), 1), max(int(in.Clicks), 0), true, pid
			if b.Started == nil {
				b.Started = &t
			}
			s.slides.save(b)
		}
		if ok {
			now = *b
		}
		s.slides.mu.Unlock()
		if !ok {
			slidesFail(w, errNoBroadcast)
			return
		}
		if !now.Ready {
			slidesFail(w, errNotReady)
			return
		}
		for _, o := range others { // one live broadcast for each deck
			_ = s.stopSlides(r.Context(), o)
		}
		n, err := s.sendSlides(r.Context(), &now, slidesMsg(&now))
		if err != nil {
			slidesFail(w, err)
			return
		}
		log.Printf("slides %s of a deck live for group %d (%d online)", id, now.GroupID, n)
		writeJSON(w, map[string]any{"broadcast": now, "online": n, "watching": 0})
	})
	mux.HandleFunc("POST /api/deck/slides/{id}/goto", func(w http.ResponseWriter, r *http.Request) {
		page, clicks := at(r)
		s.slides.mu.Lock()
		b, ok := s.slides.all[r.PathValue("id")]
		var now Broadcast
		if ok && b.Live {
			b.Page, b.Clicks = page, clicks
			s.slides.save(b)
			now = *b
		}
		s.slides.mu.Unlock()
		switch {
		case !ok:
			slidesFail(w, errNoBroadcast)
		case !now.Live:
			slidesFail(w, errNotLive)
		default:
			if _, err := s.sendSlides(r.Context(), &now, slidesMsg(&now)); err != nil {
				slidesFail(w, err)
				return
			}
			w.WriteHeader(http.StatusNoContent)
		}
	})
	mux.HandleFunc("GET /api/deck/slides/{id}", func(w http.ResponseWriter, r *http.Request) {
		b, ok := s.slides.get(r.PathValue("id"))
		if !ok {
			slidesFail(w, errNoBroadcast)
			return
		}
		online, watching := s.slideCounts(r.Context(), &b)
		writeJSON(w, map[string]any{"broadcast": b, "online": online, "watching": watching})
	})
	mux.HandleFunc("POST /api/deck/slides/{id}/stop", func(w http.ResponseWriter, r *http.Request) {
		if err := s.stopSlides(r.Context(), r.PathValue("id")); err != nil {
			slidesFail(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
}

// adminSlideRoutes: the Slides page of the backoffice.
func (s *server) adminSlideRoutes(mux *http.ServeMux) {
	type liveOut struct {
		Broadcast
		Students []SlideStudent `json:"students"`
	}
	mux.HandleFunc("GET /api/slides", func(w http.ResponseWriter, r *http.Request) {
		live := []liveOut{}
		for _, b := range s.slides.live() {
			l, err := s.slideStudents(r.Context(), &b)
			if err != nil {
				storeErr(w, err)
				return
			}
			live = append(live, liveOut{b, l})
		}
		ended, err := scanBroadcasts(s.store.db.QueryContext(r.Context(), `SELECT `+broadcastCols+` FROM slide_broadcast
			WHERE ended_at != '' ORDER BY started_at DESC LIMIT ?`, slidesRecent))
		if err != nil {
			storeErr(w, err)
			return
		}
		if ended == nil {
			ended = []Broadcast{}
		}
		writeJSON(w, map[string]any{"live": live, "ended": ended, "enabled": s.deckToken != ""})
	})
	mux.HandleFunc("POST /api/slides/{id}/stop", func(w http.ResponseWriter, r *http.Request) {
		if err := s.stopSlides(r.Context(), r.PathValue("id")); err != nil && !errors.Is(err, errNoBroadcast) {
			storeErr(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	// The build of a live broadcast, for the preview on the page Now: at the path that the build
	// has as its base (the students' one), on this listener, for any live broadcast.
	mux.HandleFunc("GET /api/student/slides/{id}/{file...}", func(w http.ResponseWriter, r *http.Request) {
		id := r.PathValue("id")
		if s.slides == nil || !slideIDRe.MatchString(id) {
			http.NotFound(w, r)
			return
		}
		b, ok := s.slides.get(id)
		if !ok || !b.Live {
			http.Error(w, "this presentation ended", http.StatusGone)
			return
		}
		s.serveSlideFile(w, r, b)
	})
	mux.HandleFunc("DELETE /api/slides/{id}", func(w http.ResponseWriter, r *http.Request) {
		if _, err := s.store.db.ExecContext(r.Context(), `DELETE FROM slide_broadcast WHERE id = ? AND ended_at != ''`, r.PathValue("id")); err != nil {
			storeErr(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
}

// serveSlideFile serves a file of a broadcast's build.
func (s *server) serveSlideFile(w http.ResponseWriter, r *http.Request, b Broadcast) {
	file := r.PathValue("file")
	if file == "" {
		file = "index.html"
	}
	if !fs.ValidPath(file) {
		http.NotFound(w, r)
		return
	}
	h := w.Header()
	// The console page is cross-origin isolated: its frame needs COEP too. credentialless
	// lets the deck's fonts and images from other sites load (without cookies).
	h.Set("Cross-Origin-Embedder-Policy", "credentialless")
	h.Set("Cross-Origin-Resource-Policy", "same-origin")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Content-Security-Policy", "frame-ancestors 'self'")
	h.Set("X-Frame-Options", "SAMEORIGIN") // the instructors' listener says DENY for its own pages
	if strings.HasPrefix(file, "assets/") {
		h.Set("Cache-Control", "private, max-age=86400")
	} else {
		h.Set("Cache-Control", "private, no-cache")
	}
	f, err := os.DirFS(filepath.Join(s.slides.dir, b.ID)).Open(file)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || st.IsDir() {
		http.NotFound(w, r)
		return
	}
	http.ServeContent(w, r, file, st.ModTime(), f.(io.ReadSeeker))
}

// studentSlideRoutes serves the build of a live broadcast to its students, and hears whether it shows.
func (s *server) studentSlideRoutes(mux *http.ServeMux) {
	allowed := func(w http.ResponseWriter, r *http.Request) (Broadcast, string, bool) {
		email := strings.ToLower(r.Header.Get("X-Forwarded-Email"))
		id := r.PathValue("id")
		if email == "" {
			http.Error(w, "no user", http.StatusUnauthorized)
			return Broadcast{}, "", false
		}
		if s.slides == nil || !slideIDRe.MatchString(id) {
			http.NotFound(w, r)
			return Broadcast{}, "", false
		}
		b, ok := s.slides.get(id)
		if !ok || !b.Live {
			http.Error(w, "this presentation ended", http.StatusGone)
			return Broadcast{}, "", false
		}
		if gets, err := s.memberTest(r.Context(), b.GroupID); err != nil || !gets(email) {
			http.NotFound(w, r)
			return Broadcast{}, "", false
		}
		return b, email, true
	}
	mux.HandleFunc("POST /api/student/slides/{id}/view", func(w http.ResponseWriter, r *http.Request) {
		b, email, ok := allowed(w, r)
		if !ok {
			return
		}
		var in struct {
			Tab string `json:"tab"`
			On  bool   `json:"on"`
		}
		if json.NewDecoder(io.LimitReader(r.Body, 1024)).Decode(&in) != nil || !tabIDRe.MatchString(in.Tab) {
			http.Error(w, "bad body", http.StatusBadRequest)
			return
		}
		if err := s.slides.view(b.ID, email, in.Tab, in.On); err != nil {
			slidesFail(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("GET /api/student/slides/{id}/{file...}", func(w http.ResponseWriter, r *http.Request) {
		if b, _, ok := allowed(w, r); ok {
			s.serveSlideFile(w, r, b)
		}
	})
}
