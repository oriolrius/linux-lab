// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

// Whether a web page lets the console page show it in an iframe, for the
// page's Web window (web/src/web.ts):
//   GET /api/student/frame?url=URL   {"ok": bool, "url": final URL, "reason": why not}
// A browser hides why a cross-origin iframe stays empty, so the backoffice
// asks the site: it follows the redirects (at most 5, http and https to
// public addresses only, so no service of the host or its LAN is reached through it) and
// reads the final answer's X-Frame-Options and CSP frame-ancestors. Answers
// are cached for 10 minutes; a student gets 60 checks a minute.

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"sync"
	"syscall"
	"time"
)

type frameAnswer struct {
	OK     bool   `json:"ok"`
	URL    string `json:"url"`
	Reason string `json:"reason,omitempty"`
}

type frameChecker struct {
	client *http.Client
	mu     sync.Mutex
	cache  map[string]frameCached
	calls  map[string][]time.Time
}

type frameCached struct {
	a  frameAnswer
	at time.Time
}

const (
	frameTTL   = 10 * time.Minute
	frameRate  = 60
	frameAgent = "Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"
)

// publicOnly refuses a connection to an address that is not a public unicast one.
func publicOnly(_, address string, _ syscall.RawConn) error {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return err
	}
	ip, err := netip.ParseAddr(host)
	if err != nil {
		return err
	}
	ip = ip.Unmap()
	if !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast() ||
		netip.MustParsePrefix("100.64.0.0/10").Contains(ip) {
		return fmt.Errorf("%s is not a public address", ip)
	}
	return nil
}

func newFrameChecker() *frameChecker {
	dialer := &net.Dialer{Timeout: 5 * time.Second, Control: publicOnly}
	tr := &http.Transport{
		Proxy:                 nil,
		DialContext:           dialer.DialContext,
		TLSHandshakeTimeout:   5 * time.Second,
		ResponseHeaderTimeout: 6 * time.Second,
		MaxIdleConns:          16,
		IdleConnTimeout:       30 * time.Second,
	}
	c := &http.Client{Transport: tr, Timeout: 10 * time.Second,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return errors.New("too many redirects")
			}
			if req.URL.Scheme != "http" && req.URL.Scheme != "https" {
				return errors.New("not http")
			}
			return nil
		}}
	return &frameChecker{client: c, cache: map[string]frameCached{}, calls: map[string][]time.Time{}}
}

// allow counts a check for who: false past frameRate in the last minute.
func (f *frameChecker) allow(who string, now time.Time) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	kept := f.calls[who][:0]
	for _, t := range f.calls[who] {
		if now.Sub(t) < time.Minute {
			kept = append(kept, t)
		}
	}
	if len(kept) >= frameRate {
		f.calls[who] = kept
		return false
	}
	f.calls[who] = append(kept, now)
	return true
}

// framable reads the answer's headers: ok, or why the page may not show it (origin: the page's).
func framable(h http.Header, origin string) (bool, string) {
	for _, v := range h.Values("X-Frame-Options") {
		switch strings.ToUpper(strings.TrimSpace(v)) {
		case "DENY":
			return false, "the site forbids being shown in a frame (X-Frame-Options: DENY)"
		case "SAMEORIGIN":
			return false, "the site allows frames on its own pages only (X-Frame-Options: SAMEORIGIN)"
		}
	}
	for _, csp := range h.Values("Content-Security-Policy") {
		for _, d := range strings.Split(csp, ";") {
			f := strings.Fields(strings.TrimSpace(d))
			if len(f) == 0 || !strings.EqualFold(f[0], "frame-ancestors") {
				continue
			}
			ok := false
			for _, src := range f[1:] {
				src = strings.TrimSuffix(src, "/")
				if src == "*" || (origin != "" && strings.EqualFold(src, origin)) ||
					(strings.HasPrefix(src, "https://*.") && strings.HasSuffix(strings.ToLower(origin), strings.ToLower(src[len("https://*"):]))) {
					ok = true
				}
			}
			if !ok {
				return false, "the site does not allow other sites to show it in a frame (CSP frame-ancestors)"
			}
		}
	}
	return true, ""
}

func (f *frameChecker) check(ctx context.Context, raw, origin string) frameAnswer {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return frameAnswer{URL: raw, Reason: "not an http or https address"}
	}
	key := origin + " " + u.String()
	f.mu.Lock()
	if c, ok := f.cache[key]; ok && time.Since(c.at) < frameTTL {
		f.mu.Unlock()
		return c.a
	}
	f.mu.Unlock()
	a := frameAnswer{URL: u.String()}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		a.Reason = "not an http or https address"
		return a
	}
	req.Header.Set("User-Agent", frameAgent)
	req.Header.Set("Accept", "text/html,*/*;q=0.8")
	req.Header.Set("Sec-Fetch-Dest", "iframe")
	res, err := f.client.Do(req)
	if err != nil {
		a.Reason = "the site does not answer: " + err.Error()
		return a
	}
	res.Body.Close()
	a.URL = res.Request.URL.String()
	a.OK, a.Reason = framable(res.Header, origin)
	f.mu.Lock()
	if len(f.cache) > 4096 {
		f.cache = map[string]frameCached{}
	}
	f.cache[key] = frameCached{a, time.Now()}
	f.mu.Unlock()
	return a
}

func (s *server) studentFrameRoutes(mux *http.ServeMux) {
	f := newFrameChecker()
	mux.HandleFunc("GET /api/student/frame", func(w http.ResponseWriter, r *http.Request) {
		email := r.Header.Get("X-Forwarded-Email")
		if email == "" {
			http.Error(w, "no user", http.StatusUnauthorized)
			return
		}
		if !f.allow(email, time.Now()) {
			http.Error(w, "too many checks", http.StatusTooManyRequests)
			return
		}
		origin := ""
		if host := r.Header.Get("X-Forwarded-Host"); host != "" {
			origin = "https://" + host
		} else if r.Host != "" {
			origin = "https://" + r.Host
		}
		writeJSON(w, f.check(r.Context(), r.URL.Query().Get("url"), origin))
	})
}
