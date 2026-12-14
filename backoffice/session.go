// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

// One console session per student: a student uses the console in one page (one browser
// tab) at a time, so their machine, tailnet node and keys are never in two places.
//
//   - POST /api/student/session {tab, takeover} (console page, through its oauth2-proxy,
//     before the machine boots; web/src/seat.ts): 200 {ok: true} when this tab now holds
//     the student's session. 409 {other: {since, userAgent, ip}} when another live tab
//     holds it; the page asks the student, and with takeover=true this tab takes the
//     session: the other tab gets {type: "ended"} on its control WebSocket (control.go)
//     and 409 {ended: true} on its next heartbeat, and stops.
//
// A session is live while its tab sends heartbeats (presence.go) or claimed it less than
// the presence TTL ago; "bye" (the page closed) ends it at once. Sessions are in memory:
// after a restart of the backoffice the next claim of each student wins.
package main

import (
	"encoding/json"
	"io"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"
)

type seat struct {
	tab       string
	since     time.Time
	userAgent string
	ip        string
}

// Seats holds each student's session (the tab that holds it) and the tabs that lost theirs.
type Seats struct {
	mu    sync.Mutex
	by    map[string]*seat     // email -> the session
	ended map[string]time.Time // tab -> when another tab took its session
}

func NewSeats() *Seats { return &Seats{by: map[string]*seat{}, ended: map[string]time.Time{}} }

// claim gives the student's session to tab, unless another live tab holds it and takeover
// is false: then it returns that session. With takeover it returns the tab that lost it.
func (s *Seats) claim(email, tab, ua, ip string, takeover bool, live func(tab string) bool, now time.Time, ttl time.Duration) (other *seat, lost string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for t, at := range s.ended {
		if now.Sub(at) > time.Hour {
			delete(s.ended, t)
		}
	}
	if cur := s.by[email]; cur != nil && cur.tab != tab && (live(cur.tab) || now.Sub(cur.since) < ttl) {
		if !takeover {
			c := *cur
			return &c, ""
		}
		lost = cur.tab
		s.ended[lost] = now
	}
	delete(s.ended, tab)
	s.by[email] = &seat{tab: tab, since: now, userAgent: trunc(ua, 300), ip: ip}
	return nil, lost
}

// isEnded says whether another tab took this tab's session.
func (s *Seats) isEnded(tab string) bool {
	if s == nil {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	_, ok := s.ended[tab]
	return ok
}

// release ends the student's session when tab holds it (the page closed).
func (s *Seats) release(email, tab string) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if cur := s.by[email]; cur != nil && cur.tab == tab {
		delete(s.by, email)
	}
}

// liveTab says whether the presence knows the tab (a heartbeat younger than the TTL).
func (p *Presence) liveTab(id string, now time.Time) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	t, ok := p.tabs[id]
	return ok && now.Sub(t.LastSeen) <= p.ttl
}

func (s *server) studentSessionRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/student/session", func(w http.ResponseWriter, r *http.Request) {
		email := strings.ToLower(r.Header.Get("X-Forwarded-Email"))
		if email == "" {
			http.Error(w, "no user", http.StatusUnauthorized)
			return
		}
		var in struct {
			Tab      string `json:"tab"`
			Takeover bool   `json:"takeover"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 1024)).Decode(&in); err != nil || !tabIDRe.MatchString(in.Tab) {
			http.Error(w, "bad body", http.StatusBadRequest)
			return
		}
		now := time.Now()
		other, lost := s.seats.claim(email, in.Tab, r.UserAgent(), clientIP(r), in.Takeover,
			func(t string) bool { return s.presence.liveTab(t, now) }, now, s.presence.ttl)
		w.Header().Set("Cache-Control", "no-store")
		if other != nil {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusConflict)
			json.NewEncoder(w).Encode(map[string]any{"other": map[string]any{"since": other.since, "userAgent": other.userAgent, "ip": other.ip}})
			return
		}
		if lost != "" {
			log.Printf("session: %s moved from tab %s to tab %s", email, lost, in.Tab)
			if p := s.ctl.page(ctlKey(email, lost)); p != nil {
				go p.send(ctlMsg{Type: "ended"})
			}
		}
		writeJSON(w, map[string]any{"ok": true})
	})
}
