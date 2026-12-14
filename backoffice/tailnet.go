// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

// Tailnet: each student's console joins the deployment's headscale (TAILNET_PUBLIC_URL)
// as a node tagged TAILNET_TAG. The headscale policy (the deployment's policy.hujson)
// lets the instructors reach every node and the students reach nothing, so the instructor
// gets into each student's machine (ssh, http...) and the students stay apart.
//
// One node per student, the same in every browser, so its name and address stay: the page
// gives the backoffice its node identity (the SDK's ControlState: the node's private keys
// and registration) and gets it back at the next boot, in any browser. One session per
// student (session.go) keeps the node in one place at a time.
//
// Student side (presence listener, through the console's oauth2-proxy):
//   - POST /api/student/tailnet {key: bool, have: string}: the node's host name, derived from
//     the email; the student's node identity (state) when the backoffice has one; else, with
//     key=true, a pre-auth key (one use, TAILNET_KEY_TTL), unless `have` is that host name
//     (the browser has this student's node already). At most TAILNET_KEYS_PER_HOUR keys per student.
//   - POST /api/student/tailnet/node {state, ipv4, forget}: keeps the node identity (state),
//     or forgets it (forget: the student logged the node out). With ipv4 (the node runs at
//     that address): the student's other nodes are deleted and this one gets the host name
//     as its name, so the student has one node: <host>.<base domain>. Only nodes made with
//     the student's keys are touched.
//
// Admin side (UI listener): GET /api/tailnet: the tailnet's settings, every node with what
// headscale knows of it and the student whose key made it (only while the node has that
// student's host name: one student's node is never shown as another's), and every student
// with keys or a kept node identity (never the identity itself).
//
// Environment: HEADSCALE_URL (internal URL of headscale; empty: off), HEADSCALE_API_KEY_FILE,
// TAILNET_TAG (tag:student), TAILNET_KEY_TTL (15m), TAILNET_KEYS_PER_HOUR (10), and for the
// Tailnet page only: TAILNET_PUBLIC_URL (the login server as the clients see it) and
// TAILNET_DOMAIN (headscale's MagicDNS base domain).
package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Tailnet struct {
	base    string
	apiKey  string
	tag     string
	ttl     time.Duration
	perHour int
	public  string // the login server's public URL, shown only
	domain  string // the MagicDNS base domain, shown only
	http    *http.Client

	mu     sync.Mutex
	issued map[string][]time.Time // email -> keys issued in the last hour
}

func newTailnet() (*Tailnet, error) {
	u := env("HEADSCALE_URL", "")
	if u == "" {
		return nil, nil
	}
	b, err := os.ReadFile(env("HEADSCALE_API_KEY_FILE", "/run/secrets/headscale_api_key"))
	if err != nil {
		return nil, fmt.Errorf("HEADSCALE_API_KEY_FILE: %w", err)
	}
	ttl, err := time.ParseDuration(env("TAILNET_KEY_TTL", "15m"))
	if err != nil {
		return nil, fmt.Errorf("TAILNET_KEY_TTL: %w", err)
	}
	per, err := strconv.Atoi(env("TAILNET_KEYS_PER_HOUR", "10"))
	if err != nil || per < 1 {
		return nil, fmt.Errorf("TAILNET_KEYS_PER_HOUR: %q", env("TAILNET_KEYS_PER_HOUR", "10"))
	}
	return &Tailnet{base: strings.TrimRight(u, "/"), apiKey: strings.TrimSpace(string(b)), tag: env("TAILNET_TAG", "tag:student"),
		ttl: ttl, perHour: per, public: strings.TrimRight(env("TAILNET_PUBLIC_URL", ""), "/"), domain: strings.Trim(env("TAILNET_DOMAIN", ""), "."), http: &http.Client{Timeout: 15 * time.Second}, issued: map[string][]time.Time{}}, nil
}

var hostUnsafe = regexp.MustCompile(`[^a-z0-9]+`)

// tailnetHost is the node's host name for a student: the email's local part as a DNS label,
// and 4 hex digits of the email's hash, so two students with the same local part differ.
func tailnetHost(email string) string {
	email = strings.ToLower(strings.TrimSpace(email))
	local, _, _ := strings.Cut(email, "@")
	l := strings.Trim(hostUnsafe.ReplaceAllString(local, "-"), "-")
	if len(l) > 40 {
		l = strings.Trim(l[:40], "-")
	}
	if l == "" {
		l = "student"
	}
	h := sha256.Sum256([]byte(email))
	return l + "-" + hex.EncodeToString(h[:2])
}

// allow counts a key for the email, or says no once it has perHour in the last hour.
func (t *Tailnet) allow(email string, now time.Time) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	keep := t.issued[email][:0]
	for _, at := range t.issued[email] {
		if now.Sub(at) < time.Hour {
			keep = append(keep, at)
		}
	}
	if len(keep) >= t.perHour {
		t.issued[email] = keep
		return false
	}
	t.issued[email] = append(keep, now)
	return true
}

func (t *Tailnet) call(ctx context.Context, method, path string, in, out any) error {
	var body io.Reader
	if in != nil {
		b, err := json.Marshal(in)
		if err != nil {
			return err
		}
		body = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, t.base+path, body)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+t.apiKey)
	if in != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := t.http.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	if res.StatusCode/100 != 2 {
		return fmt.Errorf("headscale %s %s: HTTP %d: %s", method, path, res.StatusCode, strings.TrimSpace(string(b)))
	}
	if out != nil {
		return json.Unmarshal(b, out)
	}
	return nil
}

// newKey makes a one-use, tagged pre-auth key; it returns the key and its id.
func (t *Tailnet) newKey(ctx context.Context) (key, id string, err error) {
	var out struct {
		PreAuthKey struct {
			ID  string `json:"id"`
			Key string `json:"key"`
		} `json:"preAuthKey"`
	}
	err = t.call(ctx, "POST", "/api/v1/preauthkey", map[string]any{
		"reusable": false, "ephemeral": false, "aclTags": []string{t.tag},
		"expiration": time.Now().Add(t.ttl).UTC().Format(time.RFC3339),
	}, &out)
	if err == nil && (out.PreAuthKey.Key == "" || out.PreAuthKey.ID == "") {
		err = fmt.Errorf("headscale: no key in the answer")
	}
	return out.PreAuthKey.Key, out.PreAuthKey.ID, err
}

type hsNode struct {
	ID          string     `json:"id"`
	Name        string     `json:"name"`
	GivenName   string     `json:"givenName"`
	IPAddresses []string   `json:"ipAddresses"`
	Online      bool       `json:"online"`
	LastSeen    *time.Time `json:"lastSeen"`
	CreatedAt   *time.Time `json:"createdAt"`
	Expiry      *time.Time `json:"expiry"`
	Tags        []string   `json:"tags"`
	Register    string     `json:"registerMethod"`
	Approved    []string   `json:"approvedRoutes"`
	Available   []string   `json:"availableRoutes"`
	User        *struct {
		Name string `json:"name"`
	} `json:"user"`
	PreAuthKey *struct {
		ID         string     `json:"id"`
		CreatedAt  *time.Time `json:"createdAt"`
		Expiration *time.Time `json:"expiration"`
	} `json:"preAuthKey"`
}

// TailnetNode is a node as the backoffice shows it.
type TailnetNode struct {
	ID        string     `json:"id"`
	Name      string     `json:"name"` // the MagicDNS name (headscale's given name)
	Host      string     `json:"host"` // the host name the node gave
	IPv4      string     `json:"ipv4"`
	IPv6      string     `json:"ipv6"`
	Online    bool       `json:"online"`
	LastSeen  *time.Time `json:"lastSeen"`
	CreatedAt *time.Time `json:"createdAt"`
	Tags      []string   `json:"tags"`
	User      string     `json:"user"`  // headscale's user ("tagged-devices" for tagged nodes)
	Email     string     `json:"email"` // the student whose key made it
	// What only the Tailnet page shows.
	Expiry    *time.Time `json:"expiry,omitempty"`    // of the node's key; none: it does not expire
	Register  string     `json:"register,omitempty"`  // how it joined: "auth key", "cli", "oidc"
	Approved  []string   `json:"approved,omitempty"`  // routes it serves (an exit node: 0.0.0.0/0, ::/0)
	Available []string   `json:"available,omitempty"` // routes it offers
	KeyID     string     `json:"keyId,omitempty"`     // the pre-auth key that made it
	KeyAt     *time.Time `json:"keyAt,omitempty"`
	KeyUntil  *time.Time `json:"keyUntil,omitempty"`
}

// registerMethod is headscale's REGISTER_METHOD_AUTH_KEY as "auth key".
func registerMethod(m string) string {
	return strings.ToLower(strings.ReplaceAll(strings.TrimPrefix(m, "REGISTER_METHOD_"), "_", " "))
}

func (t *Tailnet) nodes(ctx context.Context, owners map[string]string) ([]TailnetNode, error) {
	var out struct {
		Nodes []hsNode `json:"nodes"`
	}
	if err := t.call(ctx, "GET", "/api/v1/node", nil, &out); err != nil {
		return nil, err
	}
	res := make([]TailnetNode, 0, len(out.Nodes))
	for _, n := range out.Nodes {
		v := TailnetNode{ID: n.ID, Name: n.GivenName, Host: n.Name, Online: n.Online, LastSeen: n.LastSeen, CreatedAt: n.CreatedAt, Tags: n.Tags,
			Expiry: n.Expiry, Register: registerMethod(n.Register), Approved: n.Approved, Available: n.Available}
		if v.Expiry != nil && v.Expiry.IsZero() {
			v.Expiry = nil
		}
		if n.User != nil {
			v.User = n.User.Name
		}
		// The student whose key made the node, while the node still has that student's host name:
		// a node another student took over (an old page that reused it) shows no student.
		if n.PreAuthKey != nil {
			v.KeyID, v.KeyAt, v.KeyUntil = n.PreAuthKey.ID, n.PreAuthKey.CreatedAt, n.PreAuthKey.Expiration
			if e := owners[n.PreAuthKey.ID]; e != "" && n.Name == tailnetHost(e) {
				v.Email = e
			}
		}
		for _, ip := range n.IPAddresses {
			if strings.Contains(ip, ":") {
				v.IPv6 = ip
			} else {
				v.IPv4 = ip
			}
		}
		res = append(res, v)
	}
	return res, nil
}

func (s *server) studentTailnetRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/student/tailnet", func(w http.ResponseWriter, r *http.Request) {
		email := strings.ToLower(r.Header.Get("X-Forwarded-Email"))
		if email == "" {
			http.Error(w, "no user", http.StatusUnauthorized)
			return
		}
		if s.tailnet == nil {
			http.Error(w, "no tailnet", http.StatusNotFound)
			return
		}
		var in struct {
			Key  bool   `json:"key"`
			Have string `json:"have"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 1024)).Decode(&in); err != nil {
			http.Error(w, "bad body", http.StatusBadRequest)
			return
		}
		host := tailnetHost(email)
		out := map[string]any{"hostname": host}
		state, err := s.store.TailnetState(r.Context(), email)
		if err != nil {
			log.Printf("store: %v", err)
		}
		if state != "" {
			out["state"] = json.RawMessage(state)
		} else if in.Key && in.Have != host {
			if !s.tailnet.allow(email, time.Now()) {
				http.Error(w, "too many keys", http.StatusTooManyRequests)
				return
			}
			key, id, err := s.tailnet.newKey(r.Context())
			if err != nil {
				log.Printf("tailnet: %s: %v", email, err)
				http.Error(w, "headscale failed", http.StatusBadGateway)
				return
			}
			if err := s.store.AddTailnetKey(r.Context(), id, email, host, time.Now()); err != nil {
				log.Printf("store: %v", err)
			}
			log.Printf("tailnet: key %s for %s (%s)", id, email, host)
			out["authKey"] = key
		}
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, out)
	})
	mux.HandleFunc("POST /api/student/tailnet/node", func(w http.ResponseWriter, r *http.Request) {
		email := strings.ToLower(r.Header.Get("X-Forwarded-Email"))
		if email == "" {
			http.Error(w, "no user", http.StatusUnauthorized)
			return
		}
		if s.tailnet == nil {
			http.Error(w, "no tailnet", http.StatusNotFound)
			return
		}
		var in struct {
			State  json.RawMessage `json:"state"`
			IPv4   string          `json:"ipv4"`
			Forget bool            `json:"forget"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 32<<10)).Decode(&in); err != nil {
			http.Error(w, "bad body", http.StatusBadRequest)
			return
		}
		switch {
		case in.Forget:
			if err := s.store.SetTailnetState(r.Context(), email, "", time.Now()); err != nil {
				http.Error(w, "store failed", http.StatusInternalServerError)
				return
			}
			log.Printf("tailnet: %s forgot the node", email)
		case len(in.State) > 0:
			if !validNodeState(in.State) {
				http.Error(w, "bad state", http.StatusBadRequest)
				return
			}
			if err := s.store.SetTailnetState(r.Context(), email, string(in.State), time.Now()); err != nil {
				http.Error(w, "store failed", http.StatusInternalServerError)
				return
			}
		}
		if in.IPv4 != "" {
			if err := s.tailnet.oneNode(r.Context(), s.store, email, in.IPv4); err != nil {
				log.Printf("tailnet: %s: %v", email, err)
			}
		}
		w.WriteHeader(http.StatusNoContent)
	})
}

var privKeyRe = regexp.MustCompile(`^privkey:[0-9a-f]{64}$`)

// validNodeState accepts a ControlState: an object with the node's three private keys.
func validNodeState(b json.RawMessage) bool {
	var v map[string]any
	if json.Unmarshal(b, &v) != nil {
		return false
	}
	for _, k := range []string{"machineKey", "nodeKey", "discoKey"} {
		if s, ok := v[k].(string); !ok || !privKeyRe.MatchString(s) {
			return false
		}
	}
	return true
}

// oneNode makes the node at ipv4 the student's only node: it deletes the student's other
// nodes and names this one after the student (tailnetHost). Only nodes made with the
// student's keys count; a node at ipv4 that is not the student's changes nothing.
func (t *Tailnet) oneNode(ctx context.Context, st *Store, email, ipv4 string) error {
	owners, err := st.TailnetOwners(ctx)
	if err != nil {
		return err
	}
	var out struct {
		Nodes []hsNode `json:"nodes"`
	}
	if err := t.call(ctx, "GET", "/api/v1/node", nil, &out); err != nil {
		return err
	}
	mine := func(n hsNode) bool { return n.PreAuthKey != nil && owners[n.PreAuthKey.ID] == email }
	var this *hsNode
	for i, n := range out.Nodes {
		if mine(n) && contains(n.IPAddresses, ipv4) {
			this = &out.Nodes[i]
		}
	}
	if this == nil {
		return nil
	}
	for _, n := range out.Nodes {
		if n.ID != this.ID && mine(n) {
			if err := t.call(ctx, "DELETE", "/api/v1/node/"+n.ID, nil, nil); err != nil {
				return err
			}
			log.Printf("tailnet: deleted %s's old node %s (%s)", email, n.ID, n.GivenName)
		}
	}
	if host := tailnetHost(email); this.GivenName != host {
		if err := t.call(ctx, "POST", "/api/v1/node/"+this.ID+"/rename/"+host, nil, nil); err != nil {
			return err
		}
		log.Printf("tailnet: node %s of %s renamed %s -> %s", this.ID, email, this.GivenName, host)
	}
	return nil
}

func (s *server) adminTailnetRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/tailnet", func(w http.ResponseWriter, r *http.Request) {
		if s.tailnet == nil {
			writeJSON(w, map[string]any{"enabled": false})
			return
		}
		owners, err := s.store.TailnetOwners(r.Context())
		if err != nil {
			log.Printf("store: %v", err)
		}
		nodes, err := s.tailnet.nodes(r.Context(), owners)
		out := map[string]any{"enabled": true, "nodes": nodes, "tag": s.tailnet.tag, "url": s.tailnet.public, "domain": s.tailnet.domain,
			"keyTTL": int(s.tailnet.ttl.Seconds()), "keysPerHour": s.tailnet.perHour}
		if err != nil {
			out["error"] = err.Error()
		}
		students, err := s.store.TailnetStudents(r.Context())
		if err != nil {
			log.Printf("store: %v", err)
		}
		for i := range students {
			students[i].Host = tailnetHost(students[i].Email)
		}
		out["students"] = students
		writeJSON(w, out)
	})
}
