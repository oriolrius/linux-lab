// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestTailnetHost(t *testing.T) {
	a, b := tailnetHost("Ana.Garcia@alumni.campus.example"), tailnetHost("ana.garcia@campus.example")
	if !strings.HasPrefix(a, "ana-garcia-") || len(a) != len("ana-garcia-")+4 {
		t.Fatalf("host %q", a)
	}
	if a == b {
		t.Fatalf("same host for two students: %q", a)
	}
	if h := tailnetHost("..@x"); !strings.HasPrefix(h, "student-") {
		t.Fatalf("host %q", h)
	}
}

func TestTailnetKeys(t *testing.T) {
	var got map[string]any
	hs := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer secret" {
			http.Error(w, "no", 401)
			return
		}
		switch r.Method + " " + r.URL.Path {
		case "POST /api/v1/preauthkey":
			json.NewDecoder(r.Body).Decode(&got)
			w.Write([]byte(`{"preAuthKey":{"id":"7","key":"hskey-auth-x"}}`))
		case "GET /api/v1/node":
			// Node 2 was made with Ana's key, then renamed by another student's page.
			fmt.Fprintf(w, `{"nodes":[{"id":"1","name":%q,"givenName":"ana-1","ipAddresses":["100.64.0.1","fd7a::1"],"online":true,"tags":["tag:student"],"user":{"name":"tagged-devices"},"registerMethod":"REGISTER_METHOD_AUTH_KEY","expiry":null,"approvedRoutes":["0.0.0.0/0"],"preAuthKey":{"id":"7","createdAt":"2026-12-09T16:34:35Z"}},`+
				`{"id":"2","name":%q,"givenName":"bob-1","online":true,"preAuthKey":{"id":"7"}}]}`, tailnetHost("ana@campus.example"), tailnetHost("bob@campus.example"))
		default:
			http.NotFound(w, r)
		}
	}))
	defer hs.Close()
	st, err := OpenStore(filepath.Join(t.TempDir(), "db"))
	if err != nil {
		t.Fatal(err)
	}
	s := &server{store: st, tailnet: &Tailnet{base: hs.URL, apiKey: "secret", tag: "tag:student", ttl: time.Minute, perHour: 2,
		http: hs.Client(), issued: map[string][]time.Time{}}}
	mux := http.NewServeMux()
	s.studentTailnetRoutes(mux)
	s.adminTailnetRoutes(mux)
	post := func(email, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", "/api/student/tailnet", strings.NewReader(body))
		if email != "" {
			r.Header.Set("X-Forwarded-Email", email)
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	if w := post("", `{}`); w.Code != 401 {
		t.Fatalf("no user: %d", w.Code)
	}
	if w := post("ana@campus.example", `{}`); w.Code != 200 || strings.Contains(w.Body.String(), "authKey") {
		t.Fatalf("no key asked: %d %s", w.Code, w.Body)
	}
	w := post("ana@campus.example", `{"key":true}`)
	var out struct{ Hostname, AuthKey string }
	json.Unmarshal(w.Body.Bytes(), &out)
	if w.Code != 200 || out.AuthKey != "hskey-auth-x" || out.Hostname != tailnetHost("ana@campus.example") {
		t.Fatalf("key: %d %s", w.Code, w.Body)
	}
	if got["reusable"] != false || got["ephemeral"] != false || got["aclTags"].([]any)[0] != "tag:student" {
		t.Fatalf("request %v", got)
	}
	post("ana@campus.example", `{"key":true}`)
	if w := post("ana@campus.example", `{"key":true}`); w.Code != 429 {
		t.Fatalf("third key in an hour: %d", w.Code)
	}
	r := httptest.NewRequest("GET", "/api/tailnet", nil)
	w = httptest.NewRecorder()
	mux.ServeHTTP(w, r)
	var nodes struct {
		Nodes       []TailnetNode
		Students    []TailnetStudent
		KeyTTL      int
		KeysPerHour int
	}
	json.Unmarshal(w.Body.Bytes(), &nodes)
	if len(nodes.Nodes) != 2 || nodes.Nodes[0].Email != "ana@campus.example" || nodes.Nodes[0].IPv4 != "100.64.0.1" || nodes.Nodes[1].Email != "" {
		t.Fatalf("nodes: %s", w.Body)
	}
	if n := nodes.Nodes[0]; n.Register != "auth key" || n.Expiry != nil || n.KeyID != "7" || n.KeyAt == nil || len(n.Approved) != 1 {
		t.Fatalf("node metadata: %s", w.Body)
	}
	// The same key id twice in this test: one row. No node identity is in the answer.
	if st := nodes.Students; len(st) != 1 || st[0].Email != "ana@campus.example" || st[0].Host != tailnetHost("ana@campus.example") || st[0].Keys != 1 || st[0].LastKey == "" || st[0].SavedAt != "" {
		t.Fatalf("students: %s", w.Body)
	}
	if nodes.KeyTTL != 60 || nodes.KeysPerHour != 2 || strings.Contains(w.Body.String(), "privkey") {
		t.Fatalf("settings: %s", w.Body)
	}
}
