// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

import (
	"bytes"
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestFramable(t *testing.T) {
	const origin = "https://lab.example.com"
	cases := []struct {
		h  map[string]string
		ok bool
	}{
		{map[string]string{}, true},
		{map[string]string{"X-Frame-Options": "DENY"}, false},
		{map[string]string{"X-Frame-Options": "sameorigin"}, false},
		{map[string]string{"Content-Security-Policy": "default-src 'self'; frame-ancestors 'self'"}, false},
		{map[string]string{"Content-Security-Policy": "frame-ancestors 'none'"}, false},
		{map[string]string{"Content-Security-Policy": "frame-ancestors *"}, true},
		{map[string]string{"Content-Security-Policy": "frame-ancestors 'self' https://lab.example.com"}, true},
		{map[string]string{"Content-Security-Policy": "frame-ancestors https://*.example.com"}, true},
		{map[string]string{"Content-Security-Policy": "script-src 'self'"}, true},
	}
	for _, c := range cases {
		h := http.Header{}
		for k, v := range c.h {
			h.Set(k, v)
		}
		if ok, why := framable(h, origin); ok != c.ok {
			t.Errorf("%v: got %v (%s), want %v", c.h, ok, why, c.ok)
		}
	}
}

func TestFrameRefusesPrivate(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer srv.Close()
	a := newFrameChecker(nil).check(context.Background(), srv.URL, "https://x")
	if a.OK {
		t.Fatalf("a loopback server was checked: %+v", a)
	}
	// The answer does not show the address that was refused.
	if a.Reason != "the address is not a public one" {
		t.Fatalf("reason of a refused address: %q", a.Reason)
	}
	if a := newFrameChecker(nil).check(context.Background(), "file:///etc/passwd", ""); a.OK {
		t.Fatalf("file URL: %+v", a)
	}
}

// v4 makes an IPv4 address from its four numbers.
func v4(a, b, c, d byte) netip.Addr { return netip.AddrFrom4([4]byte{a, b, c, d}) }

func TestPublicAddr(t *testing.T) {
	public := []netip.Addr{
		netip.MustParseAddr("1.1.1.1"), v4(8, 8, 8, 8), v4(172, 15, 255, 255), v4(172, 32, 0, 1),
		v4(100, 63, 255, 255), v4(100, 128, 0, 1), v4(198, 17, 255, 255), v4(198, 20, 0, 1), v4(223, 255, 255, 254),
		netip.MustParseAddr("2606:4700:4700::1111"), netip.MustParseAddr("2001:4860:4860::8888"),
		netip.MustParseAddr("::ffff:1.1.1.1"),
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
		netip.MustParseAddr("::"), netip.MustParseAddr("::1"), netip.MustParseAddr("fe80::1"), netip.MustParseAddr("fe80::1%eth0"),
		netip.MustParseAddr("fc00::1"), netip.MustParseAddr("fd12:3456:789a::1"), netip.MustParseAddr("fec0::1"),
		netip.MustParseAddr("ff02::1"), netip.MustParseAddr("2001:db8::1"), netip.MustParseAddr("3fff::1"),
		// An IPv4 address inside an IPv6 one: the private one, and with a zone.
		netip.MustParseAddr("::ffff:127.0.0.1"), netip.MustParseAddr("::ffff:10.0.0.0"), netip.MustParseAddr("::ffff:100.64.0.1%eth0"),
		netip.MustParseAddr("::127.0.0.1"), netip.MustParseAddr("::ffff:0:127.0.0.1"),
		netip.MustParseAddr("64:ff9b::127.0.0.1"), netip.MustParseAddr("64:ff9b::10.0.0.0"), netip.MustParseAddr("64:ff9b:1::1"),
		netip.MustParseAddr("2002:7f00:1::1"), netip.MustParseAddr("2001:0:7f00:1::1"), netip.MustParseAddr("2002:a00::1%eth0"),
	}
	for _, a := range refused {
		if publicAddr(a, nil) {
			t.Errorf("%s: public, want refused", a)
		}
	}
}

func TestFrameDeny(t *testing.T) {
	// An address, a prefix, and an IPv4 address in its IPv6 form (kept as the IPv4 address).
	deny, err := parsePrefixes("::ffff:1.1.1.1, 2606:4700::/32 2001:4860:4860::8844")
	if err != nil || len(deny) != 3 {
		t.Fatalf("parsePrefixes: %v %v", deny, err)
	}
	for _, s := range []string{"1.1.1.1", "::ffff:1.1.1.1", "2606:4700:4700::1111", "2606:4700:4700::1111%eth0", "2001:4860:4860::8844"} {
		if !publicAddr(netip.MustParseAddr(s), nil) {
			t.Errorf("%s: not public without the deny list", s)
		}
		if publicAddr(netip.MustParseAddr(s), deny) {
			t.Errorf("%s: public, want refused by the deny list", s)
		}
	}
	for _, a := range []netip.Addr{v4(1, 1, 1, 2), netip.MustParseAddr("2606:4701::1"), netip.MustParseAddr("2001:4860:4860::8888")} {
		if !publicAddr(a, deny) {
			t.Errorf("%s: the deny list refused an address that it does not have", a)
		}
	}
	if deny, err := parsePrefixes(""); err != nil || len(deny) != 0 {
		t.Errorf("empty: %v %v", deny, err)
	}
	for _, bad := range []string{"lab.example.com", "1.1.1.1/33", "::ffff:10.0.0.0/104", "1.1.1"} {
		if _, err := parsePrefixes(bad); err == nil {
			t.Errorf("%q: no error", bad)
		}
	}
	// The dialer's Control: the address of the connection, as the dialer gives it.
	control := publicOnly(deny)
	for address, ok := range map[string]bool{
		"1.1.1.1:443": false, "[2606:4700:4700::1111]:443": false, "127.0.0.1:80": false, "[::1]:80": false,
		"[fe80::1%eth0]:80": false, "lab.example.com:443": false, "1.1.1.1": false, "": false,
		net.JoinHostPort(v4(8, 8, 8, 8).String(), "443"): true, "[2001:4860:4860::8888]:443": true,
	} {
		if err := control("tcp", address, nil); (err == nil) != ok {
			t.Errorf("control(%q): %v, want ok=%v", address, err, ok)
		}
	}
}

// reserved says, from the bytes alone, that an address is in a block that is not public. It
// is written without the netip tests that publicAddr uses, to check them.
func reserved(a netip.Addr) bool {
	b := a.As16()
	v4in := func(p []byte) bool {
		return p[0] == 0 || p[0] == 10 || p[0] == 127 || (p[0] == 100 && p[1]&0xc0 == 64) || (p[0] == 169 && p[1] == 254) ||
			(p[0] == 172 && p[1]&0xf0 == 16) || (p[0] == 192 && p[1] == 168) || (p[0] == 192 && p[1] == 0 && p[2] == 2) ||
			(p[0] == 198 && p[1]&0xfe == 18) || (p[0] == 198 && p[1] == 51 && p[2] == 100) ||
			(p[0] == 203 && p[1] == 0 && p[2] == 113) || p[0] >= 224
	}
	if a.Is4() || a.Is4In6() {
		return v4in(b[12:])
	}
	zero := func(p []byte) bool { return bytes.Equal(p, make([]byte, len(p))) }
	switch {
	case zero(b[:12]): // ::, ::1 and the IPv4-compatible addresses
		return true
	case zero(b[:8]) && b[8] == 0xff && b[9] == 0xff && b[10] == 0 && b[11] == 0: // IPv4-translated
		return true
	case b[0] == 0 && b[1] == 0x64 && b[2] == 0xff && b[3] == 0x9b && (zero(b[4:12]) || (b[4] == 0 && b[5] == 1)): // NAT64
		return true
	case b[0] == 0x20 && b[1] == 0x01 && b[2] == 0 && b[3] == 0: // Teredo
		return true
	case b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x0d && b[3] == 0xb8, b[0] == 0x3f && b[1] == 0xff && b[2]&0xf0 == 0: // documentation
		return true
	case b[0] == 0x20 && b[1] == 0x02: // 6to4
		return true
	case b[0]&0xfe == 0xfc, b[0] == 0xfe && b[1]&0x80 == 0x80, b[0] == 0xff: // unique local, link-local and site-local, multicast
		return true
	}
	return false
}

// FuzzPublicAddr: an address of a block that is not public is refused in each of its forms
// (IPv4, IPv4 inside IPv6, with a zone), and the dialer's Control says the same.
func FuzzPublicAddr(f *testing.F) {
	for _, s := range []string{"127.0.0.1", "10.0.0.0", "100.64.0.1", "1.1.1.1", "198.18.0.0", "240.0.0.0", "::1", "fe80::1",
		"2001:db8::1", "64:ff9b::a00:1", "2002:a00:1::1", "2606:4700:4700::1111", "::ffff:127.0.0.1", "fec0::1"} {
		b := netip.MustParseAddr(s).As16()
		f.Add(b[:], "")
		f.Add(b[12:], "eth0")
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
		if got && reserved(a) {
			t.Fatalf("%s: public, but it is in a block that is not", a)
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
			// The forms that carry the IPv4 address inside an IPv6 one are never public.
			v := a.As4()
			for _, prefix := range []string{"::", "::ffff:0:", "64:ff9b::"} {
				if in := netip.MustParseAddr(prefix + a.String()); publicAddr(in, nil) {
					t.Fatalf("%s: public", in)
				}
			}
			sixtofour := [16]byte{0x20, 0x02, v[0], v[1], v[2], v[3]}
			if in := netip.AddrFrom16(sixtofour); publicAddr(in, nil) {
				t.Fatalf("%s: public", in)
			}
		}
		// The deployment's own address is refused, and the Control agrees with publicAddr.
		own := a.Unmap().WithZone("")
		if publicAddr(a, []netip.Prefix{netip.PrefixFrom(own, own.BitLen())}) {
			t.Fatalf("%s: public, but it is in the deny list", a)
		}
		if err := publicOnly(nil)("tcp", net.JoinHostPort(a.String(), "443"), nil); (err == nil) != got {
			t.Fatalf("%s: publicAddr=%v, Control: %v", a, got, err)
		}
	})
}

// FuzzFramable: the headers of a site never stop the check, and an answer has a reason
// exactly when it refuses.
func FuzzFramable(f *testing.F) {
	f.Add("DENY", "", "https://lab.example.com")
	f.Add(" sameorigin ", "default-src 'self'; frame-ancestors 'self'", "https://lab.example.com")
	f.Add("", "frame-ancestors https://*.example.com;;frame-ancestors", "https://lab.example.com")
	f.Add("ALLOWALL", "FRAME-ANCESTORS *", "")
	f.Fuzz(func(t *testing.T, xfo, csp, origin string) {
		h := http.Header{}
		h.Add("X-Frame-Options", xfo)
		h.Add("Content-Security-Policy", csp)
		ok, why := framable(h, origin)
		if ok != (why == "") {
			t.Fatalf("ok=%v with the reason %q", ok, why)
		}
		if v := strings.ToUpper(strings.TrimSpace(xfo)); ok && (v == "DENY" || v == "SAMEORIGIN") {
			t.Fatalf("X-Frame-Options %q: framable", xfo)
		}
	})
}

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// FuzzFrameURL: the address that a student gives. Only an http or https address with a host
// gets to the network (here a transport that connects to nothing), and no text stops the check.
func FuzzFrameURL(f *testing.F) {
	for _, s := range []string{"https://lab.example.com/", "http://127.0.0.1:8080/", "file:///etc/passwd", "ftp://example.com/",
		"javascript:alert(1)", "//example.com/", "http://[::1]/", "http://[fe80::1%25eth0]/", "https://user:pw@example.com/a?b#c",
		"http://example.com:99999/", "ht tp://x", "", "https://", "http://:", "http://:80/", "https://@/"} {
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
			return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader("")), Request: r}, nil
		})
		a := c.check(context.Background(), raw, "https://lab.example.com")
		u, err := url.Parse(raw)
		web := err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Hostname() != ""
		if !web && (a.OK || asked != 0) {
			t.Fatalf("%q is not a web address: ok=%v, %d requests", raw, a.OK, asked)
		}
		if a.OK != (a.Reason == "") {
			t.Fatalf("%q: ok=%v with the reason %q", raw, a.OK, a.Reason)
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
}
