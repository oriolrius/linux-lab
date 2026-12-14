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

func TestSessionOnePerStudent(t *testing.T) {
	s := &server{presence: NewPresence(90 * time.Second), seats: NewSeats(), ctl: NewControl(nil)}
	h := s.presenceHandler()
	post := func(path, email, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", path, strings.NewReader(body))
		r.Header.Set("X-Forwarded-Email", email)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	const a, b = "tab-aaaaaaaa", "tab-bbbbbbbb"
	if w := post("/api/student/session", "ana@campus.example", `{"tab":"`+a+`"}`); w.Code != 200 {
		t.Fatalf("first claim: %d", w.Code)
	}
	post("/api/presence/beat", "ana@campus.example", `{"tab":"`+a+`"}`)
	// A second tab is refused while the first is live, and told who holds the session.
	if w := post("/api/student/session", "ana@campus.example", `{"tab":"`+b+`"}`); w.Code != 409 || !strings.Contains(w.Body.String(), "since") {
		t.Fatalf("second claim: %d %s", w.Code, w.Body)
	}
	// Another student is not affected.
	if w := post("/api/student/session", "bob@campus.example", `{"tab":"tab-cccccccc"}`); w.Code != 200 {
		t.Fatalf("bob: %d", w.Code)
	}
	// Takeover: the first tab's heartbeat says it ended.
	if w := post("/api/student/session", "ana@campus.example", `{"tab":"`+b+`","takeover":true}`); w.Code != 200 {
		t.Fatalf("takeover: %d", w.Code)
	}
	if w := post("/api/presence/beat", "ana@campus.example", `{"tab":"`+a+`"}`); w.Code != http.StatusConflict || !strings.Contains(w.Body.String(), "ended") {
		t.Fatalf("old tab beat: %d %s", w.Code, w.Body)
	}
	if w := post("/api/presence/beat", "ana@campus.example", `{"tab":"`+b+`"}`); w.Code != 204 {
		t.Fatalf("new tab beat: %d", w.Code)
	}
	// The page closed: the session is free at once.
	post("/api/presence/bye", "ana@campus.example", `{"tab":"`+b+`"}`)
	if w := post("/api/student/session", "ana@campus.example", `{"tab":"tab-dddddddd"}`); w.Code != 200 {
		t.Fatalf("after bye: %d", w.Code)
	}
}
