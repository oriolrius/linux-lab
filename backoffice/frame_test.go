// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
)

// labOrigin: the origin of the console page in these tests.
const labOrigin = "https://lab.example.com"

func TestFramable(t *testing.T) {
	const (
		xfo   = "X-Frame-Options"
		csp   = "Content-Security-Policy"
		other = "https://site.example.org/page"
		own   = "https://lab.example.com/docs/"
	)
	cases := []struct {
		name string
		site string
		h    [][2]string
		ok   bool
	}{
		{"no header", other, nil, true},
		{"XFO deny", other, [][2]string{{xfo, "DENY"}}, false},
		{"XFO sameorigin, another site", other, [][2]string{{xfo, "sameorigin"}}, false},
		{"XFO sameorigin, a page of the lab's origin", own, [][2]string{{xfo, " SAMEORIGIN "}}, true},
		{"XFO sameorigin, the lab's host on http", "http://lab.example.com/", [][2]string{{xfo, "SAMEORIGIN"}}, false},
		{"XFO sameorigin, the lab's host on another port", "https://lab.example.com:8443/", [][2]string{{xfo, "SAMEORIGIN"}}, false},
		{"XFO allowall", other, [][2]string{{xfo, "ALLOWALL"}}, true},
		{"XFO allow-from, which no browser reads", other, [][2]string{{xfo, "ALLOW-FROM https://other.example.com"}}, true},
		{"XFO two values that are not known", other, [][2]string{{xfo, "foo, bar"}}, true},
		{"XFO deny in a list", other, [][2]string{{xfo, "foo, DENY"}}, false},
		{"XFO two headers that disagree", own, [][2]string{{xfo, "SAMEORIGIN"}, {xfo, "ALLOWALL"}}, false},
		{"XFO a known value and an unknown one", other, [][2]string{{xfo, "ALLOWALL, foo"}}, false},
		{"CSP self, another site", other, [][2]string{{csp, "default-src 'self'; frame-ancestors 'self'"}}, false},
		{"CSP self, a page of the lab's origin", own, [][2]string{{csp, "frame-ancestors 'self'"}}, true},
		{"CSP self, the lab's host on http", "http://lab.example.com/", [][2]string{{csp, "frame-ancestors 'self'"}}, true},
		{"CSP none", other, [][2]string{{csp, "frame-ancestors 'none'"}}, false},
		{"CSP no source", other, [][2]string{{csp, "frame-ancestors"}}, false},
		{"CSP star", other, [][2]string{{csp, "frame-ancestors *"}}, true},
		{"CSP the lab", other, [][2]string{{csp, "frame-ancestors 'self' https://lab.example.com"}}, true},
		{"CSP the lab, upper case and a slash", other, [][2]string{{csp, "Frame-Ancestors HTTPS://LAB.EXAMPLE.COM/"}}, true},
		{"CSP the lab on http", other, [][2]string{{csp, "frame-ancestors http://lab.example.com"}}, true},
		{"CSP the lab without a scheme", other, [][2]string{{csp, "frame-ancestors lab.example.com"}}, true},
		{"CSP the lab without a scheme, an http site", "http://site.example.org/", [][2]string{{csp, "frame-ancestors lab.example.com"}}, true},
		{"CSP a wildcard", other, [][2]string{{csp, "frame-ancestors https://*.example.com"}}, true},
		{"CSP a wildcard under the lab's name", other, [][2]string{{csp, "frame-ancestors https://*.lab.example.com"}}, false},
		{"CSP another host", other, [][2]string{{csp, "frame-ancestors https://other.example.com"}}, false},
		{"CSP a host that ends as the lab's", other, [][2]string{{csp, "frame-ancestors https://notlab.example.com mylab.example.com"}}, false},
		{"CSP a scheme", other, [][2]string{{csp, "frame-ancestors https:"}}, true},
		{"CSP the http scheme", other, [][2]string{{csp, "frame-ancestors http:"}}, true},
		{"CSP another scheme", other, [][2]string{{csp, "frame-ancestors data:"}}, false},
		{"CSP another port", other, [][2]string{{csp, "frame-ancestors https://lab.example.com:8443"}}, false},
		{"CSP each port", other, [][2]string{{csp, "frame-ancestors https://lab.example.com:*"}}, true},
		{"CSP the port of https", other, [][2]string{{csp, "frame-ancestors https://lab.example.com:443"}}, true},
		{"CSP the port of http", other, [][2]string{{csp, "frame-ancestors http://lab.example.com:80"}}, false},
		// An https page goes through an http source with the default ports only: a browser
		// does not take it for an http source that names the page's own port.
		{"CSP the lab on http with the port of https", other, [][2]string{{csp, "frame-ancestors http://lab.example.com:443"}}, false},
		{"CSP the lab on http with the port of https, XFO does not count", other, [][2]string{{xfo, "ALLOWALL"}, {csp, "frame-ancestors http://lab.example.com:443"}}, false},
		{"CSP the lab on http with each port", other, [][2]string{{csp, "frame-ancestors http://lab.example.com:*"}}, true},
		{"CSP a wildcard on http with the port of https", other, [][2]string{{csp, "frame-ancestors http://*.example.com:443"}}, false},
		{"CSP the lab without a scheme, with the port of https", other, [][2]string{{csp, "frame-ancestors lab.example.com:443"}}, true},
		{"CSP the lab without a scheme, with the port of https, an http site", "http://site.example.org/", [][2]string{{csp, "frame-ancestors lab.example.com:443"}}, false},
		{"CSP self, the lab's host on http with the port of https", "http://lab.example.com:443/", [][2]string{{csp, "frame-ancestors 'self'"}}, false},
		{"CSP self, the lab's host on another port", "https://lab.example.com:8443/", [][2]string{{csp, "frame-ancestors 'self'"}}, false},
		// A star with a port is a source for each browser only when it has a scheme.
		{"CSP a star with each port and no scheme", other, [][2]string{{csp, "frame-ancestors *:*"}}, false},
		{"CSP a star with the port of https and no scheme", other, [][2]string{{csp, "frame-ancestors *:443"}}, false},
		{"CSP a star with each port, on https", other, [][2]string{{csp, "frame-ancestors https://*:*"}}, true},
		{"CSP a star with each port, on http", other, [][2]string{{csp, "frame-ancestors http://*:*"}}, true},
		{"CSP a star with the port of https, on https", other, [][2]string{{csp, "frame-ancestors https://*:443"}}, true},
		{"CSP a wildcard with each port and no scheme", other, [][2]string{{csp, "frame-ancestors *.example.com:*"}}, true},
		{"CSP a path", other, [][2]string{{csp, "frame-ancestors https://lab.example.com/app"}}, false},
		{"CSP a path and the lab", other, [][2]string{{csp, "frame-ancestors https://lab.example.com/app/ https://lab.example.com"}}, true},
		{"CSP without frame-ancestors", other, [][2]string{{csp, "script-src 'self'"}}, true},
		{"CSP lets the lab through, XFO does not count", other, [][2]string{{xfo, "DENY"}, {csp, "frame-ancestors https://lab.example.com"}}, true},
		{"CSP without frame-ancestors, XFO counts", other, [][2]string{{xfo, "DENY"}, {csp, "script-src 'self'"}}, false},
		{"two policies in one header", other, [][2]string{{csp, "frame-ancestors *, frame-ancestors 'none'"}}, false},
		{"two policies in two headers", other, [][2]string{{csp, "frame-ancestors *"}, {csp, "default-src *; frame-ancestors 'none'"}}, false},
		{"the first directive of a policy counts", other, [][2]string{{csp, "frame-ancestors 'none'; frame-ancestors *"}}, false},
		{"the next directive of a policy does not count", other, [][2]string{{csp, "frame-ancestors *; frame-ancestors 'none'"}}, true},
		{"a report-only policy", other, [][2]string{{"Content-Security-Policy-Report-Only", "frame-ancestors 'none'"}}, true},
		// A browser reads a policy with the rules of ASCII: its white space and its letters.
		{"CSP a tab after the name", other, [][2]string{{xfo, "DENY"}, {csp, "frame-ancestors\t*"}}, true},
		{"CSP a no-break space after the name is another name, XFO counts", other, [][2]string{{xfo, "DENY"}, {csp, "frame-ancestors\u00a0*"}}, false},
		{"CSP a no-break space after the name is another name", other, [][2]string{{csp, "frame-ancestors\u00a0'none'"}}, true},
		{"CSP a vertical tab after the name is another name, XFO counts", other, [][2]string{{xfo, "DENY"}, {csp, "frame-ancestors\v*"}}, false},
		{"CSP a name with a letter that is not ASCII, XFO counts", other, [][2]string{{xfo, "DENY"}, {csp, "frame-ancestor\u017f *"}}, false},
		{"CSP a source that is not ASCII", other, [][2]string{{csp, "frame-ancestors https://lab.example.com https://\u00e4.example.com"}}, false},
		{"CSP star and a word that is not ASCII", other, [][2]string{{csp, "frame-ancestors * \u00e9"}}, false},
		{"CSP self with a letter that is not ASCII", own, [][2]string{{csp, "frame-ancestors '\u017felf'"}}, false},
		{"CSP another directive that is not ASCII", other, [][2]string{{xfo, "DENY"}, {csp, "script-src \u00e9; frame-ancestors *"}}, true},
		{"XFO deny between tabs", other, [][2]string{{xfo, "\tDENY\t"}}, false},
		{"XFO deny after a no-break space is a value that no browser knows", other, [][2]string{{xfo, "\u00a0DENY"}}, true},
		{"XFO two values that a no-break space makes different", own, [][2]string{{xfo, "SAMEORIGIN, \u00a0SAMEORIGIN"}}, false},
	}
	for _, c := range cases {
		h := http.Header{}
		for _, kv := range c.h {
			h.Add(kv[0], kv[1])
		}
		site, err := url.Parse(c.site)
		if err != nil {
			t.Fatal(err)
		}
		if ok, why := framable(h, labOrigin, site); ok != c.ok || ok != (why == "") {
			t.Errorf("%s: got %v (%q), want %v", c.name, ok, why, c.ok)
		}
	}
	// A console page on a port that is not the default one of https.
	const labPort = "https://lab.example.com:8443"
	for _, c := range []struct {
		site, policy string
		ok           bool
	}{
		{other, "frame-ancestors https://lab.example.com:8443", true},
		{other, "frame-ancestors https://lab.example.com:*", true},
		{other, "frame-ancestors https://lab.example.com", false},
		{other, "frame-ancestors https://lab.example.com:443", false},
		{other, "frame-ancestors http://lab.example.com:8443", false},
		{other, "frame-ancestors http://lab.example.com:*", true},
		{other, "frame-ancestors http://lab.example.com", false},
		{other, "frame-ancestors http://lab.example.com:80", false},
		{other, "frame-ancestors lab.example.com:8443", true},
		{"http://site.example.org/", "frame-ancestors lab.example.com:8443", false},
		{"http://site.example.org/", "frame-ancestors lab.example.com:*", true},
		{"https://lab.example.com:8443/docs/", "frame-ancestors 'self'", true},
		{"https://lab.example.com/docs/", "frame-ancestors 'self'", false},
		{"http://lab.example.com:8443/docs/", "frame-ancestors 'self'", false},
		{"http://lab.example.com/docs/", "frame-ancestors 'self'", false},
	} {
		h := http.Header{}
		h.Set(csp, c.policy)
		site, err := url.Parse(c.site)
		if err != nil {
			t.Fatal(err)
		}
		if ok, why := framable(h, labPort, site); ok != c.ok || ok != (why == "") {
			t.Errorf("the page on port 8443, %s, %q: got %v (%q), want %v", c.site, c.policy, ok, why, c.ok)
		}
	}
	// The origin of the console page is not known: only a policy for each site lets it through.
	site, _ := url.Parse(other)
	for policy, want := range map[string]bool{"frame-ancestors *": true, "frame-ancestors https://lab.example.com": false, "frame-ancestors https:": false} {
		h := http.Header{}
		h.Set("Content-Security-Policy", policy)
		if ok, _ := framable(h, "", site); ok != want {
			t.Errorf("no origin, %q: got %v, want %v", policy, ok, want)
		}
	}
	h := http.Header{}
	h.Set("X-Frame-Options", "SAMEORIGIN")
	if ok, _ := framable(h, "", site); ok {
		t.Error("no origin, SAMEORIGIN: framable")
	}
}

func TestFrameRefusesPrivate(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer srv.Close()
	// A refused address is a site that does not answer: nothing tells the two apart.
	a, err := newFrameChecker(nil).check(context.Background(), "student", srv.URL, "https://x")
	if !errors.Is(err, errNoAnswer) || a != (frameAnswer{}) {
		t.Fatalf("a loopback server was checked: %+v %v", a, err)
	}
	if a, err := newFrameChecker(nil).check(context.Background(), "student", "file:///etc/passwd", ""); err != nil || a.OK || a.Reason != frameNotWeb {
		t.Fatalf("file URL: %+v %v", a, err)
	}
}

// plainDial connects without a check of the address: for the servers of a test, which are on
// the loopback address and stand in for public sites.
func plainDial(ctx context.Context, network, address string) (net.Conn, error) {
	var d net.Dialer
	return d.DialContext(ctx, network, address)
}

// TestFrameNoAnswer: the cause of a failure can name an address or a resolver of the host's
// network. The student gets one fixed error for each cause, and nothing of the cause.
func TestFrameNoAnswer(t *testing.T) {
	cause := errors.New("lookup intranet.example.com on 10.0.0.0:53: no such host")
	f := newFrameCheckerDial(func(context.Context, string, string) (net.Conn, error) { return nil, cause })
	a, err := f.check(context.Background(), "student", "http://site.example.com/", labOrigin)
	if err != errNoAnswer || a != (frameAnswer{}) {
		t.Fatalf("answer: %+v %v", a, err)
	}
}

// TestFrameRoute: what the page gets. Only an answer about the site has the status 200; on
// each other status the page loads the frame without an answer.
func TestFrameRoute(t *testing.T) {
	routes := func(deny string) func(student, address string) (int, string) {
		t.Setenv("FRAME_DENY", deny)
		mux := http.NewServeMux()
		(&server{}).studentFrameRoutes(mux)
		return func(student, address string) (int, string) {
			r := httptest.NewRequest(http.MethodGet, "/api/student/frame?url="+url.QueryEscape(address), nil)
			if student != "" {
				r.Header.Set("X-Forwarded-Email", student)
			}
			r.Header.Set("X-Forwarded-Host", "lab.example.com")
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, r)
			return w.Code, strings.TrimSpace(w.Body.String())
		}
	}
	// Without the deployment's own addresses there is no check, and no route.
	for _, deny := range []string{"", "  "} {
		if code, _ := routes(deny)("a@example.com", "ftp://site.example.com/"); code != http.StatusNotFound {
			t.Errorf("FRAME_DENY %q: %d, want no route", deny, code)
		}
	}
	// The deployment's own address is one that does not answer.
	own := v4(8, 8, 8, 8).String()
	if code, body := routes(own+", 2001:4860:4860::8888")("a@example.com", "http://"+own+":9/"); code != http.StatusBadGateway || body != "the site does not answer" {
		t.Errorf("an address of FRAME_DENY: %d %q", code, body)
	}
	ask := routes("none")
	for _, c := range []struct {
		student, address string
		code             int
		body             string
	}{
		{"", "https://site.example.com/", http.StatusUnauthorized, "no user"},
		{"a@example.com", "ftp://site.example.com/", http.StatusOK, `{"ok":false,"url":"ftp://site.example.com/","reason":"` + frameNotWeb + `"}`},
		{"a@example.com", "http://127.0.0.1:9/", http.StatusBadGateway, "the site does not answer"},
		{"a@example.com", "http://[::1]:9/private?token=1", http.StatusBadGateway, "the site does not answer"},
		{"a@example.com", "https://site.example.com/" + strings.Repeat("a", frameMaxURL), http.StatusRequestURITooLong, "the address is too long"},
		{"a@example.com", "https://site.example.com/" + strings.Repeat("%", 3*frameMaxURL), http.StatusRequestURITooLong, "the address is too long"},
	} {
		if code, body := ask(c.student, c.address); code != c.code || body != c.body {
			t.Errorf("%q: %d %q, want %d %q", c.address, code, body, c.code, c.body)
		}
	}
	// The limit of a student: the checks above count.
	code := 0
	for i := 0; i < frameRate && code != http.StatusTooManyRequests; i++ {
		code, _ = ask("a@example.com", "ftp://site.example.com/")
	}
	if code != http.StatusTooManyRequests {
		t.Errorf("after %d checks in a minute: %d", frameRate, code)
	}
	if code, _ := ask("b@example.com", "ftp://site.example.com/"); code != http.StatusOK {
		t.Errorf("another student: %d", code)
	}
}

// TestFrameRedirectToRefused: a public site redirects to an address of the host. The first
// connection goes to a server of the test, as if it was public; each other connection goes
// through the dialer of the service. The refused address gets no connection, and the student
// gets no answer.
func TestFrameRedirectToRefused(t *testing.T) {
	var got atomic.Int32
	counted := make(chan struct{}, 64)
	count := func(ln net.Listener) {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			got.Add(1)
			c.Close()
			select {
			case counted <- struct{}{}:
			default:
			}
		}
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	go count(ln)
	_, port, _ := net.SplitHostPort(ln.Addr().String())
	listeners := []net.Listener{ln}
	targets := []string{"http://127.0.0.1:" + port + "/", "http://localhost:" + port + "/", "http://[::ffff:127.0.0.1]:" + port + "/"}
	// The same port on the IPv6 loopback address, where the machine has one.
	if ln6, err := net.Listen("tcp", "[::1]:"+port); err == nil {
		defer ln6.Close()
		go count(ln6)
		listeners = append(listeners, ln6)
		targets = append(targets, "http://[::1]:"+port+"/")
	}
	guarded := frameDialer(nil).DialContext
	for _, target := range targets {
		var hits atomic.Int32
		first := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			hits.Add(1)
			http.Redirect(w, r, target, http.StatusFound)
		}))
		f := newFrameCheckerDial(func(ctx context.Context, network, address string) (net.Conn, error) {
			if address == "public.example.com:80" {
				return plainDial(ctx, network, first.Listener.Addr().String())
			}
			return guarded(ctx, network, address)
		})
		a, err := f.check(context.Background(), "student", "http://public.example.com/", labOrigin)
		first.Close()
		if err != errNoAnswer || a != (frameAnswer{}) {
			t.Errorf("%s: answer %+v %v", target, a, err)
		}
		if hits.Load() != 1 {
			t.Errorf("%s: the first site got %d requests, want 1", target, hits.Load())
		}
		if n := got.Load(); n != 0 {
			t.Fatalf("%s: the refused address got %d connections", target, n)
		}
	}
	// The listeners count: a connection without the check gets to each of them.
	for _, l := range listeners {
		c, err := plainDial(context.Background(), "tcp", l.Addr().String())
		if err != nil {
			t.Fatal(err)
		}
		c.Close()
	}
	for range listeners {
		receive(t, "a listener did not count its connection", counted)
	}
	if int(got.Load()) != len(listeners) {
		t.Fatalf("the listeners counted %d connections, want %d", got.Load(), len(listeners))
	}
}

// testWait: how long a test waits for what another goroutine does, on a slow machine too.
const testWait = 15 * time.Second

// waitFor waits for a condition that another goroutine makes true.
func waitFor(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for end := time.Now().Add(testWait); time.Now().Before(end); time.Sleep(10 * time.Millisecond) {
		if ok() {
			return
		}
	}
	t.Fatalf("after %v: %s", testWait, what)
}

// receive waits for a value that another goroutine sends; without one, the test stops.
func receive[T any](t *testing.T, what string, from <-chan T) T {
	t.Helper()
	select {
	case v := <-from:
		return v
	case <-time.After(testWait):
		t.Fatalf("after %v: %s", testWait, what)
		panic("not reached")
	}
}

// counted reads, under the lock, how many students have a fetch that runs.
func (f *frameChecker) counted() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.busy)
}

// TestFrameDialAfterCancel: the transport goes on with a connection after the student went
// away. The check gives the student's own error, the connection is told to stop, and the
// place of the check stays taken until the connection ends.
func TestFrameDialAfterCancel(t *testing.T) {
	started, stopped, release := make(chan struct{}), make(chan struct{}), make(chan struct{})
	open := sync.OnceFunc(func() { close(release) })
	t.Cleanup(open)
	// A connection that takes its time: it sees that it must stop, and ends when the test says.
	f := newFrameCheckerDial(func(ctx context.Context, network, address string) (net.Conn, error) {
		close(started)
		<-ctx.Done()
		close(stopped)
		<-release
		return nil, ctx.Err()
	})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		_, err := f.check(ctx, "student", "http://site.example.com/", labOrigin)
		done <- err
	}()
	receive(t, "the connection did not start", started)
	cancel()
	if err := receive(t, "the check did not end", done); !errors.Is(err, context.Canceled) {
		t.Fatalf("the check of a student who went away: %v", err)
	}
	receive(t, "the connection was not told to stop", stopped)
	if len(f.slots) != 1 || f.counted() != 1 {
		t.Fatalf("during the connection: %d fetches and %d students counted, want 1 and 1", len(f.slots), f.counted())
	}
	open()
	waitFor(t, "the place of the check is still taken", func() bool { return len(f.slots) == 0 && f.counted() == 0 })
	// A connection for a check that has no place: refused before it starts, with TLS too.
	tr := f.client.Transport.(*http.Transport)
	ended := &permit{f: f, who: "student"}
	for scheme, dial := range map[string]func(context.Context, string, string) (net.Conn, error){"http": tr.DialContext, "https": tr.DialTLSContext} {
		if _, err := dial(context.Background(), "tcp", "site.example.com:80"); !errors.Is(err, errBusy) {
			t.Fatalf("%s: a connection without a check: %v", scheme, err)
		}
		if _, err := dial(context.WithValue(context.Background(), permitKey{}, ended), "tcp", "site.example.com:80"); !errors.Is(err, errBusy) {
			t.Fatalf("%s: a connection for a check that ended: %v", scheme, err)
		}
	}
	if len(f.slots) != 0 || f.counted() != 0 {
		t.Fatalf("after the refused connections: %d fetches and %d students counted", len(f.slots), f.counted())
	}
}

// stuckConn: a connection on which a TLS handshake gets no answer, and that goes on when it is
// closed: the handshake ends when the test opens the gate.
type stuckConn struct {
	reading chan struct{} // closed when the handshake waits for the server
	gate    chan struct{} // closed by the test: the wait ends
	once    sync.Once
}

func (c *stuckConn) Read([]byte) (int, error) {
	c.once.Do(func() { close(c.reading) })
	<-c.gate
	return 0, io.ErrClosedPipe
}
func (c *stuckConn) Write(b []byte) (int, error)      { return len(b), nil }
func (c *stuckConn) Close() error                     { return nil }
func (c *stuckConn) LocalAddr() net.Addr              { return &net.TCPAddr{} }
func (c *stuckConn) RemoteAddr() net.Addr             { return &net.TCPAddr{} }
func (c *stuckConn) SetDeadline(time.Time) error      { return nil }
func (c *stuckConn) SetReadDeadline(time.Time) error  { return nil }
func (c *stuckConn) SetWriteDeadline(time.Time) error { return nil }

// TestFrameHandshakeAfterCancel: the student goes away during the TLS handshake of a site.
// The place of the check stays taken until the handshake ended: what it still does then (it
// can verify a certificate) is work of the check.
func TestFrameHandshakeAfterCancel(t *testing.T) {
	c := &stuckConn{reading: make(chan struct{}), gate: make(chan struct{})}
	open := sync.OnceFunc(func() { close(c.gate) })
	t.Cleanup(open)
	f := newFrameCheckerDial(func(context.Context, string, string) (net.Conn, error) { return c, nil })
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() {
		_, err := f.check(ctx, "student", "https://site.example.com/", labOrigin)
		done <- err
	}()
	receive(t, "the handshake did not start", c.reading)
	cancel()
	if err := receive(t, "the check did not end", done); !errors.Is(err, context.Canceled) {
		t.Fatalf("the check of a student who went away: %v", err)
	}
	if len(f.slots) != 1 || f.counted() != 1 {
		t.Fatalf("during the handshake: %d fetches and %d students counted, want 1 and 1", len(f.slots), f.counted())
	}
	open()
	waitFor(t, "the place of the check is still taken", func() bool { return len(f.slots) == 0 && f.counted() == 0 })
}

// TestFrameTLS: the handshake of an https address is the check's own. The certificate must be
// for the name of the address and from a root that the checker trusts; the request is HTTP/1.1.
func TestFrameTLS(t *testing.T) {
	var protocol atomic.Value
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		protocol.Store(r.Proto)
		w.Header().Set("X-Frame-Options", "DENY")
	}))
	defer srv.Close()
	// Each name is the server of the test, as if it was a public site.
	toServer := func(ctx context.Context, network, _ string) (net.Conn, error) {
		return plainDial(ctx, network, srv.Listener.Addr().String())
	}
	roots := x509.NewCertPool()
	roots.AddCert(srv.Certificate())
	f := newFrameCheckerDial(toServer)
	f.tls = &tls.Config{RootCAs: roots}
	ctx := context.Background()
	// The certificate of the test server is for example.com and the names under it.
	a, err := f.check(ctx, "student", "https://public.example.com/", labOrigin)
	if err != nil || a.OK || a.Reason != frameDenied || a.URL != "https://public.example.com/" {
		t.Fatalf("a certificate for the name of the site: %+v %v", a, err)
	}
	if p, _ := protocol.Load().(string); p != "HTTP/1.1" {
		t.Errorf("the request came with %q, want HTTP/1.1", p)
	}
	if a, err := f.check(ctx, "student", "https://site.example.org/", labOrigin); err != errNoAnswer || a != (frameAnswer{}) {
		t.Errorf("a certificate for another name: %+v %v", a, err)
	}
	// Without the root of the test: the checker has the roots of the system only.
	g := newFrameCheckerDial(toServer)
	if a, err := g.check(ctx, "student", "https://public.example.com/", labOrigin); err != errNoAnswer || a != (frameAnswer{}) {
		t.Errorf("a certificate of a root that is not known: %+v %v", a, err)
	}
	if len(f.slots) != 0 || f.counted() != 0 || len(g.slots) != 0 || g.counted() != 0 {
		t.Errorf("after the checks: %d and %d fetches still counted", len(f.slots), len(g.slots))
	}
}

// TestFrameRedirectReferrer: the site that a redirect leads to does not get the address that
// led to it. The client of the check would give it in Referer, with the query and with the
// fragment, which a browser gives to no site. The first redirect goes to another site, the
// second one stays on it.
func TestFrameRedirectReferrer(t *testing.T) {
	var mu sync.Mutex
	var seen []*http.Request
	next := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		seen = append(seen, r.Clone(context.Background()))
		mu.Unlock()
		if r.URL.Path == "/landing" {
			http.Redirect(w, r, "/final", http.StatusFound)
		}
	}))
	defer next.Close()
	first := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "http://next.example.org/landing?step=2", http.StatusFound)
	}))
	defer first.Close()
	f := newFrameCheckerDial(func(ctx context.Context, network, address string) (net.Conn, error) {
		to := first
		if address == "next.example.org:80" {
			to = next
		}
		return plainDial(ctx, network, to.Listener.Addr().String())
	})
	a, err := f.check(context.Background(), "student", "http://site.example.com/start?token=secret#part", labOrigin)
	if err != nil || !a.OK || a.URL != "http://next.example.org/final" {
		t.Fatalf("the answer: %+v %v", a, err)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(seen) != 2 {
		t.Fatalf("the next site got %d requests, want 2", len(seen))
	}
	for _, r := range seen {
		if v, ok := r.Header["Referer"]; ok {
			t.Errorf("%s got the address that led to it: %q", r.URL, v)
		}
		for name, values := range r.Header {
			if all := strings.Join(values, " "); strings.Contains(all, "secret") || strings.Contains(all, "site.example.com") {
				t.Errorf("%s got a part of the first address in %s: %q", r.URL, name, values)
			}
		}
	}
}

// goneAfter: the context of a student who goes away after the check looked at it stay times
// (check looks when it starts, when it has a place, and before it gives an answer of the
// cache). The next look ends the context. during runs in the last look that finds the
// student: there a test changes what the check finds next.
type goneAfter struct {
	context.Context
	leave  context.CancelFunc
	stay   int32
	looks  atomic.Int32
	during func()
}

func (c *goneAfter) Err() error {
	switch n := c.looks.Add(1); {
	case n > c.stay:
		c.leave()
	case n == c.stay && c.during != nil:
		c.during()
	}
	return c.Context.Err()
}

// TestFrameGoneCaller: a student who goes away during a check gets no answer, also when the
// cache has one, and no request is made for that student.
func TestFrameGoneCaller(t *testing.T) {
	const site = "http://site.example.com/"
	key, answer := labOrigin+" "+site, frameAnswer{OK: true, URL: site}
	var dials atomic.Int32
	checker := func() *frameChecker {
		return newFrameCheckerDial(func(context.Context, string, string) (net.Conn, error) {
			dials.Add(1)
			return nil, errors.New("no connection in this test")
		})
	}
	gone := func(stay int32, during func()) context.Context {
		ctx, leave := context.WithCancel(context.Background())
		t.Cleanup(leave)
		return &goneAfter{Context: ctx, leave: leave, stay: stay, during: during}
	}
	free := func(f *frameChecker, when string) {
		t.Helper()
		if dials.Load() != 0 || len(f.slots) != 0 || f.counted() != 0 {
			t.Errorf("%s: %d connections, %d fetches and %d students counted", when, dials.Load(), len(f.slots), f.counted())
		}
	}
	// The cache has the answer, and the student goes away while the check reads it.
	f := checker()
	f.store(key, answer, time.Now())
	if a, err := f.check(gone(1, nil), "student", site, labOrigin); !errors.Is(err, context.Canceled) || a != (frameAnswer{}) {
		t.Errorf("gone during the first look at the cache: %+v %v", a, err)
	}
	if a, err := f.check(context.Background(), "student", site, labOrigin); err != nil || a != answer {
		t.Errorf("a student who stays: %+v %v", a, err)
	}
	free(f, "an answer of the cache")
	// The cache has no answer, and the student goes away during the wait for a place.
	f = checker()
	if a, err := f.check(gone(1, nil), "student", site, labOrigin); !errors.Is(err, context.Canceled) || a != (frameAnswer{}) {
		t.Errorf("gone during the wait: %+v %v", a, err)
	}
	free(f, "gone during the wait")
	// Another check of the address ends during the wait, and then the student goes away.
	f = checker()
	if a, err := f.check(gone(2, func() { f.store(key, answer, time.Now()) }), "student", site, labOrigin); !errors.Is(err, context.Canceled) || a != (frameAnswer{}) {
		t.Errorf("gone during the second look at the cache: %+v %v", a, err)
	}
	free(f, "gone during the second look at the cache")
}

// TestFrameRedirects: five redirects are followed, six are not; the answer has the last address.
func TestFrameRedirects(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if n, _ := strconv.Atoi(strings.TrimPrefix(r.URL.Path, "/")); n > 0 {
			http.Redirect(w, r, "/"+strconv.Itoa(n-1), http.StatusFound)
		}
	}))
	defer srv.Close()
	f := newFrameCheckerDial(plainDial)
	a, err := f.check(context.Background(), "student", srv.URL+"/"+strconv.Itoa(frameRedirects), labOrigin)
	if err != nil || !a.OK || a.URL != srv.URL+"/0" {
		t.Fatalf("%d redirects: %+v %v", frameRedirects, a, err)
	}
	a, err = f.check(context.Background(), "student", srv.URL+"/"+strconv.Itoa(frameRedirects+1), labOrigin)
	if err != errNoAnswer || a != (frameAnswer{}) {
		t.Fatalf("%d redirects: %+v %v", frameRedirects+1, a, err)
	}
}

// TestFrameLimits: an address that is too long is not checked, and a site cannot make the
// backoffice keep a long address or read large headers.
func TestFrameLimits(t *testing.T) {
	long := strings.Repeat("a", frameMaxURL)
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		switch r.URL.Path {
		case "/long":
			http.Redirect(w, r, "/"+long, http.StatusFound)
		case "/headers":
			w.Header().Set("X-Large", strings.Repeat("b", frameMaxHeader))
		}
	}))
	defer srv.Close()
	f := newFrameCheckerDial(plainDial)
	ctx := context.Background()
	if _, err := f.check(ctx, "student", srv.URL+"/"+long, labOrigin); !errors.Is(err, errTooLong) || hits.Load() != 0 {
		t.Fatalf("a long address: %v, %d requests", err, hits.Load())
	}
	for _, path := range []string{"/long", "/headers"} {
		if a, err := f.check(ctx, "student", srv.URL+path, labOrigin); err != errNoAnswer || a != (frameAnswer{}) {
			t.Errorf("%s: %+v %v", path, a, err)
		}
	}
	if len(f.cache) != 0 {
		t.Errorf("the cache has %d answers of checks that failed", len(f.cache))
	}
	if a, err := f.check(ctx, "student", srv.URL+"/", labOrigin); err != nil || !a.OK {
		t.Errorf("a short address: %+v %v", a, err)
	}
}

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func emptyAnswer(r *http.Request) *http.Response {
	return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader("")), Request: r}
}

// TestFrameBusy: a student has frameInFlight fetches at a time, all the students have
// frameFetches; a check that is past them gets no answer and makes no request. The test has
// its own clock (testing/synctest): time goes on only while each goroutine waits, so the
// limits of time are the real ones and each wait has an exact length.
func TestFrameBusy(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		f := newFrameChecker(nil)
		release := make(chan struct{})
		open := sync.OnceFunc(func() { close(release) })
		t.Cleanup(open)
		started := make(chan struct{}, 4*frameFetches)
		f.client.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
			started <- struct{}{}
			select {
			case <-release:
			case <-r.Context().Done():
				return nil, r.Context().Err()
			}
			return emptyAnswer(r), nil
		})
		ctx := context.Background()
		var wg sync.WaitGroup
		site := func(i int) string { return fmt.Sprintf("https://site-%d.example.com/", i) }
		run := func(who string, i int) {
			wg.Add(1)
			go func() {
				defer wg.Done()
				if a, err := f.check(ctx, who, site(i), labOrigin); err != nil || !a.OK {
					t.Errorf("%s, site %d: %+v %v", who, i, a, err)
				}
			}()
		}
		for i := 0; i < frameInFlight; i++ {
			run("a", i)
		}
		synctest.Wait()
		if len(started) != frameInFlight {
			t.Fatalf("%d fetches of the student started, want %d", len(started), frameInFlight)
		}
		begin := time.Now()
		if _, err := f.check(ctx, "a", site(1000), labOrigin); !errors.Is(err, errTooMany) || time.Since(begin) != 0 {
			t.Fatalf("one more fetch of the student: %v after %v", err, time.Since(begin))
		}
		for i := frameInFlight; i < frameFetches; i++ {
			run("s"+strconv.Itoa(i/frameInFlight), i)
		}
		synctest.Wait()
		if len(started) != frameFetches || len(f.slots) != frameFetches {
			t.Fatalf("%d fetches started and %d counted, want %d", len(started), len(f.slots), frameFetches)
		}
		// All the places are taken: a check waits frameWait for one, and then has no answer.
		begin = time.Now()
		if _, err := f.check(ctx, "z", site(1001), labOrigin); !errors.Is(err, errBusy) || time.Since(begin) != frameWait {
			t.Fatalf("one more fetch of all the students: %v after %v, want after %v", err, time.Since(begin), frameWait)
		}
		// frameQueue checks wait; one more does not wait. A student who goes away stops the wait.
		waiting, cancel := context.WithCancel(ctx)
		defer cancel()
		ends := make(chan error, frameQueue)
		for i := 0; i < frameQueue; i++ {
			go func() {
				_, err := f.check(waiting, "w"+strconv.Itoa(i), site(2000+i), labOrigin)
				ends <- err
			}()
		}
		synctest.Wait()
		if len(f.queue) != frameQueue || len(ends) != 0 {
			t.Fatalf("%d checks wait and %d ended, want %d and 0", len(f.queue), len(ends), frameQueue)
		}
		begin = time.Now()
		if _, err := f.check(ctx, "z", site(1002), labOrigin); !errors.Is(err, errBusy) || time.Since(begin) != 0 {
			t.Fatalf("a check past the ones that wait: %v after %v", err, time.Since(begin))
		}
		cancel()
		synctest.Wait()
		if len(ends) != frameQueue {
			t.Fatalf("%d checks ended when their students went away, want %d", len(ends), frameQueue)
		}
		for i := 0; i < frameQueue; i++ {
			if err := <-ends; !errors.Is(err, context.Canceled) {
				t.Fatalf("a check of a student who went away during the wait: %v", err)
			}
		}
		if len(f.queue) != 0 || len(f.slots) != frameFetches || f.counted() != 1+(frameFetches-1)/frameInFlight {
			t.Fatalf("after the wait: %d wait, %d fetches and %d students counted", len(f.queue), len(f.slots), f.counted())
		}
		// A student who went away before the check: no wait, no request.
		if _, err := f.check(waiting, "z", site(1003), labOrigin); !errors.Is(err, context.Canceled) {
			t.Fatalf("a check of a student who went away: %v", err)
		}
		// The fetches still run: the wait was shorter than the limit of time of a check.
		if len(started) != frameFetches {
			t.Fatalf("%d requests, want the %d of the fetches", len(started), frameFetches)
		}
		open()
		wg.Wait()
		if f.counted() != 0 || len(f.slots) != 0 {
			t.Errorf("after the fetches: %d students and %d fetches still counted", f.counted(), len(f.slots))
		}
		// The answers are in the cache: no fetch, also for a student who has none left.
		f.busy["a"] = frameInFlight
		if a, err := f.check(ctx, "a", site(0), labOrigin); err != nil || !a.OK || len(started) != frameFetches {
			t.Errorf("a cached answer: %+v %v, %d requests", a, err, len(started))
		}
	})
}

func TestFrameRate(t *testing.T) {
	f := newFrameChecker(nil)
	now := time.Now()
	for i := 0; i < frameRate; i++ {
		if !f.allow("a", now) {
			t.Fatalf("refused at %d", i)
		}
	}
	if f.allow("a", now) || !f.allow("b", now) {
		t.Fatal("rate per user")
	}
	if f.allow("a", now.Add(59*time.Second)) {
		t.Fatal("more checks before the minute ends")
	}
	// A minute later the student has checks again, and the one who makes none is forgotten.
	if !f.allow("a", now.Add(time.Minute)) {
		t.Fatal("no checks a minute later")
	}
	if _, ok := f.calls["b"]; ok || len(f.calls) != 1 {
		t.Fatalf("students kept: %d", len(f.calls))
	}
}

func TestFrameCache(t *testing.T) {
	f := newFrameChecker(nil)
	now := time.Now()
	sum := func() int {
		n := 0
		for k, c := range f.cache {
			n += len(k) + len(c.a.URL)
		}
		return n
	}
	f.store("old", frameAnswer{URL: "u"}, now.Add(-frameTTL))
	if _, ok := f.cached("old", now); ok {
		t.Error("an answer of 10 minutes is still used")
	}
	for i := 0; i < frameCacheMax; i++ {
		f.store("k"+strconv.Itoa(i), frameAnswer{OK: true, URL: "u"}, now)
	}
	// The cache was full once: the old answer went, the other ones stay.
	if _, old := f.cache["old"]; old || len(f.cache) != frameCacheMax || f.size != sum() {
		t.Fatalf("a full cache: %d answers, %d bytes counted, %d bytes", len(f.cache), f.size, sum())
	}
	if a, ok := f.cached("k0", now); !ok || !a.OK {
		t.Error("an answer was lost")
	}
	f.store("k0", frameAnswer{URL: "another"}, now)
	if len(f.cache) != frameCacheMax || f.size != sum() {
		t.Fatalf("the same key again: %d answers, %d bytes counted, %d bytes", len(f.cache), f.size, sum())
	}
	// Full, and no answer is old: all of them go.
	f.store("one more", frameAnswer{URL: "u"}, now)
	if len(f.cache) != 1 || f.size != sum() {
		t.Fatalf("after one more: %d answers, %d bytes counted, %d bytes", len(f.cache), f.size, sum())
	}
	// The bytes of the keys and of the addresses have a limit too.
	large := strings.Repeat("u", frameCacheSize/4)
	for i := 0; i < 16; i++ {
		f.store("large"+strconv.Itoa(i), frameAnswer{URL: large}, now)
		if f.size > frameCacheSize || f.size != sum() {
			t.Fatalf("large answer %d: %d bytes counted, %d bytes, the limit is %d", i, f.size, sum(), frameCacheSize)
		}
	}
}

// v4 makes an IPv4 address from its four numbers.
func v4(a, b, c, d byte) netip.Addr { return netip.AddrFrom4([4]byte{a, b, c, d}) }

// nat64of puts an IPv4 address in the well-known NAT64 prefix.
func nat64of(a netip.Addr) netip.Addr {
	v := a.As4()
	return netip.AddrFrom16([16]byte{0, 0x64, 0xff, 0x9b, 12: v[0], v[1], v[2], v[3]})
}

func TestPublicAddr(t *testing.T) {
	public := []netip.Addr{
		netip.MustParseAddr("1.1.1.1"), v4(8, 8, 8, 8), v4(172, 15, 255, 255), v4(172, 32, 0, 1),
		v4(100, 63, 255, 255), v4(100, 128, 0, 1), v4(198, 17, 255, 255), v4(198, 20, 0, 1), v4(223, 255, 255, 254),
		v4(191, 255, 255, 255), v4(192, 0, 1, 1), v4(192, 0, 3, 1), v4(192, 88, 98, 255), v4(192, 88, 100, 0),
		netip.MustParseAddr("2606:4700:4700::1111"), netip.MustParseAddr("2001:4860:4860::8888"),
		netip.MustParseAddr("2000::1"), netip.MustParseAddr("2001:200::1"), netip.MustParseAddr("2003::1"),
		netip.MustParseAddr("2620:4f:8001::1"), netip.MustParseAddr("3fff:1000::1"), netip.MustParseAddr("2a00::1"),
		netip.MustParseAddr("::ffff:1.1.1.1"),
		// A public IPv4 address behind a NAT64 gateway.
		netip.MustParseAddr("64:ff9b::1.1.1.1"), nat64of(v4(8, 8, 8, 8)),
	}
	for _, a := range public {
		if !publicAddr(a, nil) {
			t.Errorf("%s: refused, want public", a)
		}
	}
	refused := []netip.Addr{
		{}, netip.MustParseAddr("0.0.0.0"), v4(0, 1, 2, 3), netip.MustParseAddr("127.0.0.1"), v4(127, 255, 255, 254),
		netip.MustParseAddr("10.0.0.0"), v4(10, 255, 255, 255), netip.MustParseAddr("172.16.0.0"), v4(172, 31, 255, 255),
		netip.MustParseAddr("192.168.0.0"), v4(192, 168, 255, 255), netip.MustParseAddr("169.254.0.0"), v4(169, 254, 169, 254),
		netip.MustParseAddr("100.64.0.1"), v4(100, 127, 255, 255), netip.MustParseAddr("192.0.2.1"),
		netip.MustParseAddr("198.18.0.0"), v4(198, 19, 255, 255), netip.MustParseAddr("198.51.100.1"),
		netip.MustParseAddr("203.0.113.7"), netip.MustParseAddr("224.0.0.0"), v4(239, 255, 255, 255),
		netip.MustParseAddr("240.0.0.0"), v4(255, 255, 255, 255),
		// The protocol assignments and the anycast services.
		v4(192, 0, 0, 1), v4(192, 0, 0, 9), v4(192, 0, 0, 10), v4(192, 0, 0, 170), v4(192, 88, 99, 1),
		v4(192, 31, 196, 1), v4(192, 52, 193, 1), v4(192, 175, 48, 1),
		netip.MustParseAddr("::"), netip.MustParseAddr("::1"), netip.MustParseAddr("::2"), netip.MustParseAddr("fe80::1"),
		netip.MustParseAddr("fe80::1%eth0"), netip.MustParseAddr("fc00::1"), netip.MustParseAddr("fd12:3456:789a::1"),
		netip.MustParseAddr("fec0::1"), netip.MustParseAddr("ff02::1"), netip.MustParseAddr("2001:db8::1"),
		netip.MustParseAddr("3fff::1"), netip.MustParseAddr("100::1"), netip.MustParseAddr("100:0:0:1::1"),
		netip.MustParseAddr("2001:1::1"), netip.MustParseAddr("2001:2::1"), netip.MustParseAddr("2001:20::1"),
		netip.MustParseAddr("2001:1ff:ffff::1"), netip.MustParseAddr("2620:4f:8000::1"), netip.MustParseAddr("5f00::1"),
		netip.MustParseAddr("1000::1"), netip.MustParseAddr("4000::1"), netip.MustParseAddr("e000::1"),
		// An IPv4 address inside an IPv6 one: the private one, and with a zone.
		netip.MustParseAddr("::ffff:127.0.0.1"), netip.MustParseAddr("::ffff:10.0.0.0"), netip.MustParseAddr("::ffff:100.64.0.1%eth0"),
		netip.MustParseAddr("::127.0.0.1"), netip.MustParseAddr("::1.1.1.1"), netip.MustParseAddr("::ffff:0:127.0.0.1"),
		netip.MustParseAddr("::ffff:0:1.1.1.1"), netip.MustParseAddr("64:ff9b::127.0.0.1"), netip.MustParseAddr("64:ff9b::10.0.0.0"),
		netip.MustParseAddr("64:ff9b::192.168.0.0"), nat64of(v4(169, 254, 169, 254)), netip.MustParseAddr("64:ff9b:1::1"),
		netip.MustParseAddr("64:ff9b:1::1.1.1.1"), netip.MustParseAddr("64:ff9b::1:0:0"),
		netip.MustParseAddr("2002:7f00:1::1"), netip.MustParseAddr("2002:101:101::1"), netip.MustParseAddr("2001:0:7f00:1::1"),
		netip.MustParseAddr("2002:a00::1%eth0"),
	}
	for _, a := range refused {
		if publicAddr(a, nil) {
			t.Errorf("%s: public, want refused", a)
		}
	}
}

// block: a block of addresses that are not public, written here from IANA's registries and
// not from the tables of frame.go. before and after: the address before the first one and the
// address after the last one are public.
type block struct {
	p             netip.Prefix
	before, after bool
}

func b4(a, b, c, d byte, bits int, before, after bool) block {
	return block{netip.PrefixFrom(v4(a, b, c, d), bits), before, after}
}

func b6(s string, before, after bool) block { return block{netip.MustParsePrefix(s), before, after} }

// last gives the last address of a prefix.
func last(p netip.Prefix) netip.Addr {
	b := p.Addr().AsSlice()
	for i := p.Bits(); i < 8*len(b); i++ {
		b[i/8] |= 0x80 >> (i % 8)
	}
	a, _ := netip.AddrFromSlice(b)
	return a
}

// TestPublicAddrBlocks: the first and the last address of each block are refused, and the
// addresses next to the block are what the registries say. An IPv4 address has the same
// answer in its IPv6 form and behind the well-known NAT64 prefix.
func TestPublicAddrBlocks(t *testing.T) {
	blocks := []block{
		b4(0, 0, 0, 0, 8, false, true),
		b4(10, 0, 0, 0, 8, true, true),
		b4(100, 64, 0, 0, 10, true, true),
		b4(127, 0, 0, 0, 8, true, true),
		b4(169, 254, 0, 0, 16, true, true),
		b4(172, 16, 0, 0, 12, true, true),
		b4(192, 0, 0, 0, 24, true, true),
		b4(192, 0, 2, 0, 24, true, true),
		b4(192, 31, 196, 0, 24, true, true),
		b4(192, 52, 193, 0, 24, true, true),
		b4(192, 88, 99, 0, 24, true, true),
		b4(192, 168, 0, 0, 16, true, true),
		b4(192, 175, 48, 0, 24, true, true),
		b4(198, 18, 0, 0, 15, true, true),
		b4(198, 51, 100, 0, 24, true, true),
		b4(203, 0, 113, 0, 24, true, true),
		b4(224, 0, 0, 0, 3, true, false), // multicast and reserved, to the last address
		b6("::/3", false, true),          // each address before the global unicast block
		b6("2001::/23", true, true),
		b6("2001:db8::/32", true, true),
		b6("2002::/16", true, true),
		b6("2620:4f:8000::/48", true, true),
		b6("3fff::/20", true, true),
		b6("4000::/2", true, false), // each address after the global unicast block
		b6("8000::/1", false, false),
		b6("64:ff9b:1::/48", false, false), // NAT64 of one network
	}
	check := func(a netip.Addr, want bool, what string) {
		t.Helper()
		forms := []netip.Addr{a}
		if a.Is4() {
			forms = append(forms, netip.AddrFrom16(a.As16()), nat64of(a))
		}
		for _, form := range forms {
			if got := publicAddr(form, nil); got != want {
				t.Errorf("%s (%s): public=%v, want %v", form, what, got, want)
			}
		}
	}
	for _, b := range blocks {
		first, end := b.p.Addr(), last(b.p)
		check(first, false, "the first of "+b.p.String())
		check(end, false, "the last of "+b.p.String())
		if prev := first.Prev(); prev.IsValid() {
			check(prev, b.before, "before "+b.p.String())
		}
		if next := end.Next(); next.IsValid() {
			check(next, b.after, "after "+b.p.String())
		}
	}
}

func TestFrameDeny(t *testing.T) {
	// An address, a prefix, and an IPv4 address in its IPv6 form (kept as the IPv4 address).
	deny, err := parsePrefixes("::ffff:1.1.1.1, 2606:4700::/32\n\t2001:4860:4860::8844")
	if err != nil || len(deny) != 3 {
		t.Fatalf("parsePrefixes: %v %v", deny, err)
	}
	for _, s := range []string{"1.1.1.1", "::ffff:1.1.1.1", "64:ff9b::1.1.1.1", "2606:4700:4700::1111", "2606:4700:4700::1111%eth0", "2001:4860:4860::8844"} {
		if !publicAddr(netip.MustParseAddr(s), nil) {
			t.Errorf("%s: not public without the deny list", s)
		}
		if publicAddr(netip.MustParseAddr(s), deny) {
			t.Errorf("%s: public, want refused by the deny list", s)
		}
	}
	for _, a := range []netip.Addr{v4(1, 1, 1, 2), nat64of(v4(1, 1, 1, 2)), netip.MustParseAddr("2606:4701::1"), netip.MustParseAddr("2001:4860:4860::8888")} {
		if !publicAddr(a, deny) {
			t.Errorf("%s: the deny list refused an address that it does not have", a)
		}
	}
	// The NAT64 prefix in the deny list: no address behind the gateway.
	if deny, err := parsePrefixes("64:ff9b::/96"); err != nil || publicAddr(netip.MustParseAddr("64:ff9b::1.1.1.1"), deny) {
		t.Errorf("the NAT64 prefix in the deny list: %v", err)
	}
	if deny, err := parsePrefixes(""); err != nil || len(deny) != 0 {
		t.Errorf("empty: %v %v", deny, err)
	}
	for _, bad := range []string{"lab.example.com", "1.1.1.1/33", "::ffff:10.0.0.0/104", "1.1.1", "1.1.1.1/8", "2606:4700::1/32",
		"fe80::1%eth0/64", "2606:4700:4700::1111%eth0", " , ", "1.1.1.1;10.0.0.0"} {
		if _, err := parsePrefixes(bad); err == nil {
			t.Errorf("%q: no error", bad)
		}
	}
	// The dialer's Control: the network and the address of the connection, as the dialer gives them.
	control := publicOnly(deny)
	for _, c := range []struct {
		network, address string
		ok               bool
	}{
		{"tcp4", "1.1.1.1:443", false}, {"tcp6", "[2606:4700:4700::1111]:443", false}, {"tcp4", "127.0.0.1:80", false},
		{"tcp6", "[::1]:80", false}, {"tcp6", "[fe80::1%eth0]:80", false}, {"tcp4", "lab.example.com:443", false},
		{"tcp4", "1.1.1.1", false}, {"tcp4", "", false},
		{"tcp4", net.JoinHostPort(v4(8, 8, 8, 8).String(), "443"), true}, {"tcp6", "[2001:4860:4860::8888]:443", true},
		// Each other network is refused, also with a public address.
		{"tcp", net.JoinHostPort(v4(8, 8, 8, 8).String(), "443"), false}, {"udp4", net.JoinHostPort(v4(8, 8, 8, 8).String(), "443"), false},
		{"udp6", "[2001:4860:4860::8888]:443", false}, {"unix", "/run/docker.sock", false}, {"ip4:icmp", v4(8, 8, 8, 8).String(), false},
	} {
		if err := control(c.network, c.address, nil); (err == nil) != c.ok {
			t.Errorf("control(%q, %q): %v, want ok=%v", c.network, c.address, err, c.ok)
		}
	}
}

// reserved4 and reserved say, from the bytes alone, that an address is not public. They are
// written without the tables and the netip tests of frame.go, to check them.
func reserved4(p []byte) bool {
	return p[0] == 0 || p[0] == 10 || p[0] == 127 || (p[0] == 100 && p[1]&0xc0 == 64) || (p[0] == 169 && p[1] == 254) ||
		(p[0] == 172 && p[1]&0xf0 == 16) || (p[0] == 192 && p[1] == 168) ||
		(p[0] == 192 && p[1] == 0 && (p[2] == 0 || p[2] == 2)) || (p[0] == 192 && p[1] == 31 && p[2] == 196) ||
		(p[0] == 192 && p[1] == 52 && p[2] == 193) || (p[0] == 192 && p[1] == 88 && p[2] == 99) ||
		(p[0] == 192 && p[1] == 175 && p[2] == 48) || (p[0] == 198 && p[1]&0xfe == 18) ||
		(p[0] == 198 && p[1] == 51 && p[2] == 100) || (p[0] == 203 && p[1] == 0 && p[2] == 113) || p[0] >= 224
}

func reserved(a netip.Addr) bool {
	b := a.As16()
	if a.Is4() || a.Is4In6() {
		return reserved4(b[12:])
	}
	switch {
	case bytes.Equal(b[:12], []byte{0, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0}): // NAT64: the IPv4 address inside
		return reserved4(b[12:])
	case b[0]>>5 != 1: // not global unicast (2000::/3)
		return true
	case b[0] == 0x20 && b[1] == 0x01 && b[2] <= 0x01: // IETF protocol assignments
		return true
	case b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x0d && b[3] == 0xb8, b[0] == 0x3f && b[1] == 0xff && b[2] <= 0x0f: // documentation
		return true
	case b[0] == 0x20 && b[1] == 0x02: // 6to4
		return true
	case bytes.Equal(b[:6], []byte{0x26, 0x20, 0, 0x4f, 0x80, 0}): // AS112
		return true
	}
	return false
}

// FuzzPublicAddr: an address is public exactly when no block of the registries has it, in each
// of its forms (IPv4, IPv4 inside IPv6, with a zone), and the dialer's Control says the same.
func FuzzPublicAddr(f *testing.F) {
	for _, s := range []string{"127.0.0.1", "10.0.0.0", "100.64.0.1", "1.1.1.1", "198.18.0.0", "240.0.0.0", "::1", "fe80::1",
		"2001:db8::1", "64:ff9b::a00:1", "64:ff9b::101:101", "2002:a00:1::1", "2606:4700:4700::1111", "::ffff:127.0.0.1",
		"fec0::1", "100::1", "2001:2::1", "2620:4f:8000::1", "5f00::1", "3fff::1", "4000::1"} {
		b := netip.MustParseAddr(s).As16()
		f.Add(b[:], "")
		f.Add(b[12:], "eth0")
	}
	for _, v := range [][]byte{{192, 0, 0, 9}, {192, 88, 99, 1}, {192, 31, 196, 1}, {192, 52, 193, 1}, {192, 175, 48, 1}, {192, 0, 1, 1}} {
		f.Add(v, "")
	}
	f.Fuzz(func(t *testing.T, raw []byte, zone string) {
		var a netip.Addr
		switch len(raw) {
		case 4:
			a = netip.AddrFrom4([4]byte(raw))
		case 16:
			a = netip.AddrFrom16([16]byte(raw))
		default:
			return
		}
		got := publicAddr(a, nil)
		if got == reserved(a) {
			t.Fatalf("%s: public=%v, and the blocks say the opposite", a, got)
		}
		// The same address in its other forms.
		forms := []netip.Addr{netip.AddrFrom16(a.As16()), a.Unmap()}
		if a.Is6() && !strings.ContainsAny(zone, "%]/ ") {
			forms = append(forms, a.WithZone(zone))
		}
		for _, form := range forms {
			if publicAddr(form, nil) != got {
				t.Fatalf("%s is public=%v, its form %s is not the same", a, got, form)
			}
		}
		if a.Is4() {
			// Behind the well-known NAT64 prefix, the IPv4 address is the one that counts. The
			// other forms that carry an IPv4 address inside an IPv6 one are never public.
			if in := nat64of(a); publicAddr(in, nil) != got {
				t.Fatalf("%s is public=%v, %s is not the same", a, got, in)
			}
			v := a.As4()
			for _, in := range []netip.Addr{
				netip.AddrFrom16([16]byte{12: v[0], v[1], v[2], v[3]}),                            // IPv4-compatible
				netip.AddrFrom16([16]byte{8: 0xff, 0xff, 0, 0, v[0], v[1], v[2], v[3]}),           // IPv4-translated
				netip.AddrFrom16([16]byte{0, 0x64, 0xff, 0x9b, 0, 1, 12: v[0], v[1], v[2], v[3]}), // NAT64 of one network
				netip.AddrFrom16([16]byte{0x20, 0x02, v[0], v[1], v[2], v[3]}),                    // 6to4
				netip.AddrFrom16([16]byte{0x20, 0x01, 0, 0, v[0], v[1], v[2], v[3]}),              // Teredo
			} {
				if publicAddr(in, nil) {
					t.Fatalf("%s: public", in)
				}
			}
		}
		// The deployment's own address is refused, and the Control agrees with publicAddr.
		own := a.Unmap().WithZone("")
		if publicAddr(a, []netip.Prefix{netip.PrefixFrom(own, own.BitLen())}) {
			t.Fatalf("%s: public, but it is in the deny list", a)
		}
		for _, network := range []string{"tcp4", "tcp6"} {
			if err := publicOnly(nil)(network, net.JoinHostPort(a.String(), "443"), nil); (err == nil) != got {
				t.Fatalf("%s: publicAddr=%v, Control(%s): %v", a, got, network, err)
			}
		}
		if err := publicOnly(nil)("udp4", net.JoinHostPort(a.String(), "443"), nil); err == nil {
			t.Fatalf("%s: the Control let a network through that is not TCP", a)
		}
	})
}

// FuzzFramable: the headers of a site never stop the check; an answer has a reason exactly
// when it refuses; a policy that lets no site through always refuses, a report-only policy
// changes nothing, DENY refuses when no policy has a frame-ancestors directive, and a policy
// in which each directive has a character that is not ASCII lets through no more than no policy.
func FuzzFramable(f *testing.F) {
	f.Add("DENY", "", labOrigin, "https://site.example.org/")
	f.Add(" sameorigin ", "default-src 'self'; frame-ancestors 'self'", labOrigin, "https://lab.example.com/docs/")
	f.Add("", "frame-ancestors https://*.example.com;;frame-ancestors", labOrigin, "http://site.example.org:8080/")
	f.Add("ALLOWALL, foo", "FRAME-ANCESTORS *, frame-ancestors lab.example.com:*", "", "")
	f.Add("deny", "script-src 'self', frame-ancestors https: http://lab.example.com:80/path", "https://lab.example.com:8443", "://")
	f.Add("\u00a0DENY, sameorigin", "frame-ancestors\u00a0*; frame-ancestor\u017f *, frame-ancestors\t'\u017felf' \u00e9", labOrigin, "https://lab.example.com/")
	f.Fuzz(func(t *testing.T, xfo, csp, page, site string) {
		h := http.Header{}
		h.Add("X-Frame-Options", xfo)
		h.Add("Content-Security-Policy", csp)
		u, _ := url.Parse(site)
		ok, why := framable(h, page, u)
		if ok != (why == "") {
			t.Fatalf("ok=%v with the reason %q", ok, why)
		}
		none := h.Clone()
		none.Add("Content-Security-Policy", "frame-ancestors 'none'")
		if ok, _ := framable(none, page, u); ok {
			t.Fatal("framable with a policy that lets no site through")
		}
		report := h.Clone()
		report.Add("Content-Security-Policy-Report-Only", "frame-ancestors 'none'")
		if got, _ := framable(report, page, u); got != ok {
			t.Fatal("a report-only policy changed the answer")
		}
		// The one value "deny" as a browser reads it: spaces and tabs around four ASCII letters.
		deny := strings.Trim(xfo, " \t")
		isDeny := len(deny) == 4 && deny[0]|0x20 == 'd' && deny[1]|0x20 == 'e' && deny[2]|0x20 == 'n' && deny[3]|0x20 == 'y'
		if ok && !strings.Contains(strings.ToLower(csp), "frame-ancestors") && isDeny {
			t.Fatalf("X-Frame-Options %q: framable", xfo)
		}
		alone := http.Header{}
		alone.Add("X-Frame-Options", xfo)
		without, _ := framable(alone, page, u)
		odd := alone.Clone()
		odd.Add("Content-Security-Policy", strings.NewReplacer(";", "\u00e9;", ",", "\u00e9,").Replace(csp)+"\u00e9")
		if with, _ := framable(odd, page, u); with && !without {
			t.Fatalf("a policy that is not ASCII let the page through: %q", csp)
		}
	})
}

// FuzzFrameURL: the address that a student gives. Only an http or https address with a host
// and of a length that the check accepts gets to the network (here a transport that connects
// to nothing), and no text stops the check.
func FuzzFrameURL(f *testing.F) {
	for _, s := range []string{"https://lab.example.com/", "http://127.0.0.1:8080/", "file:///etc/passwd", "ftp://example.com/",
		"javascript:alert(1)", "//example.com/", "http://[::1]/", "http://[fe80::1%25eth0]/", "https://user:pw@example.com/a?b#c",
		"http://example.com:99999/", "ht tp://x", "", "https://", "http://:", "http://:80/", "https://@/", "http://[::%25\xff]",
		"https://example.com/" + strings.Repeat("a", frameMaxURL)} {
		f.Add(s)
	}
	f.Fuzz(func(t *testing.T, raw string) {
		asked := 0
		c := newFrameChecker(nil)
		c.client.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
			asked++
			if r.URL.Scheme != "http" && r.URL.Scheme != "https" {
				t.Fatalf("%q: a request with the scheme %q", raw, r.URL.Scheme)
			}
			if r.URL.Hostname() == "" {
				t.Fatalf("%q: a request without a host", raw)
			}
			if len(r.URL.String()) > frameMaxURL {
				t.Fatalf("a request with an address of %d bytes", len(r.URL.String()))
			}
			return emptyAnswer(r), nil
		})
		a, err := c.check(context.Background(), "student", raw, labOrigin)
		u, perr := url.Parse(raw)
		web := perr == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Hostname() != ""
		switch {
		case err != nil:
			if !errors.Is(err, errTooLong) || asked != 0 || len(raw) <= frameMaxURL/3 {
				t.Fatalf("%q: %v, %d requests", raw, err, asked)
			}
		case !web && (a.OK || asked != 0):
			t.Fatalf("%q is not a web address: ok=%v, %d requests", raw, a.OK, asked)
		case web && !(a.OK && asked == 1) && !(a.Reason == frameNotWeb && asked == 0):
			// One request and its answer, or no request: the address is not one for a request.
			t.Fatalf("%q is a web address: ok=%v (%q), %d requests", raw, a.OK, a.Reason, asked)
		case a.OK != (a.Reason == ""):
			t.Fatalf("%q: ok=%v with the reason %q", raw, a.OK, a.Reason)
		}
	})
}
