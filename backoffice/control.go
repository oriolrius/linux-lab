// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

// Instructor control of a student's terminals: the instructor types into a
// terminal that streams live (streams.go), from the backoffice, at the same
// time as the student. No question to the student: the page shows a toast.
//
//   - GET /api/student/control/ws?tab=<tab> (console page, through its
//     oauth2-proxy): each page load keeps one WebSocket here. The backoffice
//     sends it {type: "control", term, on, by} and {type: "input", term, data};
//     the page passes the input to terminal `term` (web/src/control.ts). The polls
//     (polls.go) and the end of a session (session.go) come on it too.
//   - GET /api/streams/{id}/control (backoffice UI): the instructor's
//     WebSocket for stream `id`. Each text message from it is input for that
//     stream's terminal ({type: "input", data}). Opening it takes control,
//     closing it lets go. The page must be connected, or it closes at once
//     with an error message.
//
// What the instructor types shows in the terminal's stream and its recording
// as the terminal's output (the echo), like the student's keys.
package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

const (
	controlInputMax = 64 << 10 // bytes in one input message (a paste)
	controlPing     = 30 * time.Second
)

type ctlMsg struct {
	Type  string `json:"type"`
	Term  int    `json:"term"`
	Data  string `json:"data,omitempty"`
	On    bool   `json:"on,omitempty"`
	By    string `json:"by,omitempty"`
	Error string `json:"error,omitempty"`
	// Poll: an open poll ({type: "poll"}) or the end of one ({type: "pollClosed"}); polls.go.
	Poll *studentPoll `json:"poll,omitempty"`
	// Slides: a deck's broadcast ({type: "slides"}) or its end ({type: "slidesEnd"}); slides.go.
	Slides *studentSlides `json:"slides,omitempty"`
}

// ctlPage is one page load's control connection.
type ctlPage struct {
	c  *websocket.Conn
	mu sync.Mutex // one writer at a time
}

func (p *ctlPage) send(m ctlMsg) error {
	b, _ := json.Marshal(m)
	p.mu.Lock()
	defer p.mu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return p.c.Write(ctx, websocket.MessageText, b)
}

// ctlHold is one instructor controlling one terminal.
type ctlHold struct {
	term int
	by   string
}

// Control holds the pages' connections and who controls what.
type Control struct {
	origins []string
	mu      sync.Mutex
	pages   map[string]*ctlPage              // email|tab -> the page's connection
	holds   map[string]map[*ctlHold]struct{} // email|tab -> instructors in control
}

func NewControl(origins []string) *Control {
	return &Control{origins: origins, pages: map[string]*ctlPage{}, holds: map[string]map[*ctlHold]struct{}{}}
}

func ctlKey(email, tab string) string { return email + "|" + tab }

func (k *Control) page(key string) *ctlPage {
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.pages[key]
}

// connected gives the pages' connections by student.
func (k *Control) connected() map[string][]*ctlPage {
	k.mu.Lock()
	defer k.mu.Unlock()
	out := map[string][]*ctlPage{}
	for key, p := range k.pages {
		email, _, _ := strings.Cut(key, "|")
		out[email] = append(out[email], p)
	}
	return out
}

func (s *server) studentControlRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/student/control/ws", func(w http.ResponseWriter, r *http.Request) {
		email := strings.ToLower(r.Header.Get("X-Forwarded-Email"))
		tab := r.URL.Query().Get("tab")
		if email == "" {
			http.Error(w, "no user", http.StatusUnauthorized)
			return
		}
		if !tabIDRe.MatchString(tab) {
			http.Error(w, "bad tab", http.StatusBadRequest)
			return
		}
		c, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: s.ctl.origins})
		if err != nil {
			return
		}
		defer c.CloseNow()
		c.SetReadLimit(4 << 10)
		k, key, p := s.ctl, ctlKey(email, tab), &ctlPage{c: c}
		k.mu.Lock()
		old := k.pages[key]
		k.pages[key] = p
		var holds []ctlHold
		for h := range k.holds[key] {
			holds = append(holds, *h)
		}
		k.mu.Unlock()
		if old != nil {
			_ = old.c.Close(websocket.StatusPolicyViolation, "replaced")
		}
		defer func() {
			k.mu.Lock()
			gone := k.pages[key] == p
			if gone {
				delete(k.pages, key)
			}
			k.mu.Unlock()
			if gone && s.slides != nil { // the tab's slides show no more (slides.go)
				s.slides.dropTab(email, tab)
			}
		}()
		// A page that connects again learns who still has control.
		for _, h := range holds {
			_ = p.send(ctlMsg{Type: "control", Term: h.term, On: true, By: h.by})
		}
		// And a student who connects while a poll is open gets it.
		s.pushOpenPolls(r.Context(), email, p)
		s.pushSlides(r.Context(), email, p) // and the instructor's slides
		s.notifyAttendance(r.Context(), map[string][]*ctlPage{email: {p}})
		ctx, cancel := context.WithCancel(r.Context())
		defer cancel()
		go func() {
			t := time.NewTicker(controlPing)
			defer t.Stop()
			for {
				select {
				case <-ctx.Done():
					return
				case <-t.C:
					pctx, pc := context.WithTimeout(ctx, 10*time.Second)
					err := c.Ping(pctx)
					pc()
					if err != nil {
						cancel()
						return
					}
				}
			}
		}()
		for { // the page sends nothing; reading serves pings and the close
			if _, _, err := c.Read(ctx); err != nil {
				return
			}
		}
	})
}

func (s *server) adminControlRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/streams/{id}/control", func(w http.ResponseWriter, r *http.Request) {
		id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
		t, err := s.store.Stream(r.Context(), id)
		if err != nil || t == nil {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		by := r.Header.Get("X-Forwarded-Preferred-Username")
		c, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: s.ctl.origins})
		if err != nil {
			return
		}
		defer c.CloseNow()
		c.SetReadLimit(controlInputMax + 1024)
		k, key := s.ctl, ctlKey(t.Email, t.Tab)
		fail := func(msg string) {
			b, _ := json.Marshal(ctlMsg{Type: "error", Error: msg})
			ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
			defer cancel()
			_ = c.Write(ctx, websocket.MessageText, b)
			_ = c.Close(websocket.StatusNormalClosure, msg)
		}
		if !s.streaming(id) || k.page(key) == nil {
			fail("the terminal is not live: the student's page is closed or not connected")
			return
		}
		h := &ctlHold{term: t.Term, by: by}
		k.mu.Lock()
		if k.holds[key] == nil {
			k.holds[key] = map[*ctlHold]struct{}{}
		}
		k.holds[key][h] = struct{}{}
		k.mu.Unlock()
		log.Printf("control: %s took terminal %d of %s (stream %d)", by, t.Term, t.Email, id)
		if p := k.page(key); p != nil {
			_ = p.send(ctlMsg{Type: "control", Term: t.Term, On: true, By: by})
		}
		defer func() {
			k.mu.Lock()
			delete(k.holds[key], h)
			if len(k.holds[key]) == 0 {
				delete(k.holds, key)
			}
			k.mu.Unlock()
			if p := k.page(key); p != nil {
				_ = p.send(ctlMsg{Type: "control", Term: t.Term, On: false, By: by})
			}
			log.Printf("control: %s let go of terminal %d of %s (stream %d)", by, t.Term, t.Email, id)
		}()
		b, _ := json.Marshal(ctlMsg{Type: "ready", Term: t.Term})
		if err := c.Write(r.Context(), websocket.MessageText, b); err != nil {
			return
		}
		for {
			typ, data, err := c.Read(r.Context())
			if err != nil {
				return
			}
			if typ != websocket.MessageText {
				continue
			}
			var m ctlMsg
			if json.Unmarshal(data, &m) != nil || m.Type != "input" || m.Data == "" || len(m.Data) > controlInputMax {
				continue
			}
			p := k.page(key)
			if p == nil || !s.streaming(id) {
				fail("the student's page is gone")
				return
			}
			if err := p.send(ctlMsg{Type: "input", Term: t.Term, Data: m.Data}); err != nil {
				fail("the student's page did not take the input")
				return
			}
		}
	})
}
