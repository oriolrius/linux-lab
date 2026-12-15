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
//
// The student gives the address, so each connection is checked where it is made
// (the dialer's Control, after the name is resolved: a name cannot change its
// address between the check and the connection). FRAME_DENY names the addresses
// and prefixes that are public but the deployment's own (the host's public
// addresses): from a container, they reach the ports that a firewall closes to
// the outside.

import (
	"context"
	"errors"
	"fmt"
	"log"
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

// notPublic: the blocks that are not public and that the netip tests of publicAddr do not
// know (IANA's registries of special-purpose addresses): a network can use them inside, or
// they carry an IPv4 address that the tests then do not see.
var notPublic = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),       // this host on this network
	netip.MustParsePrefix("100.64.0.0/10"),   // shared address space: carrier NAT, tailnets
	netip.MustParsePrefix("192.0.2.0/24"),    // documentation
	netip.MustParsePrefix("198.18.0.0/15"),   // benchmarks between networks
	netip.MustParsePrefix("198.51.100.0/24"), // documentation
	netip.MustParsePrefix("203.0.113.0/24"),  // documentation
	netip.MustParsePrefix("240.0.0.0/4"),     // reserved; some networks use it inside
	netip.MustParsePrefix("::/96"),           // IPv4-compatible (deprecated): an IPv4 address inside
	netip.MustParsePrefix("::ffff:0:0:0/96"), // IPv4-translated: an IPv4 address inside
	netip.MustParsePrefix("64:ff9b::/96"),    // NAT64: an IPv4 address inside
	netip.MustParsePrefix("64:ff9b:1::/48"),  // NAT64 of one network: an IPv4 address inside
	netip.MustParsePrefix("2001::/32"),       // Teredo: an IPv4 address inside
	netip.MustParsePrefix("2001:db8::/32"),   // documentation
	netip.MustParsePrefix("2002::/16"),       // 6to4: an IPv4 address inside
	netip.MustParsePrefix("3fff::/20"),       // documentation
	netip.MustParsePrefix("fec0::/10"),       // site-local (deprecated)
}

// errNotPublic: the dialer refused an address. The answer to the student does not show the
// address, which can be the one of a name of the host's own network.
var errNotPublic = errors.New("not a public address")

// publicAddr: ip is a public unicast address, and none of deny (the deployment's own).
func publicAddr(ip netip.Addr, deny []netip.Prefix) bool {
	// An IPv4 address in its IPv6 form is that IPv4 address. No zone: a prefix never
	// contains an address that has one.
	ip = ip.Unmap().WithZone("")
	if !ip.IsValid() || !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast() {
		return false
	}
	for _, p := range notPublic {
		if p.Contains(ip) {
			return false
		}
	}
	for _, p := range deny {
		if p.Contains(ip) {
			return false
		}
	}
	return true
}

// publicOnly gives the dialer's Control: it refuses a connection to an address that is not
// public or that is in deny. An address that it cannot read is refused too.
func publicOnly(deny []netip.Prefix) func(network, address string, c syscall.RawConn) error {
	return func(_, address string, _ syscall.RawConn) error {
		host, _, err := net.SplitHostPort(address)
		if err != nil {
			return errNotPublic
		}
		ip, err := netip.ParseAddr(host)
		if err != nil || !publicAddr(ip, deny) {
			return errNotPublic
		}
		return nil
	}
}

// parsePrefixes reads FRAME_DENY: addresses and prefixes, with commas or spaces between them.
func parsePrefixes(v string) ([]netip.Prefix, error) {
	var out []netip.Prefix
	for _, s := range strings.FieldsFunc(v, func(r rune) bool { return r == ',' || r == ' ' }) {
		p, err := netip.ParsePrefix(s)
		if err != nil {
			a, aerr := netip.ParseAddr(s)
			if aerr != nil {
				return nil, fmt.Errorf("%q is not an address or a prefix", s)
			}
			a = a.Unmap().WithZone("")
			p = netip.PrefixFrom(a, a.BitLen())
		}
		// publicAddr compares the IPv4 form of an address: a prefix in the IPv6 form of
		// IPv4 addresses would never match.
		if p.Addr().Is4In6() {
			return nil, fmt.Errorf("%q: write it as an IPv4 prefix", s)
		}
		out = append(out, p.Masked())
	}
	return out, nil
}

func newFrameChecker(deny []netip.Prefix) *frameChecker {
	dialer := &net.Dialer{Timeout: 5 * time.Second, Control: publicOnly(deny)}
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
	// Hostname, not Host: "http://:80/" has a port and no name.
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" {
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
		if errors.Is(err, errNotPublic) {
			a.Reason = "the address is not a public one"
		} else {
			a.Reason = "the site does not answer: " + err.Error()
		}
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
	deny, err := parsePrefixes(env("FRAME_DENY", ""))
	if err != nil {
		log.Fatalf("FRAME_DENY: %v", err)
	}
	f := newFrameChecker(deny)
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
