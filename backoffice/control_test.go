// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func TestControlRelaysInput(t *testing.T) {
	s := &server{presence: NewPresence(time.Minute), allowed: map[string]bool{"daniel.reyes": true}, store: testStore(t),
		producers: map[int64]int{}, ctl: NewControl(nil)}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	const email, tab = "ana@campus.example", "00000000-0000-4000-8000-000000000002"
	ts := &TermStream{Email: email, Tab: tab, Term: 2, Created: time.Now()}
	if err := s.store.AddStream(ctx, ts); err != nil {
		t.Fatal(err)
	}
	student := httptest.NewServer(s.presenceHandler())
	defer student.Close()
	ui := httptest.NewServer(s.uiHandler())
	defer ui.Close()
	ws := func(base, path, hdr, val string) (*websocket.Conn, error) {
		c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(base, "http")+path,
			&websocket.DialOptions{HTTPHeader: http.Header{hdr: {val}}})
		return c, err
	}
	read := func(c *websocket.Conn) ctlMsg {
		t.Helper()
		_, b, err := c.Read(ctx)
		if err != nil {
			t.Fatal(err)
		}
		var m ctlMsg
		_ = json.Unmarshal(b, &m)
		return m
	}
	adminPath := "/api/streams/" + strconv.FormatInt(ts.ID, 10) + "/control"

	// Not live: the instructor's connection gets an error.
	admin, err := ws(ui.URL, adminPath, "X-Forwarded-Preferred-Username", "daniel.reyes")
	if err != nil {
		t.Fatal(err)
	}
	if m := read(admin); m.Type != "error" {
		t.Fatalf("not live: %+v", m)
	}
	admin.CloseNow()

	s.liveMu.Lock()
	s.producers[ts.ID] = 1 // the page streams this terminal
	s.liveMu.Unlock()
	page, err := ws(student.URL, "/api/student/control/ws?tab="+tab, "X-Forwarded-Email", email)
	if err != nil {
		t.Fatal(err)
	}
	defer page.CloseNow()
	for s.ctl.page(ctlKey(email, tab)) == nil {
		time.Sleep(10 * time.Millisecond)
	}
	admin, err = ws(ui.URL, adminPath, "X-Forwarded-Preferred-Username", "daniel.reyes")
	if err != nil {
		t.Fatal(err)
	}
	if m := read(page); m.Type != "control" || !m.On || m.Term != 2 || m.By != "daniel.reyes" {
		t.Fatalf("take: %+v", m)
	}
	if m := read(admin); m.Type != "ready" {
		t.Fatalf("ready: %+v", m)
	}
	_ = admin.Write(ctx, websocket.MessageText, []byte(`{"type":"input","data":"ls\r"}`))
	if m := read(page); m.Type != "input" || m.Term != 2 || m.Data != "ls\r" {
		t.Fatalf("input: %+v", m)
	}
	_ = admin.Close(websocket.StatusNormalClosure, "")
	if m := read(page); m.Type != "control" || m.On {
		t.Fatalf("release: %+v", m)
	}

	// A malformed tab id is refused.
	other, err := ws(student.URL, "/api/student/control/ws?tab=bad", "X-Forwarded-Email", "bob@campus.example")
	if err == nil {
		other.CloseNow()
		t.Fatal("bad tab accepted")
	}
}
