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
//     connected student); the deck's other live broadcast stops
//   - POST /api/deck/slides/{id}/goto {page, clicks}: the instructor's slide and click
//   - GET /api/deck/slides/{id}: the broadcast, and how many of its students are online
//   - POST /api/deck/slides/{id}/stop: the end; the files are deleted
//
// The student's page gets {type: "slides", slides} on its control WebSocket (control.go) at the
// start, at each goto and when it connects, and {type: "slidesEnd"} at the end. It frames the
// deck from GET /api/student/slides/{id}/... (only for the students of the group, only while the
// broadcast is live) and moves it with postMessage (web/src/slides.ts).
//
// A broadcast lives in memory, its files in SLIDES_DIR: a restart of the backoffice ends them.
// The build is the instructor's own code and runs in the students' page origin (a same-origin
// frame, for the login cookie): only a program with the decks' token can upload one.
package main

import (
	"compress/gzip"
	"context"
	"crypto/rand"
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
	"strings"
	"sync"
	"time"
)

const (
	slidesBase       = "/api/student/slides/" // where the students' page reaches them (KW_STUDENT + slides/)
	slidesUploadMax  = 64 << 20               // the gzip body
	slidesUnpackMax  = 192 << 20              // the JSON in it
	slidesPendingTTL = time.Hour              // a broadcast that never went live
	slidesMax        = 20
)

var slideIDRe = regexp.MustCompile(`^[0-9a-f]{32}$`)

// Broadcast is one run of a deck's slides.
type Broadcast struct {
	ID      string    `json:"id"`
	Deck    string    `json:"deck"`
	GroupID int64     `json:"groupId"`
	Group   string    `json:"group"`
	Page    int       `json:"page"`
	Clicks  int       `json:"clicks"`
	Ready   bool      `json:"ready"` // the files are there
	Live    bool      `json:"live"`
	Created time.Time `json:"created"`
	Started time.Time `json:"started,omitzero"`
}

// studentSlides is what the student's page gets.
type studentSlides struct {
	ID     string `json:"id"`
	URL    string `json:"url,omitempty"`
	Deck   string `json:"deck,omitempty"`
	Page   int    `json:"page,omitempty"`
	Clicks int    `json:"clicks"`
}

// Slides holds the broadcasts.
type Slides struct {
	dir string
	mu  sync.Mutex
	all map[string]*Broadcast
}

// NewSlides empties dir: the broadcasts of an earlier run ended with it.
func NewSlides(dir string) (*Slides, error) {
	if err := os.RemoveAll(dir); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	return &Slides{dir: dir, all: map[string]*Broadcast{}}, nil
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
	return out
}

// drop forgets a broadcast and deletes its files.
func (h *Slides) drop(id string) (Broadcast, bool) {
	h.mu.Lock()
	b, ok := h.all[id]
	delete(h.all, id)
	h.mu.Unlock()
	if !ok {
		return Broadcast{}, false
	}
	_ = os.RemoveAll(filepath.Join(h.dir, id))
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
		h.drop(id)
	}
	raw := make([]byte, 16)
	if _, err := rand.Read(raw); err != nil {
		return nil, err
	}
	b := &Broadcast{ID: hex.EncodeToString(raw), Deck: deck, Created: time.Now()}
	h.mu.Lock()
	defer h.mu.Unlock()
	if len(h.all) >= slidesMax {
		return nil, errors.New("too many broadcasts: stop one first")
	}
	h.all[b.ID] = b
	return b, nil
}

// unpack writes the build of a broadcast: gzip of {files: [{path, data}]}.
func (h *Slides) unpack(id string, body io.Reader) error {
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
	tmp, err := os.MkdirTemp(h.dir, "up-")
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
	return nil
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
	b, ok := s.slides.drop(id)
	if !ok {
		return errNoBroadcast
	}
	log.Printf("slides %s of a deck stopped", id)
	if b.Live {
		_, err := s.sendSlides(ctx, &b, ctlMsg{Type: "slidesEnd", Slides: &studentSlides{ID: id}})
		return err
	}
	return nil
}

// deckSlideRoutes adds the deck's calls to /api/deck/ (deckHandler, polls.go).
func (s *server) deckSlideRoutes(mux *http.ServeMux) {
	fail := func(w http.ResponseWriter, err error) {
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
	at := func(r *http.Request) struct{ Page, Clicks int } {
		var in struct{ Page, Clicks int }
		_ = json.NewDecoder(io.LimitReader(r.Body, 2048)).Decode(&in)
		in.Page, in.Clicks = max(in.Page, 1), max(in.Clicks, 0)
		return in
	}
	mux.HandleFunc("POST /api/deck/slides", func(w http.ResponseWriter, r *http.Request) {
		var in struct{ Deck string }
		if json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&in) != nil || in.Deck == "" || len(in.Deck) > pollTextMax {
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
			fail(w, err)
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
				fail(w, err)
				return
			}
			name = ""
			for _, g := range groups {
				if g.ID == in.Group {
					name = g.Name
				}
			}
			if name == "" {
				fail(w, errNoGroup)
				return
			}
		}
		id := r.PathValue("id")
		s.slides.mu.Lock()
		b, ok := s.slides.all[id]
		var others []string
		if ok && b.Ready {
			for o, x := range s.slides.all {
				if o != id && x.Deck == b.Deck {
					others = append(others, o)
				}
			}
			b.GroupID, b.Group, b.Page, b.Clicks, b.Live, b.Started = in.Group, name, max(int(in.Page), 1), max(int(in.Clicks), 0), true, time.Now()
		}
		var now Broadcast
		if ok {
			now = *b
		}
		s.slides.mu.Unlock()
		if !ok {
			fail(w, errNoBroadcast)
			return
		}
		if !now.Ready {
			fail(w, errNotReady)
			return
		}
		for _, o := range others { // one live broadcast for each deck
			_ = s.stopSlides(r.Context(), o)
		}
		n, err := s.sendSlides(r.Context(), &now, slidesMsg(&now))
		if err != nil {
			fail(w, err)
			return
		}
		log.Printf("slides %s of a deck live for group %d (%d online)", id, now.GroupID, n)
		writeJSON(w, map[string]any{"broadcast": now, "online": n})
	})
	mux.HandleFunc("POST /api/deck/slides/{id}/goto", func(w http.ResponseWriter, r *http.Request) {
		in := at(r)
		s.slides.mu.Lock()
		b, ok := s.slides.all[r.PathValue("id")]
		var now Broadcast
		if ok && b.Live {
			b.Page, b.Clicks = in.Page, in.Clicks
			now = *b
		}
		s.slides.mu.Unlock()
		switch {
		case !ok:
			fail(w, errNoBroadcast)
		case !now.Live:
			fail(w, errNotLive)
		default:
			if _, err := s.sendSlides(r.Context(), &now, slidesMsg(&now)); err != nil {
				fail(w, err)
				return
			}
			w.WriteHeader(http.StatusNoContent)
		}
	})
	mux.HandleFunc("GET /api/deck/slides/{id}", func(w http.ResponseWriter, r *http.Request) {
		b, ok := s.slides.get(r.PathValue("id"))
		if !ok {
			fail(w, errNoBroadcast)
			return
		}
		online := 0
		if gets, err := s.memberTest(r.Context(), b.GroupID); err == nil {
			for email := range s.ctl.connected() {
				if gets(email) {
					online++
				}
			}
		}
		writeJSON(w, map[string]any{"broadcast": b, "online": online})
	})
	mux.HandleFunc("POST /api/deck/slides/{id}/stop", func(w http.ResponseWriter, r *http.Request) {
		if err := s.stopSlides(r.Context(), r.PathValue("id")); err != nil {
			fail(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
}

// studentSlideRoutes serves the build of a live broadcast to its students.
func (s *server) studentSlideRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/student/slides/{id}/{file...}", func(w http.ResponseWriter, r *http.Request) {
		email := strings.ToLower(r.Header.Get("X-Forwarded-Email"))
		id := r.PathValue("id")
		if email == "" {
			http.Error(w, "no user", http.StatusUnauthorized)
			return
		}
		if s.slides == nil || !slideIDRe.MatchString(id) {
			http.NotFound(w, r)
			return
		}
		b, ok := s.slides.get(id)
		if !ok || !b.Live {
			http.Error(w, "this presentation ended", http.StatusGone)
			return
		}
		if gets, err := s.memberTest(r.Context(), b.GroupID); err != nil || !gets(email) {
			http.NotFound(w, r)
			return
		}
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
		if strings.HasPrefix(file, "assets/") {
			h.Set("Cache-Control", "private, max-age=86400")
		} else {
			h.Set("Cache-Control", "private, no-cache")
		}
		f, err := os.DirFS(filepath.Join(s.slides.dir, id)).Open(file)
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
	})
}
