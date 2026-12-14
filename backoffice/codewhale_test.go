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

// fakeLiteLLM keeps keys by hash and answers a fixed daily activity.
type fakeLiteLLM struct {
	mu       sync.Mutex
	keys     map[string]map[string]any // token -> the /key/generate body
	n        int
	activity string
}

func (f *fakeLiteLLM) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if r.Header.Get("Authorization") != "Bearer master" {
		http.Error(w, "no", 401)
		return
	}
	switch r.Method + " " + r.URL.Path {
	case "POST /key/generate":
		var in map[string]any
		json.NewDecoder(r.Body).Decode(&in)
		f.n++
		tok := fmt.Sprintf("hash%d", f.n)
		f.keys[tok] = in
		fmt.Fprintf(w, `{"key":"sk-%d","token":%q}`, f.n, tok)
	case "GET /key/info":
		if f.keys[r.URL.Query().Get("key")] == nil {
			http.Error(w, `{"error":"not found"}`, 404)
			return
		}
		w.Write([]byte(`{"info":{}}`))
	case "GET /key/list":
		out := []string{}
		for t, in := range f.keys {
			if in["key_alias"] == r.URL.Query().Get("key_alias") {
				out = append(out, t)
			}
		}
		json.NewEncoder(w).Encode(map[string]any{"keys": out})
	case "POST /key/delete":
		var in struct{ Keys []string }
		json.NewDecoder(r.Body).Decode(&in)
		for _, t := range in.Keys {
			delete(f.keys, t)
		}
		w.Write([]byte(`{}`))
	case "GET /user/daily/activity":
		w.Write([]byte(f.activity))
	default:
		http.NotFound(w, r)
	}
}

func TestCodewhaleKeys(t *testing.T) {
	f := &fakeLiteLLM{keys: map[string]map[string]any{}}
	ls := httptest.NewServer(f)
	defer ls.Close()
	st, err := OpenStore(filepath.Join(t.TempDir(), "db"))
	if err != nil {
		t.Fatal(err)
	}
	s := &server{store: st, llm: &LiteLLM{base: ls.URL, public: "https://llm.example", master: "master", models: []string{"m1", "m2"},
		mcp: []string{"mcp1"}, mcpURL: "https://llm.example/mcp/x", http: ls.Client(), cache: map[int]cached{}}}
	mux := http.NewServeMux()
	s.studentCodewhaleRoutes(mux)
	s.adminLLMRoutes(mux)
	key := func(email string) map[string]any {
		r := httptest.NewRequest("POST", "/api/student/codewhale", nil)
		r.Header.Set("X-Forwarded-Email", email)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != 200 {
			t.Fatalf("POST: %d %s", w.Code, w.Body)
		}
		var out map[string]any
		json.Unmarshal(w.Body.Bytes(), &out)
		return out
	}

	a := key("Ana@campus.example")
	if a["apiKey"] != "sk-1" || a["baseUrl"] != "https://llm.example/v1" || a["model"] != "m1" || a["mcpUrl"] != "https://llm.example/mcp/x" {
		t.Fatalf("answer %v", a)
	}
	in := f.keys["hash1"]
	if in["key_alias"] != "console-ana@campus.example" || in["user_id"] != "ana@campus.example" || in["max_budget"] != nil {
		t.Fatalf("generate %v", in)
	}
	if p, _ := in["object_permission"].(map[string]any); fmt.Sprint(p["mcp_servers"]) != "[mcp1]" {
		t.Fatalf("mcp %v", in["object_permission"])
	}
	if b := key("ana@campus.example"); b["apiKey"] != "sk-1" {
		t.Fatalf("second boot: %v", b)
	}
	// A key deleted in LiteLLM is made again.
	delete(f.keys, "hash1")
	if b := key("ana@campus.example"); b["apiKey"] != "sk-2" {
		t.Fatalf("after delete: %v", b)
	}
	key("bob@campus.example") // hash3

	// Revoke: deleted in LiteLLM, and the next boot makes a new one.
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("DELETE", "/api/llm/keys/bob@campus.example", nil))
	if w.Code != 204 || f.keys["hash3"] != nil {
		t.Fatalf("revoke: %d %v", w.Code, f.keys)
	}

	// Usage: hash1 (Ana's first key) and hash3 (Bob's revoked key) still count; "other" is not a student's.
	m := func(req, tok int) string {
		return fmt.Sprintf(`{"metrics":{"api_requests":%d,"total_tokens":%d,"prompt_tokens":%d,"completion_tokens":1,"spend":0.5}}`, req, tok, tok-1)
	}
	f.activity = `{"results":[` +
		`{"date":"2026-12-09","breakdown":{"models":{"m1":{"api_key_breakdown":{"hash1":` + m(2, 100) + `,"other":` + m(9, 999) + `}}}}},` +
		`{"date":"2026-12-10","breakdown":{"models":{"m1":{"api_key_breakdown":{"hash2":` + m(1, 10) + `}},` +
		`"MCP: lp-goto":{"api_key_breakdown":{"hash3":` + m(3, 0) + `}}}}}` +
		`],"metadata":{"has_more":false}}`
	w = httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("GET", "/api/llm?days=7", nil))
	var rep llmReport
	if err := json.Unmarshal(w.Body.Bytes(), &rep); err != nil {
		t.Fatal(err, w.Body)
	}
	if rep.Error != "" || rep.Total.Requests != 6 || rep.Total.Tokens != 110 || len(rep.Days) != 2 || len(rep.Students) != 2 {
		t.Fatalf("report %+v", rep)
	}
	ana, bob := rep.Students[0], rep.Students[1]
	if ana.Email != "ana@campus.example" || ana.Usage.Requests != 3 || !ana.Active || ana.Last != "2026-12-10" || ana.Models["m1"].Tokens != 110 || len(ana.Days) != 2 {
		t.Fatalf("ana %+v", ana)
	}
	if bob.Email != "bob@campus.example" || bob.Active || bob.Models["MCP"].Requests != 3 {
		t.Fatalf("bob %+v", bob)
	}
	if !strings.HasPrefix(rep.To, time.Now().UTC().Format("2006")) {
		t.Fatalf("to %q", rep.To)
	}
}
