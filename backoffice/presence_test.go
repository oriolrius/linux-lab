// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestPresence(t *testing.T) {
	p := NewPresence(90 * time.Second)
	t0 := time.Unix(1_000_000, 0)
	if !p.Beat("tab-aaaaaaaa", "Ana@campus.example", "ana", "192.0.2.1", "ua", true, t0) {
		t.Fatal("beat refused")
	}
	p.Beat("tab-bbbbbbbb", "ana@campus.example", "ana", "192.0.2.1", "ua", false, t0.Add(10*time.Second))
	p.Beat("tab-cccccccc", "bob@example.org", "bob", "192.0.2.2", "ua", true, t0.Add(20*time.Second))
	if p.Beat("tab-aaaaaaaa", "bob@example.org", "bob", "", "", true, t0) {
		t.Fatal("another email took over a tab id")
	}
	if p.Beat("bad id!", "x@example.org", "", "", "", true, t0) {
		t.Fatal("bad tab id accepted")
	}
	live, tabs, _ := p.Snapshot(t0.Add(30 * time.Second))
	if len(live) != 2 || tabs != 3 || live[0].Email != "ana@campus.example" || live[0].Tabs != 2 || live[0].Visible != 1 {
		t.Fatalf("snapshot: %+v tabs=%d", live, tabs)
	}
	p.Bye("tab-cccccccc", "bob@example.org", t0.Add(31*time.Second))
	live, _, seen := p.Snapshot(t0.Add(32 * time.Second))
	if len(live) != 1 || len(seen) != 2 || seen[0].Email != "bob@example.org" || seen[0].Online {
		t.Fatalf("after bye: live=%+v seen=%+v", live, seen)
	}
	live, _, _ = p.Snapshot(t0.Add(200 * time.Second)) // ttl expired
	if len(live) != 0 {
		t.Fatalf("expired tabs still live: %+v", live)
	}
}

func TestUIRequiresAllowedUser(t *testing.T) {
	s := &server{presence: NewPresence(time.Minute), allowed: map[string]bool{"daniel.reyes": true}, store: testStore(t)}
	h := s.uiHandler()
	for _, c := range []struct {
		user string
		want int
	}{{"", 403}, {"mallory", 403}, {"Daniel.Reyes", 200}} {
		r := httptest.NewRequest("GET", "/api/status", nil)
		if c.user != "" {
			r.Header.Set("X-Forwarded-Preferred-Username", c.user)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if w.Code != c.want {
			t.Errorf("user %q: got %d want %d", c.user, w.Code, c.want)
		}
	}
}

func TestPresenceEndpoint(t *testing.T) {
	s := &server{presence: NewPresence(time.Minute), store: testStore(t), practices: []string{"P1", "P2", "P3"}}
	h := s.presenceHandler()
	post := func(path, email, body string) int {
		r := httptest.NewRequest("POST", path, strings.NewReader(body))
		if email != "" {
			r.Header.Set("X-Forwarded-Email", email)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w.Code
	}
	if c := post("/api/presence/beat", "", `{"tab":"tab-aaaaaaaa"}`); c != http.StatusUnauthorized {
		t.Errorf("no email: %d", c)
	}
	if c := post("/api/presence/beat", "ana@campus.example", `{"tab":"tab-aaaaaaaa","visible":true}`); c != http.StatusNoContent {
		t.Errorf("beat: %d", c)
	}
	if c := post("/api/presence/bye", "ana@campus.example", `{"tab":"tab-aaaaaaaa"}`); c != http.StatusNoContent {
		t.Errorf("bye: %d", c)
	}
	if c := post("/api/student/practice", "ana@campus.example", `{"practice":"P9","tab":"tab-aaaaaaaa"}`); c != http.StatusBadRequest {
		t.Errorf("unknown practice: %d", c)
	}
	if c := post("/api/student/practice", "", `{"practice":"P2"}`); c != http.StatusUnauthorized {
		t.Errorf("practice without email: %d", c)
	}
	for _, p := range []string{"P1", "P2"} {
		if c := post("/api/student/practice", "Ana@campus.example", `{"practice":"`+p+`","tab":"tab-aaaaaaaa"}`); c != http.StatusNoContent {
			t.Errorf("practice %s: %d", p, c)
		}
	}
	r := httptest.NewRequest("GET", "/api/student/me", nil)
	r.Header.Set("X-Forwarded-Email", "ana@campus.example")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"last":"P2"`) || !strings.Contains(w.Body.String(), `"practices":["P1","P2","P3"]`) {
		t.Errorf("me: %d %s", w.Code, w.Body)
	}
	if l, err := s.store.Latest(r.Context()); err != nil || len(l) != 1 || l[0].Practice != "P2" || l[0].Email != "ana@campus.example" {
		t.Errorf("latest: %+v %v", l, err)
	}
	if c := post("/api/status", "ana@campus.example", ``); c != http.StatusNotFound && c != http.StatusMethodNotAllowed {
		t.Errorf("status reachable on presence port: %d", c)
	}
}

func testStore(t *testing.T) *Store {
	st, err := OpenStore(t.TempDir() + "/t.db")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.db.Close() })
	return st
}
