// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

import (
	"context"
	"net/http"
	"net/http/httptest"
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
	a := newFrameChecker().check(context.Background(), srv.URL, "https://x")
	if a.OK {
		t.Fatalf("a loopback server was checked: %+v", a)
	}
	if a := newFrameChecker().check(context.Background(), "file:///etc/passwd", ""); a.OK {
		t.Fatalf("file URL: %+v", a)
	}
}

func TestFrameRate(t *testing.T) {
	f := newFrameChecker()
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
