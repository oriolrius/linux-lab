// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

// Whether a web page lets the console page show it in an iframe, for the
// page's Web window (web/src/webview.ts):
//   GET /api/student/frame?url=URL   {"ok": bool, "url": final URL, "reason": why not}
// A browser hides why a cross-origin iframe stays empty, so the backoffice
// asks the site: it follows the redirects (at most 5, http and https to
// public addresses only, so no service of the host or its LAN is reached through it) and
// reads the final answer's CSP frame-ancestors and X-Frame-Options. A request
// has no cookie and no referrer: the site that a redirect leads to does not get
// the address that led to it (the frame of the page sends no referrer either). Answers
// are cached for 10 minutes. When the site gives no answer, the backoffice gives
// none either (status 502), and the page loads the frame without one: the
// student's browser can reach sites that the backoffice cannot or must not call
// (the deployment's own).
//
// The student gives the address, so each connection is checked where it is made
// (the dialer's Control, after the name is resolved: a name cannot change its
// address between the check and the connection). A public address is in no block
// of IANA's special-purpose registries and, for IPv6, in the global unicast
// block. FRAME_DENY names the addresses and prefixes that are public but the
// deployment's own (the host's public addresses, a NAT64 prefix of its
// network): from a container, they reach the ports that a firewall closes to
// the outside. The backoffice cannot find them, so there is no check until the
// deployment gives them: FRAME_DENY is empty, no route (the page then loads each
// frame without an answer); "none", a check for a deployment that has none.
//
// What a student can make the backoffice do has limits: 60 checks a minute and
// 4 fetches at a time for each student, 16 fetches at a time for all of them
// and 32 checks that wait for one, 8 KiB for an address, 64 KiB for the headers
// of an answer, 10 seconds for a check. A connection that the transport still
// makes when its check ended counts as that check until it ends, its TLS
// handshake included (a name that the resolver still looks up does not: the
// resolver's own limits of time end it; nor does, while it stops, the attempt
// that lost when a name has addresses of the two families). Students who take all the fetches
// make the other checks give no answer, and the page then loads the frame as
// it does without a check. A fetch that fails has one answer for each cause (a
// refused address, a name that the resolver does not know, a certificate): the
// cause can name an address or a resolver of the host's network.
//
// The check takes the console page for the top page: it knows no other ancestor.

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode"
)

type frameAnswer struct {
	OK     bool   `json:"ok"`
	URL    string `json:"url"`
	Reason string `json:"reason,omitempty"`
}

type frameChecker struct {
	client *http.Client
	tls    *tls.Config   // nil: the roots of the system; a test gives the certificate of its server
	slots  chan struct{} // one for each fetch that runs
	queue  chan struct{} // one for each check that waits for a slot
	mu     sync.Mutex
	cache  map[string]frameCached
	size   int                    // bytes of the cache's keys and addresses
	calls  map[string][]time.Time // the checks of each student in the last minute
	swept  time.Time              // when calls lost the students who make no checks
	busy   map[string]int         // the fetches of each student that run
}

type frameCached struct {
	a  frameAnswer
	at time.Time
}

const (
	frameTTL       = 10 * time.Minute
	frameRate      = 60               // checks of one student in a minute
	frameInFlight  = 4                // fetches of one student at a time
	frameFetches   = 16               // fetches at a time, for all the students
	frameQueue     = 32               // checks that wait for one of those fetches to end
	frameWait      = 3 * time.Second  // the time that they wait
	frameTimeout   = 10 * time.Second // a check: its wait and its fetch
	frameHandshake = 5 * time.Second  // the TLS handshake of one connection
	frameRedirects = 5
	frameMaxURL    = 8 << 10  // bytes of an address: the student's, and the one of each redirect
	frameMaxHeader = 64 << 10 // bytes of the headers of an answer
	frameCacheMax  = 4096     // answers in the cache
	frameCacheSize = 4 << 20  // bytes of their keys and addresses
	frameAgent     = "Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"
	frameNotWeb    = "not an http or https address"
)

var (
	errNotPublic = errors.New("not a public address") // the dialer refused an address
	errNoAnswer  = errors.New("the site does not answer")
	errTooLong   = errors.New("the address is too long")
	errTooMany   = errors.New("too many checks")
	errBusy      = errors.New("busy")
)

// special4: the IPv4 blocks of IANA's special-purpose registry (as it was on 2026-12-15),
// and multicast. The registry says that some of their addresses are reachable from every
// network (the anycast ones of AS112, AMT, PCP and TURN). No web site has one, and a
// node of the host's own network can be the one that answers, so they are refused too.
var special4 = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),       // this network
	netip.MustParsePrefix("10.0.0.0/8"),      // private use
	netip.MustParsePrefix("100.64.0.0/10"),   // shared address space: carrier NAT, tailnets
	netip.MustParsePrefix("127.0.0.0/8"),     // loopback
	netip.MustParsePrefix("169.254.0.0/16"),  // link-local: the metadata service of a cloud
	netip.MustParsePrefix("172.16.0.0/12"),   // private use
	netip.MustParsePrefix("192.0.0.0/24"),    // IETF protocol assignments
	netip.MustParsePrefix("192.0.2.0/24"),    // documentation
	netip.MustParsePrefix("192.31.196.0/24"), // AS112
	netip.MustParsePrefix("192.52.193.0/24"), // AMT
	netip.MustParsePrefix("192.88.99.0/24"),  // 6to4 relays (deprecated)
	netip.MustParsePrefix("192.168.0.0/16"),  // private use
	netip.MustParsePrefix("192.175.48.0/24"), // AS112
	netip.MustParsePrefix("198.18.0.0/15"),   // benchmarks between networks
	netip.MustParsePrefix("198.51.100.0/24"), // documentation
	netip.MustParsePrefix("203.0.113.0/24"),  // documentation
	netip.MustParsePrefix("224.0.0.0/4"),     // multicast
	netip.MustParsePrefix("240.0.0.0/4"),     // reserved, and the broadcast address
}

var (
	// global6: the one IPv6 block from which IANA gives unicast addresses to the
	// registries. Each address out of it is refused: loopback, link-local, unique local,
	// multicast, the forms with an IPv4 address inside, and what the IETF keeps.
	global6 = netip.MustParsePrefix("2000::/3")
	// special6: the blocks of IANA's special-purpose registry that are in global6.
	special6 = []netip.Prefix{
		netip.MustParsePrefix("2001::/23"),         // IETF protocol assignments: Teredo, benchmarks, ORCHID, anycast services
		netip.MustParsePrefix("2001:db8::/32"),     // documentation
		netip.MustParsePrefix("2002::/16"),         // 6to4: an IPv4 address inside
		netip.MustParsePrefix("2620:4f:8000::/48"), // AS112
		netip.MustParsePrefix("3fff::/20"),         // documentation
	}
	// nat64: the well-known prefix (RFC 6052). Its last 32 bits are the IPv4 address that
	// the NAT64 gateway of the network connects to, so that address is the one to judge.
	// The prefix that a network chooses for itself is not known here: FRAME_DENY has it.
	nat64 = netip.MustParsePrefix("64:ff9b::/96")
)

func within(list []netip.Prefix, ip netip.Addr) bool {
	for _, p := range list {
		if p.Contains(ip) {
			return true
		}
	}
	return false
}

// publicAddr: ip is a public unicast address, and none of deny (the deployment's own).
func publicAddr(ip netip.Addr, deny []netip.Prefix) bool {
	// An IPv4 address in its IPv6 form is that IPv4 address. No zone: a prefix never
	// contains an address that has one.
	ip = ip.Unmap().WithZone("")
	if !ip.IsValid() || within(deny, ip) {
		return false
	}
	if ip.Is4() {
		return !within(special4, ip)
	}
	if nat64.Contains(ip) {
		b := ip.As16()
		in := netip.AddrFrom4([4]byte(b[12:]))
		return !within(special4, in) && !within(deny, in)
	}
	return global6.Contains(ip) && !within(special6, ip)
}

// publicOnly gives the dialer's Control: it refuses a connection to an address that is not
// public or that is in deny. An address that it cannot read is refused too, and so is each
// network that is not TCP (the dialer gives tcp4 or tcp6 here, also when it was asked for tcp).
func publicOnly(deny []netip.Prefix) func(network, address string, c syscall.RawConn) error {
	return func(network, address string, _ syscall.RawConn) error {
		if network != "tcp4" && network != "tcp6" {
			return errNotPublic
		}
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
	for _, s := range strings.FieldsFunc(v, func(r rune) bool { return r == ',' || unicode.IsSpace(r) }) {
		// A zone is for a link-local address, which is never public. After a "%" the
		// parser takes each character for the zone, a prefix length too.
		if strings.Contains(s, "%") {
			return nil, fmt.Errorf("%q: write it without a zone", s)
		}
		p, err := netip.ParsePrefix(s)
		if err != nil {
			a, aerr := netip.ParseAddr(s)
			if aerr != nil {
				return nil, fmt.Errorf("%q is not an address or a prefix", s)
			}
			a = a.Unmap()
			p = netip.PrefixFrom(a, a.BitLen())
		}
		// publicAddr compares the IPv4 form of an address: a prefix in the IPv6 form of
		// IPv4 addresses would never match.
		if p.Addr().Is4In6() {
			return nil, fmt.Errorf("%q: write it as an IPv4 prefix", s)
		}
		// Bits after the length of the prefix: a typing error, and the prefix that is
		// meant can be another one.
		if p != p.Masked() {
			return nil, fmt.Errorf("%q has bits after its length: %s is a prefix", s, p.Masked())
		}
		out = append(out, p)
	}
	// A value with separators only: a template that lost its values.
	if len(out) == 0 && strings.TrimSpace(v) != "" {
		return nil, fmt.Errorf("%q has no address", v)
	}
	return out, nil
}

// frameDialer: the dialer of the service. Each connection that it makes goes through publicOnly.
func frameDialer(deny []netip.Prefix) *net.Dialer {
	return &net.Dialer{Timeout: 5 * time.Second, Control: publicOnly(deny)}
}

func newFrameChecker(deny []netip.Prefix) *frameChecker {
	return newFrameCheckerDial(frameDialer(deny).DialContext)
}

// newFrameCheckerDial: the checker on a dial function. The service gives frameDialer's;
// a test gives its own, to stand in for a public site.
func newFrameCheckerDial(dial func(ctx context.Context, network, address string) (net.Conn, error)) *frameChecker {
	f := &frameChecker{slots: make(chan struct{}, frameFetches), queue: make(chan struct{}, frameQueue),
		cache: map[string]frameCached{}, calls: map[string][]time.Time{}, busy: map[string]int{}}
	// connect gives the function that makes one connection of a check, with its TLS
	// handshake for an https address. The transport goes on with a connection when the
	// request that asked for it ended (its context keeps the values of the request's). The
	// connection counts as work of that check until the function returns; without a check
	// that counts, no connection.
	connect := func(secure bool) func(ctx context.Context, network, address string) (net.Conn, error) {
		return func(ctx context.Context, network, address string) (net.Conn, error) {
			p, _ := ctx.Value(permitKey{}).(*permit)
			if p == nil || !p.hold() {
				return nil, errBusy
			}
			defer p.release()
			c, err := dial(ctx, network, address)
			if err != nil || !secure {
				return c, err
			}
			return f.handshake(ctx, c, address)
		}
	}
	tr := &http.Transport{
		Proxy:       nil,
		DialContext: connect(false),
		// The handshake is the check's own. The transport starts its handshake after the
		// connection function returned, and a handshake that was told to stop can still
		// verify a certificate: that work would count for no check.
		DialTLSContext: connect(true),
		// No connection is kept for a next request: for each destination that it waits
		// an idle connection of, the transport keeps a record until one comes, and a
		// student chooses the destinations.
		DisableKeepAlives:      true,
		ResponseHeaderTimeout:  6 * time.Second,
		MaxResponseHeaderBytes: frameMaxHeader,
	}
	f.client = &http.Client{Transport: tr, Timeout: frameTimeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			// The client puts the address of the last request in Referer, with its path, its
			// query and its fragment. A browser gives a fragment to no site, and the frame
			// of the page sends no referrer.
			req.Header.Del("Referer")
			// via has the requests that were made: one more than the redirects that were followed.
			if len(via) > frameRedirects {
				return errors.New("too many redirects")
			}
			if req.URL.Scheme != "http" && req.URL.Scheme != "https" {
				return errors.New("not http")
			}
			if len(req.URL.String()) > frameMaxURL {
				return errTooLong
			}
			return nil
		}}
	return f
}

// handshake makes the TLS connection of an https address on c, as the transport makes it
// when it has no function of its own for that: the name of the address for the certificate,
// the roots of the system, HTTP/1.1. It returns when the handshake ended, also one that ctx
// or the limit of time stopped.
func (f *frameChecker) handshake(ctx context.Context, c net.Conn, address string) (net.Conn, error) {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		c.Close()
		return nil, err
	}
	cfg := f.tls.Clone()
	if cfg == nil {
		cfg = &tls.Config{}
	}
	if cfg.ServerName == "" {
		cfg.ServerName = host
	}
	ctx, cancel := context.WithTimeout(ctx, frameHandshake)
	defer cancel()
	t := tls.Client(c, cfg)
	if err := t.HandshakeContext(ctx); err != nil {
		c.Close()
		return nil, err
	}
	return t, nil
}

// allow counts a check for who: false past frameRate in the last minute.
func (f *frameChecker) allow(who string, now time.Time) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	// Once a minute: forget the students whose last check is a minute old.
	if now.Sub(f.swept) >= time.Minute {
		for k, at := range f.calls {
			if len(at) == 0 || now.Sub(at[len(at)-1]) >= time.Minute {
				delete(f.calls, k)
			}
		}
		f.swept = now
	}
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

// permit: the place of one check among the fetches that run, one of its student's and one of
// all. The check holds it, and so does each connection that the transport makes for the
// check: the place is free when the last of them lets go.
type permit struct {
	f    *frameChecker
	who  string
	held int // under f.mu
}

// permitKey: the permit of a check, in the context of its requests.
type permitKey struct{}

// hold: one more holder. False when the place is free already (the check ended, and no
// connection of it is in progress): it cannot be taken again.
func (p *permit) hold() bool {
	p.f.mu.Lock()
	defer p.f.mu.Unlock()
	if p.held == 0 {
		return false
	}
	p.held++
	return true
}

func (p *permit) release() {
	p.f.mu.Lock()
	p.held--
	free := p.held == 0
	if free {
		p.f.leaveLocked(p.who)
	}
	p.f.mu.Unlock()
	if free {
		<-p.f.slots
	}
}

func (f *frameChecker) leaveLocked(who string) {
	if f.busy[who]--; f.busy[who] <= 0 {
		delete(f.busy, who)
	}
}

// admit gives a check its place: errTooMany when the student has frameInFlight fetches that
// run, errBusy when frameFetches run for all the students and frameQueue checks wait already,
// or when no place is free after frameWait.
func (f *frameChecker) admit(ctx context.Context, who string) (*permit, error) {
	f.mu.Lock()
	if f.busy[who] >= frameInFlight {
		f.mu.Unlock()
		return nil, errTooMany
	}
	f.busy[who]++
	f.mu.Unlock()
	err := func() error {
		select {
		case f.slots <- struct{}{}:
			return nil
		default:
		}
		select {
		case f.queue <- struct{}{}:
		default:
			return errBusy
		}
		defer func() { <-f.queue }()
		wait := time.NewTimer(frameWait)
		defer wait.Stop()
		select {
		case f.slots <- struct{}{}:
			return nil
		case <-wait.C:
			return errBusy
		case <-ctx.Done():
			return ctx.Err()
		}
	}()
	if err != nil {
		f.mu.Lock()
		f.leaveLocked(who)
		f.mu.Unlock()
		return nil, err
	}
	return &permit{f: f, who: who, held: 1}, nil
}

func (f *frameChecker) cached(key string, now time.Time) (frameAnswer, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	c, ok := f.cache[key]
	if !ok || now.Sub(c.at) >= frameTTL {
		return frameAnswer{}, false
	}
	return c.a, true
}

// store keeps an answer. The cache has at most frameCacheMax answers and frameCacheSize bytes
// of keys and addresses (a student and a site choose them): when it is full, the answers that
// are too old go, and then all of them.
func (f *frameChecker) store(key string, a frameAnswer, now time.Time) {
	n := len(key) + len(a.URL)
	f.mu.Lock()
	defer f.mu.Unlock()
	if old, ok := f.cache[key]; ok {
		f.size -= len(key) + len(old.a.URL)
		delete(f.cache, key)
	}
	full := func() bool { return len(f.cache) >= frameCacheMax || f.size+n > frameCacheSize }
	if full() {
		for k, c := range f.cache {
			if now.Sub(c.at) >= frameTTL {
				f.size -= len(k) + len(c.a.URL)
				delete(f.cache, k)
			}
		}
	}
	if full() {
		f.cache, f.size = map[string]frameCached{}, 0
	}
	f.cache[key] = frameCached{a, now}
	f.size += n
}

// webOrigin: the scheme, the host and the port of a web address. The port is the one of the
// scheme when the address has none.
type webOrigin struct{ scheme, host, port string }

func schemePort(scheme string) string {
	if scheme == "https" {
		return "443"
	}
	return "80"
}

func portNumber(p string) string {
	if n, err := strconv.Atoi(p); err == nil {
		return strconv.Itoa(n)
	}
	return p
}

// asciiSpace: the characters between the words of a policy (the ASCII white space of the web's
// standards). A browser takes each other character for a part of a word: "frame-ancestors",
// a no-break space and a source are one name, which it does not know.
func asciiSpace(r rune) bool {
	return r == ' ' || r == '\t' || r == '\n' || r == '\f' || r == '\r'
}

func isASCII(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] >= 0x80 {
			return false
		}
	}
	return true
}

// asciiLower: s with its ASCII letters in lower case. A browser compares the names of a policy
// in this way; a letter that is not ASCII is never equal to an ASCII one.
func asciiLower(s string) string {
	b := []byte(s)
	for i, c := range b {
		if c >= 'A' && c <= 'Z' {
			b[i] = c + 'a' - 'A'
		}
	}
	return string(b)
}

func originOf(u *url.URL) (webOrigin, bool) {
	if u == nil {
		return webOrigin{}, false
	}
	o := webOrigin{asciiLower(u.Scheme), asciiLower(u.Hostname()), portNumber(u.Port())}
	if (o.scheme != "http" && o.scheme != "https") || o.host == "" {
		return webOrigin{}, false
	}
	if o.port == "" {
		o.port = schemePort(o.scheme)
	}
	return o, true
}

// schemeMatches: a source with the scheme pattern lets a page with the scheme through. A
// browser takes an https page for an http source too.
func schemeMatches(pattern, scheme string) bool {
	return pattern == scheme || (pattern == "http" && scheme == "https")
}

func hostChars(s string) bool {
	if s == "" {
		return false
	}
	for _, label := range strings.Split(s, ".") {
		if label == "" {
			return false
		}
		for _, c := range label {
			if !(c >= 'a' && c <= 'z') && !(c >= 'A' && c <= 'Z') && !(c >= '0' && c <= '9') && c != '-' {
				return false
			}
		}
	}
	return true
}

func schemeChars(s string) bool {
	for i, c := range s {
		letter := (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')
		if !letter && (i == 0 || !((c >= '0' && c <= '9') || c == '+' || c == '-' || c == '.')) {
			return false
		}
	}
	return s != ""
}

// ancestorMatches: one source of a frame-ancestors list lets page show a document of the
// origin self in a frame (CSP 3, "Does url match expression in origin"). known is false when
// the page's origin is not known: then only "*" lets it through. An origin has the path "/":
// a source with another path lets no page through. An https page goes through an http source
// that names no port, or each port ("*"): Chromium does not take the page for an http source
// that names the page's own port. It takes the page for one that names port 80, and the check
// does not: a refusal that is not needed harms less than a frame that stays empty.
func ancestorMatches(src string, page webOrigin, known bool, self webOrigin) bool {
	if src == "*" {
		return true
	}
	if !known {
		return false
	}
	if asciiLower(src) == "'self'" {
		if page.host != self.host {
			return false
		}
		if page.scheme == self.scheme {
			return page.port == self.port
		}
		return schemeMatches(self.scheme, page.scheme) && self.port == schemePort(self.scheme) && page.port == schemePort(page.scheme)
	}
	scheme, rest := "", src
	if i := strings.Index(src, "://"); i >= 0 {
		scheme, rest = asciiLower(src[:i]), src[i+3:]
		if !schemeChars(scheme) {
			return false
		}
	} else if strings.HasSuffix(src, ":") {
		// A scheme alone: "https:".
		return schemeChars(src[:len(src)-1]) && schemeMatches(asciiLower(src[:len(src)-1]), page.scheme)
	}
	if i := strings.IndexByte(rest, '/'); i >= 0 {
		if rest[i:] != "/" {
			return false
		}
		rest = rest[:i]
	}
	host, port := asciiLower(rest), ""
	if i := strings.LastIndexByte(host, ':'); i >= 0 {
		host, port = host[:i], host[i+1:]
		if port != "*" {
			if port == "" || strings.Trim(port, "0123456789") != "" {
				return false
			}
			port = portNumber(port)
		}
	}
	// Without a scheme, the source has the one of the document that it protects.
	if scheme == "" {
		// "*:443" and "*:*": WebKit does not read a star with a port and no scheme as a source.
		if host == "*" && port != "" {
			return false
		}
		scheme = self.scheme
	}
	if !schemeMatches(scheme, page.scheme) {
		return false
	}
	switch {
	case host == "*":
	case strings.HasPrefix(host, "*."):
		if !hostChars(host[2:]) || !strings.HasSuffix(page.host, host[1:]) {
			return false
		}
	default:
		if !hostChars(host) || host != page.host {
			return false
		}
	}
	switch port {
	case "*":
		return true
	case "":
		return page.port == schemePort(page.scheme)
	}
	return scheme == page.scheme && port == page.port
}

// frameAncestors: the sources of the frame-ancestors directive of one policy, and whether the
// policy has one. The first directive with a name counts; a browser ignores the next ones.
// A directive with a character that is not ASCII: a browser that follows CSP 3 skips it, and
// another one can read it. Such a frame-ancestors directive has no source here, so the check
// lets through no more than each of the two.
func frameAncestors(policy string) ([]string, bool) {
	for _, d := range strings.Split(policy, ";") {
		f := strings.FieldsFunc(d, asciiSpace)
		if len(f) == 0 || asciiLower(f[0]) != "frame-ancestors" {
			continue
		}
		if !isASCII(d) {
			return nil, true
		}
		return f[1:], true
	}
	return nil, false
}

const (
	frameDenied   = "the site forbids being shown in a frame (X-Frame-Options: DENY)"
	frameSameOnly = "the site allows frames on its own pages only (X-Frame-Options: SAMEORIGIN)"
	frameMixed    = "the site forbids being shown in a frame (X-Frame-Options with values that disagree)"
	frameCSP      = "the site does not allow other sites to show it in a frame (CSP frame-ancestors)"
)

// framable reads the answer's headers as a browser does: ok, or why the console page (its
// origin is page, "" when it is not known) may not show the document at the address site.
// Each policy that has a frame-ancestors directive must let the page through, and then
// X-Frame-Options does not count; a report-only policy never does.
func framable(h http.Header, page string, site *url.URL) (bool, string) {
	var pg webOrigin
	known := false
	if u, err := url.Parse(page); err == nil && page != "" {
		pg, known = originOf(u)
	}
	self, selfKnown := originOf(site)
	enforced := false
	for _, v := range h.Values("Content-Security-Policy") {
		// One header can have several policies, with commas between them.
		for _, policy := range strings.Split(v, ",") {
			sources, has := frameAncestors(policy)
			if !has {
				continue
			}
			enforced = true
			ok := false
			for _, src := range sources {
				if ancestorMatches(src, pg, known, self) {
					ok = true
					break
				}
			}
			if !ok {
				return false, frameCSP
			}
		}
	}
	if enforced {
		return true, ""
	}
	// HTML, "check a navigation response's adherence to X-Frame-Options": the values between
	// commas, without the ASCII white space around them, their ASCII letters in lower case.
	seen := map[string]bool{}
	for _, v := range h.Values("X-Frame-Options") {
		for _, item := range strings.Split(v, ",") {
			seen[asciiLower(strings.Trim(item, " \t\n\v\f\r"))] = true
		}
	}
	switch {
	case seen["deny"]:
		return false, frameDenied
	case len(seen) > 1 && (seen["sameorigin"] || seen["allowall"]):
		return false, frameMixed
	case seen["sameorigin"]:
		if known && selfKnown && pg == self {
			return true, ""
		}
		return false, frameSameOnly
	}
	return true, ""
}

// forCaller gives an answer of the cache to a caller who still waits for it.
func forCaller(caller context.Context, a frameAnswer) (frameAnswer, error) {
	if err := caller.Err(); err != nil {
		return frameAnswer{}, err
	}
	return a, nil
}

// check asks the site at raw for the student who, and for the console page with the origin
// page. An error is not an answer about the site: the site gave none (errNoAnswer, for each
// cause), the address is too long to check, or the backoffice has too much work at this moment.
func (f *frameChecker) check(caller context.Context, who, raw, page string) (frameAnswer, error) {
	if err := caller.Err(); err != nil {
		return frameAnswer{}, err
	}
	if len(raw) > frameMaxURL {
		return frameAnswer{}, errTooLong
	}
	u, err := url.Parse(raw)
	// Hostname, not Host: "http://:80/" has a port and no name.
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" {
		return frameAnswer{URL: raw, Reason: frameNotWeb}, nil
	}
	target := u.String()
	if len(target) > frameMaxURL {
		return frameAnswer{}, errTooLong
	}
	key := page + " " + target
	if a, ok := f.cached(key, time.Now()); ok {
		return forCaller(caller, a)
	}
	// One limit of time for the wait and the fetch.
	ctx, cancel := context.WithTimeout(caller, frameTimeout)
	defer cancel()
	p, err := f.admit(ctx, who)
	if err != nil {
		return frameAnswer{}, err
	}
	defer p.release()
	// The student went away during the wait: no request, also when the cache now has an answer.
	if err := caller.Err(); err != nil {
		return frameAnswer{}, err
	}
	// A check of the same address can have ended during the wait.
	if a, ok := f.cached(key, time.Now()); ok {
		return forCaller(caller, a)
	}
	req, err := http.NewRequestWithContext(context.WithValue(ctx, permitKey{}, p), http.MethodGet, target, nil)
	if err != nil {
		return frameAnswer{URL: target, Reason: frameNotWeb}, nil
	}
	req.Header.Set("User-Agent", frameAgent)
	req.Header.Set("Accept", "text/html,*/*;q=0.8")
	req.Header.Set("Sec-Fetch-Dest", "iframe")
	res, err := f.client.Do(req)
	if err != nil {
		// A connection that the transport still makes has nobody who waits for it: this
		// stops it (the transport keeps no idle connection to close).
		f.client.CloseIdleConnections()
		// The student went away: that says nothing about the site.
		if cerr := caller.Err(); cerr != nil {
			return frameAnswer{}, cerr
		}
		return frameAnswer{}, errNoAnswer
	}
	res.Body.Close()
	a := frameAnswer{URL: res.Request.URL.String()}
	a.OK, a.Reason = framable(res.Header, page, res.Request.URL)
	f.store(key, a, time.Now())
	return a, nil
}

// pageOrigin: the origin of the console page that asks, from the name that the proxy gives.
func pageOrigin(r *http.Request) string {
	host, _, _ := strings.Cut(r.Header.Get("X-Forwarded-Host"), ",")
	if host = strings.TrimSpace(host); host == "" {
		host = r.Host
	}
	if host == "" || len(host) > 261 { // a name of 255 bytes, and a port
		return ""
	}
	return "https://" + host
}

func (s *server) studentFrameRoutes(mux *http.ServeMux) {
	v := env("FRAME_DENY", "")
	if v == "" {
		log.Printf("frame check off: FRAME_DENY is empty")
		return
	}
	var deny []netip.Prefix
	if !strings.EqualFold(v, "none") {
		var err error
		if deny, err = parsePrefixes(v); err != nil {
			log.Fatalf("FRAME_DENY: %v", err)
		}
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
		// "url=" and an address in which each byte is escaped: a longer query has no address to check.
		if len(r.URL.RawQuery) > 4+3*frameMaxURL {
			http.Error(w, "the address is too long", http.StatusRequestURITooLong)
			return
		}
		// Without an answer, the page loads the frame and tells the student that it can stay empty.
		a, err := f.check(r.Context(), email, r.URL.Query().Get("url"), pageOrigin(r))
		switch {
		case errors.Is(err, errNoAnswer):
			http.Error(w, "the site does not answer", http.StatusBadGateway)
		case errors.Is(err, errTooLong):
			http.Error(w, "the address is too long", http.StatusRequestURITooLong)
		case errors.Is(err, errTooMany):
			http.Error(w, "too many checks", http.StatusTooManyRequests)
		case err != nil:
			http.Error(w, "busy", http.StatusServiceUnavailable)
		default:
			writeJSON(w, a)
		}
	})
}
