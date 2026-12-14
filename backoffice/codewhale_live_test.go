// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

//go:build live

package main

// Live check of the students' LiteLLM keys (go test -tags live -run TestLiveLiteLLM), with
// LITELLM_URL, LITELLM_MASTER_KEY_FILE, LITELLM_MODELS and LITELLM_MCP_SERVERS set: makes the key of a test
// address, gets the same key again, calls a model with it, reads the usage report, revokes it.

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"
)

func TestLiveLiteLLM(t *testing.T) {
	l, err := newLiteLLM()
	if err != nil || l == nil {
		t.Skipf("LiteLLM is off: %v", err)
	}
	st, err := OpenStore(filepath.Join(t.TempDir(), "db"))
	if err != nil {
		t.Fatal(err)
	}
	s := &server{store: st, llm: l}
	const email = "codewhale-live-test@example.invalid"
	ctx := context.Background()
	k1, err := s.keyFor(ctx, email)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		mux := http.NewServeMux()
		s.adminLLMRoutes(mux)
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest("DELETE", "/api/llm/keys/"+email, nil))
		if w.Code != 204 {
			t.Errorf("revoke: %d %s", w.Code, w.Body)
		}
	}()
	if k2, err := s.keyFor(ctx, email); err != nil || k2 != k1 {
		t.Fatalf("second key: %v (same: %v)", err, k2 == k1)
	}
	body, _ := json.Marshal(map[string]any{"model": l.models[0], "max_tokens": 5, "messages": []any{map[string]string{"role": "user", "content": "Say ok."}}})
	req, _ := http.NewRequest("POST", l.base+"/v1/chat/completions", bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+k1)
	req.Header.Set("Content-Type", "application/json")
	res, err := l.http.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 200 {
		t.Fatalf("chat: HTTP %d", res.StatusCode)
	}
	keys, _ := st.LLMKeys(ctx)
	days, err := l.usageDays(ctx, 2, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	rep := report(days, keys, 2, time.Now())
	t.Logf("report: %d students, total %+v", len(rep.Students), rep.Total)
}
