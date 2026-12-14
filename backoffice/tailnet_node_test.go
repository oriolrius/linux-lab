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
	"sync"
	"testing"
	"time"
)

func TestTailnetOneNodePerStudent(t *testing.T) {
	var mu sync.Mutex
	var calls []string
	keys := 0
	ana := tailnetHost("ana@campus.example")
	hs := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		switch {
		case r.Method == "POST" && r.URL.Path == "/api/v1/preauthkey":
			keys++
			fmt.Fprintf(w, `{"preAuthKey":{"id":"%d","key":"hskey-%d"}}`, keys, keys)
		case r.Method == "GET" && r.URL.Path == "/api/v1/node":
			// 1 and 2: Ana's (keys 1, 2); 3: Bob's (key 3); 9: the exit node (no student's key).
			fmt.Fprintf(w, `{"nodes":[{"id":"1","name":%q,"givenName":%q,"ipAddresses":["100.64.0.1"],"preAuthKey":{"id":"1"}},`+
				`{"id":"2","name":%q,"givenName":"%s-1","ipAddresses":["100.64.0.2"],"preAuthKey":{"id":"2"}},`+
				`{"id":"3","name":"bob","givenName":"bob","ipAddresses":["100.64.0.3"],"preAuthKey":{"id":"3"}},`+
				`{"id":"9","name":"exit-node","givenName":"exit-node","ipAddresses":["100.64.0.9"],"preAuthKey":{"id":"99"}}]}`, ana, ana, ana, ana)
		default:
			calls = append(calls, r.Method+" "+r.URL.Path)
			w.Write([]byte(`{}`))
		}
	}))
	defer hs.Close()
	st, err := OpenStore(filepath.Join(t.TempDir(), "db"))
	if err != nil {
		t.Fatal(err)
	}
	s := &server{store: st, tailnet: &Tailnet{base: hs.URL, apiKey: "k", tag: "tag:student", ttl: time.Minute, perHour: 10,
		http: hs.Client(), issued: map[string][]time.Time{}}}
	mux := http.NewServeMux()
	s.studentTailnetRoutes(mux)
	post := func(path, email, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", path, strings.NewReader(body))
		r.Header.Set("X-Forwarded-Email", email)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		return w
	}
	// Ana: two keys (two browsers), Bob one.
	post("/api/student/tailnet", "ana@campus.example", `{"key":true}`)
	post("/api/student/tailnet", "ana@campus.example", `{"key":true}`)
	post("/api/student/tailnet", "bob@campus.example", `{"key":true}`)
	// The browser has Ana's node already: no key.
	if w := post("/api/student/tailnet", "ana@campus.example", `{"key":true,"have":"`+ana+`"}`); strings.Contains(w.Body.String(), "authKey") {
		t.Fatalf("key for a browser with the node: %s", w.Body)
	}
	state := `{"machineKey":"privkey:` + strings.Repeat("a", 64) + `","nodeKey":"privkey:` + strings.Repeat("b", 64) + `","discoKey":"privkey:` + strings.Repeat("c", 64) + `","authorized":true}`
	if w := post("/api/student/tailnet/node", "ana@campus.example", `{"state":{"machineKey":"x"}}`); w.Code != 400 {
		t.Fatalf("bad state: %d", w.Code)
	}
	if w := post("/api/student/tailnet/node", "ana@campus.example", `{"state":`+state+`,"ipv4":"100.64.0.2"}`); w.Code != 204 {
		t.Fatalf("node: %d %s", w.Code, w.Body)
	}
	// Node 2 is Ana's one node: node 1 deleted, node 2 renamed; Bob's and the exit node stay.
	if got := strings.Join(calls, ","); got != "DELETE /api/v1/node/1,POST /api/v1/node/2/rename/"+ana {
		t.Fatalf("calls: %s", got)
	}
	// The next boot, in any browser, gets the state and no key.
	var out map[string]json.RawMessage
	json.Unmarshal(post("/api/student/tailnet", "ana@campus.example", `{"key":true}`).Body.Bytes(), &out)
	if out["authKey"] != nil || !strings.Contains(string(out["state"]), "privkey:"+strings.Repeat("a", 64)) {
		t.Fatalf("second boot: %v", out)
	}
	// Bob cannot touch Ana's node.
	calls = nil
	post("/api/student/tailnet/node", "bob@campus.example", `{"ipv4":"100.64.0.2"}`)
	if len(calls) != 0 {
		t.Fatalf("bob changed: %v", calls)
	}
	// Forget: a key again.
	post("/api/student/tailnet/node", "ana@campus.example", `{"forget":true}`)
	if w := post("/api/student/tailnet", "ana@campus.example", `{"key":true}`); !strings.Contains(w.Body.String(), "authKey") {
		t.Fatalf("after forget: %s", w.Body)
	}
}
