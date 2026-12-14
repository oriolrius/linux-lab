// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

//go:build live

package main

// Live check of the ISB sign-in (go test -tags live -run TestLiveLogin), with
// ISB_PORTAL, ISB_ACCESS_PORTAL, ISB_USERNAME, ISB_PASSWORD_FILE, ISB_TOTP_FILE
// and CHROME_PATH set: the first login signs in, the second (after
// ISB_LIVE_WAIT idle) reuses the browser's session and gets a new ISB token.
// ISB_CDP_URL tests a remote browser.

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"
)

func TestLiveLogin(t *testing.T) {
	read := func(k string) string {
		b, err := os.ReadFile(os.Getenv(k))
		if err != nil {
			t.Skipf("%s: %v", k, err)
		}
		return strings.TrimSpace(string(b))
	}
	site := func(k string) string {
		v := strings.TrimRight(strings.TrimSpace(os.Getenv(k)), "/")
		if v == "" {
			t.Skipf("%s is not set", k)
		}
		return v
	}
	l := &ISBLogin{portal: site("ISB_PORTAL"), accessURL: site("ISB_ACCESS_PORTAL"),
		username: os.Getenv("ISB_USERNAME"), password: read("ISB_PASSWORD_FILE"), seed: read("ISB_TOTP_FILE"),
		profileDir: t.TempDir(), chrome: findChrome(os.Getenv("CHROME_PATH")), cdpURL: os.Getenv("ISB_CDP_URL")}
	defer l.Close()
	wait, _ := time.ParseDuration(os.Getenv("ISB_LIVE_WAIT")) // idle time before the second login
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute+wait)
	defer cancel()
	var first time.Time
	for i := 0; i < 2; i++ {
		if i == 1 {
			time.Sleep(wait)
			l.minLife = 2 * time.Hour // treat the page's token as old: the portal must give a new one
		}
		start := time.Now()
		tok, err := l.Login(ctx)
		if err != nil {
			t.Fatalf("login %d: %v", i, err)
		}
		t.Logf("login %d: full sign-in %v, ISB token until %s, SSO token %d bytes, %s", i, tok.Fresh, tok.ISBExp.Format(time.RFC3339), len(tok.SSO), time.Since(start).Round(time.Second))
		if i == 1 && tok.Fresh {
			t.Error("the second login signed in again")
		}
		if i == 1 && !tok.ISBExp.After(first) {
			t.Errorf("the second login kept the old ISB token (until %s)", tok.ISBExp)
		}
		first = tok.ISBExp
	}
}
