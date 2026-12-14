// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

// Codewhale: each student gets a LiteLLM virtual key of their own (the proxy at LITELLM_URL), which
// the console page writes into the guest's Codewhale configuration (web/src/codewhale.ts).
// The key is named console-<email>, has user_id = the email, the models LITELLM_MODELS and
// the MCP servers LITELLM_MCP_SERVERS, and no budget and no expiry. LiteLLM keeps only a
// hash of a key, so the backoffice keeps each key (table litellm_key) and gives the same one
// at every boot; a key that LiteLLM no longer has is made again.
//
// Student side (presence listener, through the console's oauth2-proxy):
//   - POST /api/student/codewhale: {apiKey, baseUrl, model, models, mcpUrl} for the signed-in
//     student (X-Forwarded-Email).
//
// Admin side (UI listener):
//   - GET /api/llm?days=N (1-365, 30): the usage of the students' keys (LiteLLM's daily
//     activity, by key): totals, by day, by student, and by model for each student.
//   - DELETE /api/llm/keys/{email}: revokes the student's key (deleted in LiteLLM; the
//     backoffice keeps its hash, so its usage stays the student's); the next boot of the
//     student's console makes a new one.
//
// Environment: LITELLM_URL (empty: off), LITELLM_MASTER_KEY_FILE, LITELLM_PUBLIC_URL (the URL
// the guest uses, default LITELLM_URL), LITELLM_MODELS (the proxy's model names a key may use,
// comma-separated; the first is Codewhale's model; no default: LiteLLM stays off without
// it), LITELLM_MCP_SERVERS (MCP server ids the keys may use),
// LITELLM_MCP_URL (the MCP endpoint written into Codewhale's mcp.json; empty: none).
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type LiteLLM struct {
	base    string // the backoffice's URL of the proxy
	public  string // the guest's URL of the proxy
	master  string
	models  []string
	mcp     []string
	mcpURL  string
	http    *http.Client
	mu      sync.Mutex // one key made at a time per backoffice
	cacheMu sync.Mutex
	cache   map[int]cached // days -> usage
}

type cached struct {
	at   time.Time
	days []llmDay
}

func newLiteLLM() (*LiteLLM, error) {
	u := strings.TrimRight(env("LITELLM_URL", ""), "/")
	if u == "" {
		return nil, nil
	}
	b, err := os.ReadFile(env("LITELLM_MASTER_KEY_FILE", "/run/secrets/litellm_master_key"))
	if err != nil {
		return nil, fmt.Errorf("LITELLM_MASTER_KEY_FILE: %w", err)
	}
	l := &LiteLLM{base: u, public: strings.TrimRight(env("LITELLM_PUBLIC_URL", u), "/"), master: strings.TrimSpace(string(b)),
		mcpURL: env("LITELLM_MCP_URL", ""), http: &http.Client{Timeout: 30 * time.Second}, cache: map[int]cached{}}
	for _, m := range strings.Split(env("LITELLM_MODELS", ""), ",") {
		if m = strings.TrimSpace(m); m != "" {
			l.models = append(l.models, m)
		}
	}
	for _, m := range strings.Split(env("LITELLM_MCP_SERVERS", ""), ",") {
		if m = strings.TrimSpace(m); m != "" {
			l.mcp = append(l.mcp, m)
		}
	}
	if len(l.models) == 0 {
		return nil, fmt.Errorf("LITELLM_MODELS is empty")
	}
	return l, nil
}

var errNotFound = errors.New("not found")

func (l *LiteLLM) call(ctx context.Context, method, path string, in, out any) error {
	var body io.Reader
	if in != nil {
		b, err := json.Marshal(in)
		if err != nil {
			return err
		}
		body = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, l.base+path, body)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+l.master)
	req.Header.Set("Accept", "application/json") // without it LiteLLM may answer a schema-shaped placeholder
	if in != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := l.http.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(res.Body, 32<<20))
	if res.StatusCode == http.StatusNotFound {
		return errNotFound
	}
	if res.StatusCode/100 != 2 {
		return fmt.Errorf("litellm %s %s: HTTP %d: %s", method, strings.SplitN(path, "?", 2)[0], res.StatusCode, trunc(strings.TrimSpace(string(b)), 300))
	}
	if out != nil {
		return json.Unmarshal(b, out)
	}
	return nil
}

func keyAlias(email string) string { return "console-" + email }

// exists says whether LiteLLM still has the key (by its hash).
func (l *LiteLLM) exists(ctx context.Context, token string) (bool, error) {
	var out struct {
		Info map[string]any `json:"info"`
	}
	err := l.call(ctx, "GET", "/key/info?key="+url.QueryEscape(token), nil, &out)
	if errors.Is(err, errNotFound) {
		return false, nil
	}
	return err == nil, err
}

// deleteAlias deletes the keys named for the student (a key of ours the backoffice lost).
func (l *LiteLLM) deleteAlias(ctx context.Context, email string) error {
	var out struct {
		Keys []string `json:"keys"`
	}
	if err := l.call(ctx, "GET", "/key/list?key_alias="+url.QueryEscape(keyAlias(email)), nil, &out); err != nil {
		return err
	}
	if len(out.Keys) == 0 {
		return nil
	}
	return l.call(ctx, "POST", "/key/delete", map[string]any{"keys": out.Keys}, nil)
}

// newKey makes the student's key: it returns the key and its hash (LiteLLM's token).
func (l *LiteLLM) newKey(ctx context.Context, email string) (key, token string, err error) {
	if err := l.deleteAlias(ctx, email); err != nil {
		return "", "", err
	}
	in := map[string]any{
		"key_alias": keyAlias(email), "user_id": email, "models": l.models,
		"metadata": map[string]any{"purpose": "Codewhale in the student's console", "created_by": "linux-lab-backoffice"},
	}
	if len(l.mcp) > 0 {
		in["object_permission"] = map[string]any{"mcp_servers": l.mcp}
	}
	var out struct {
		Key   string `json:"key"`
		Token string `json:"token"`
	}
	if err := l.call(ctx, "POST", "/key/generate", in, &out); err != nil {
		return "", "", err
	}
	if out.Key == "" || out.Token == "" {
		return "", "", fmt.Errorf("litellm: no key in the answer")
	}
	return out.Key, out.Token, nil
}

// keyFor gives the student's key: the stored one while LiteLLM has it, else a new one.
func (s *server) keyFor(ctx context.Context, email string) (string, error) {
	l := s.llm
	l.mu.Lock()
	defer l.mu.Unlock()
	k, err := s.store.LLMKey(ctx, email)
	if err != nil {
		return "", err
	}
	if k != nil {
		ok, err := l.exists(ctx, k.Token)
		if err != nil { // LiteLLM did not say: the stored key is the best answer
			log.Printf("litellm: %s: %v", email, err)
			return k.Key, nil
		}
		if ok {
			return k.Key, nil
		}
		log.Printf("litellm: the key of %s is gone, making a new one", email)
		if err := s.store.RevokeLLMKey(ctx, email, time.Now()); err != nil {
			return "", err
		}
	}
	key, token, err := l.newKey(ctx, email)
	if err != nil {
		return "", err
	}
	if err := s.store.SetLLMKey(ctx, LLMKey{Email: email, Key: key, Token: token, Alias: keyAlias(email), Created: time.Now()}); err != nil {
		return "", err
	}
	l.dropCache()
	log.Printf("litellm: key %s for %s", keyAlias(email), email)
	return key, nil
}

// --- usage ------------------------------------------------------------------

// LLMUsage is a sum of LiteLLM's metrics.
type LLMUsage struct {
	Requests   int64   `json:"requests"`
	Failed     int64   `json:"failed"`
	Prompt     int64   `json:"promptTokens"`
	Completion int64   `json:"completionTokens"`
	CacheRead  int64   `json:"cacheReadTokens"`
	Tokens     int64   `json:"tokens"`
	Spend      float64 `json:"spend"`
}

type llmMetrics struct {
	Spend      float64 `json:"spend"`
	Prompt     int64   `json:"prompt_tokens"`
	Completion int64   `json:"completion_tokens"`
	CacheRead  int64   `json:"cache_read_input_tokens"`
	Tokens     int64   `json:"total_tokens"`
	Requests   int64   `json:"api_requests"`
	Failed     int64   `json:"failed_requests"`
}

func (u *LLMUsage) add(m llmMetrics) {
	u.Requests += m.Requests
	u.Failed += m.Failed
	u.Prompt += m.Prompt
	u.Completion += m.Completion
	u.CacheRead += m.CacheRead
	u.Tokens += m.Tokens
	u.Spend += m.Spend
}

// llmDay is one day of LiteLLM's daily activity: by model, by key.
type llmDay struct {
	Date   string `json:"date"`
	Models map[string]struct {
		Keys map[string]struct {
			Metrics llmMetrics `json:"metrics"`
		} `json:"api_key_breakdown"`
	} `json:"models"`
}

// activity fetches the daily activity of every key from `from` to `to` (dates), all pages.
func (l *LiteLLM) activity(ctx context.Context, from, to string) ([]llmDay, error) {
	var days []llmDay
	for page := 1; page <= 50; page++ {
		var out struct {
			Results []struct {
				Date      string `json:"date"`
				Breakdown struct {
					Models json.RawMessage `json:"models"`
				} `json:"breakdown"`
			} `json:"results"`
			Metadata struct {
				HasMore bool `json:"has_more"`
			} `json:"metadata"`
		}
		q := url.Values{"start_date": {from}, "end_date": {to}, "page": {strconv.Itoa(page)}, "page_size": {"100"}}
		if err := l.call(ctx, "GET", "/user/daily/activity?"+q.Encode(), nil, &out); err != nil {
			return nil, err
		}
		for _, r := range out.Results {
			d := llmDay{Date: r.Date}
			if err := json.Unmarshal(r.Breakdown.Models, &d.Models); err != nil {
				return nil, fmt.Errorf("litellm: daily activity of %s: %w", r.Date, err)
			}
			days = append(days, d)
		}
		if !out.Metadata.HasMore {
			break
		}
	}
	return days, nil
}

func (l *LiteLLM) dropCache() {
	l.cacheMu.Lock()
	l.cache = map[int]cached{}
	l.cacheMu.Unlock()
}

// usageDays gives the activity of the last n days (today included), cached for a minute.
func (l *LiteLLM) usageDays(ctx context.Context, n int, now time.Time) ([]llmDay, error) {
	l.cacheMu.Lock()
	c, ok := l.cache[n]
	l.cacheMu.Unlock()
	if ok && now.Sub(c.at) < time.Minute {
		return c.days, nil
	}
	to := now.UTC()
	from := to.AddDate(0, 0, -(n - 1))
	days, err := l.activity(ctx, from.Format("2006-01-02"), to.Format("2006-01-02"))
	if err != nil {
		return nil, err
	}
	l.cacheMu.Lock()
	l.cache[n] = cached{at: now, days: days}
	l.cacheMu.Unlock()
	return days, nil
}

type llmStudent struct {
	Email   string               `json:"email"`
	Alias   string               `json:"alias,omitempty"`
	Created time.Time            `json:"created,omitzero"`
	Active  bool                 `json:"active"`            // the student has a key (not revoked)
	Last    string               `json:"lastDay,omitempty"` // the newest day with requests
	Usage   LLMUsage             `json:"usage"`
	Models  map[string]*LLMUsage `json:"models"`
	Days    []llmDayUsage        `json:"days"`
}

type llmDayUsage struct {
	Date string `json:"date"`
	LLMUsage
}

type llmReport struct {
	Enabled  bool          `json:"enabled"`
	From     string        `json:"from,omitempty"`
	To       string        `json:"to,omitempty"`
	Total    LLMUsage      `json:"total"`
	Days     []llmDayUsage `json:"days"`
	Students []*llmStudent `json:"students"`
	Error    string        `json:"error,omitempty"`
}

// report sums the activity of the students' keys: total, by day, by student (and model and day).
func report(days []llmDay, keys []LLMKey, n int, now time.Time) llmReport {
	to := now.UTC()
	from := to.AddDate(0, 0, -(n - 1))
	rep := llmReport{Enabled: true, From: from.Format("2006-01-02"), To: to.Format("2006-01-02"), Days: []llmDayUsage{}, Students: []*llmStudent{}}
	// A student's revoked keys count too: their usage stays the student's.
	byToken, byEmail := map[string]*llmStudent{}, map[string]*llmStudent{}
	for _, k := range keys {
		st := byEmail[k.Email]
		if st == nil {
			st = &llmStudent{Email: k.Email, Models: map[string]*LLMUsage{}, Days: []llmDayUsage{}}
			byEmail[k.Email] = st
			rep.Students = append(rep.Students, st)
		}
		if k.Revoked.IsZero() {
			st.Alias, st.Created, st.Active = k.Alias, k.Created, true
		}
		byToken[k.Token] = st
	}
	sort.Slice(days, func(i, j int) bool { return days[i].Date < days[j].Date })
	for _, d := range days {
		day := llmDayUsage{Date: d.Date}
		perStudent := map[*llmStudent]*llmDayUsage{}
		for model, m := range d.Models {
			if strings.HasPrefix(model, "MCP: ") {
				model = "MCP"
			}
			for token, k := range m.Keys {
				st := byToken[token]
				if st == nil {
					continue
				}
				day.add(k.Metrics)
				st.Usage.add(k.Metrics)
				if st.Models[model] == nil {
					st.Models[model] = &LLMUsage{}
				}
				st.Models[model].add(k.Metrics)
				if perStudent[st] == nil {
					perStudent[st] = &llmDayUsage{Date: d.Date}
				}
				perStudent[st].add(k.Metrics)
			}
		}
		if day.Requests == 0 && day.Tokens == 0 {
			continue
		}
		rep.Total.add(llmMetrics{Spend: day.Spend, Prompt: day.Prompt, Completion: day.Completion, CacheRead: day.CacheRead,
			Tokens: day.Tokens, Requests: day.Requests, Failed: day.Failed})
		rep.Days = append(rep.Days, day)
		for st, u := range perStudent {
			st.Days = append(st.Days, *u)
			if u.Requests > 0 {
				st.Last = d.Date
			}
		}
	}
	sort.SliceStable(rep.Students, func(i, j int) bool {
		a, b := rep.Students[i], rep.Students[j]
		if a.Usage.Tokens != b.Usage.Tokens {
			return a.Usage.Tokens > b.Usage.Tokens
		}
		return a.Email < b.Email
	})
	return rep
}

// --- routes -----------------------------------------------------------------

func (s *server) studentCodewhaleRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/student/codewhale", func(w http.ResponseWriter, r *http.Request) {
		email := strings.ToLower(strings.TrimSpace(r.Header.Get("X-Forwarded-Email")))
		if email == "" {
			http.Error(w, "no user", http.StatusUnauthorized)
			return
		}
		if s.llm == nil {
			http.Error(w, "no litellm", http.StatusNotFound)
			return
		}
		key, err := s.keyFor(r.Context(), email)
		if err != nil {
			log.Printf("litellm: %s: %v", email, err)
			http.Error(w, "litellm failed", http.StatusBadGateway)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, map[string]any{"apiKey": key, "baseUrl": s.llm.public + "/v1", "model": s.llm.models[0],
			"models": s.llm.models, "mcpUrl": s.llm.mcpURL})
	})
}

func (s *server) adminLLMRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/llm", func(w http.ResponseWriter, r *http.Request) {
		if s.llm == nil {
			writeJSON(w, llmReport{})
			return
		}
		n, err := strconv.Atoi(r.URL.Query().Get("days"))
		if err != nil || n < 1 || n > 365 {
			n = 30
		}
		keys, err := s.store.LLMKeys(r.Context())
		if err != nil {
			log.Printf("store: %v", err)
		}
		now := time.Now()
		days, err := s.llm.usageDays(r.Context(), n, now)
		rep := report(days, keys, n, now)
		if err != nil {
			rep.Error = err.Error()
		}
		writeJSON(w, rep)
	})
	mux.HandleFunc("DELETE /api/llm/keys/{email}", func(w http.ResponseWriter, r *http.Request) {
		if s.llm == nil {
			http.Error(w, "no litellm", http.StatusNotFound)
			return
		}
		email := strings.ToLower(r.PathValue("email"))
		s.llm.mu.Lock()
		defer s.llm.mu.Unlock()
		k, err := s.store.LLMKey(r.Context(), email)
		if err != nil || k == nil {
			http.Error(w, "no key", http.StatusNotFound)
			return
		}
		if err := s.llm.call(r.Context(), "POST", "/key/delete", map[string]any{"keys": []string{k.Token}}, nil); err != nil && !errors.Is(err, errNotFound) {
			log.Printf("litellm: revoke %s: %v", email, err)
			http.Error(w, "litellm failed", http.StatusBadGateway)
			return
		}
		if err := s.store.RevokeLLMKey(r.Context(), email, time.Now()); err != nil {
			http.Error(w, "store failed", http.StatusInternalServerError)
			return
		}
		s.llm.dropCache()
		log.Printf("litellm: revoked the key of %s (by %s)", email, r.Header.Get("X-Forwarded-Preferred-Username"))
		w.WriteHeader(http.StatusNoContent)
	})
}
