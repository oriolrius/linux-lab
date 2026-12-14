// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

// Login to the Innovation Sandbox (ISB) and the AWS access portal with the
// instructor's IAM Identity Center user, in a headless browser over CDP
// (chromedp): the sign-in pages (signin.aws) have no API. The browser is
// Lightpanda in a sidecar (ISB_CDP_URL), or a local Chromium (CHROME_PATH).
// One browser stays connected, so a refresh inside the Identity Center
// session needs no password. Two tokens come out:
//   - the ISB API token: the portal keeps it in sessionStorage "isb-jwt" (1 h);
//   - the access portal token: the Bearer of the portal's calls to
//     portal.sso.<region>.amazonaws.com (life of the Identity Center session).

import (
	"context"
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base32"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"

	"github.com/chromedp/cdproto/network"
	"github.com/chromedp/chromedp"
	"github.com/chromedp/chromedp/remote"
)

// totp gives the RFC 6238 code (SHA-1, 6 digits, 30 s) of a base32 seed at t.
func totp(seed string, t time.Time) (string, error) {
	s := strings.ToUpper(strings.NewReplacer(" ", "", "-", "").Replace(strings.TrimSpace(seed)))
	key, err := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(strings.TrimRight(s, "="))
	if err != nil {
		return "", fmt.Errorf("TOTP seed: %w", err)
	}
	var msg [8]byte
	binary.BigEndian.PutUint64(msg[:], uint64(t.Unix()/30))
	m := hmac.New(sha1.New, key)
	m.Write(msg[:])
	h := m.Sum(nil)
	o := h[len(h)-1] & 0x0f
	v := binary.BigEndian.Uint32(h[o:o+4]) & 0x7fffffff
	return fmt.Sprintf("%06d", v%1_000_000), nil
}

// jwtExp reads the exp claim of a JWT (no signature check: we only plan refreshes).
func jwtExp(tok string) time.Time {
	parts := strings.Split(tok, ".")
	if len(parts) < 2 {
		return time.Time{}
	}
	b, err := base64.RawURLEncoding.DecodeString(strings.TrimRight(parts[1], "="))
	if err != nil {
		return time.Time{}
	}
	var c struct {
		Exp int64 `json:"exp"`
	}
	if json.Unmarshal(b, &c) != nil || c.Exp == 0 {
		return time.Time{}
	}
	return time.Unix(c.Exp, 0)
}

// ISBLogin holds the instructor's login and drives the browser.
type ISBLogin struct {
	portal     string // ISB web app (ISB_PORTAL), https://<id>.cloudfront.net
	accessURL  string // AWS access portal (ISB_ACCESS_PORTAL), https://d-xxxx.awsapps.com/start
	username   string
	password   string
	seed       string
	profileDir string
	chrome     string
	cdpURL     string        // a running browser (ws://host:port) instead of starting Chromium
	minLife    time.Duration // a token from the page with less life is refreshed (default 10 min)

	mu       sync.Mutex
	lastCode string // a TOTP code is never sent twice
	browser  context.Context
	stop     context.CancelFunc
}

// Tokens are the two bearer tokens a login gives.
type Tokens struct {
	ISB    string
	ISBExp time.Time
	SSO    string
	At     time.Time
	Fresh  bool // a full sign-in (password and TOTP) happened
}

// errLoginRefused marks a sign-in the pages refused (wrong password or code):
// the caller must not retry at once, or Identity Center may lock the user.
var errLoginRefused = errors.New("sign-in refused")

func findChrome(path string) string {
	if path != "" {
		return path
	}
	for _, n := range []string{"chromium", "chromium-browser", "google-chrome", "chrome"} {
		if p, err := exec.LookPath(n); err == nil {
			return p
		}
	}
	return ""
}

// browserCtx gives the browser, started once and kept: the Identity Center
// session lives in its memory (session cookies), so a refresh inside the
// session needs no password. A browser that died starts again.
func (l *ISBLogin) browserCtx() (context.Context, error) {
	if l.browser != nil && l.browser.Err() == nil {
		return l.browser, nil
	}
	if l.stop != nil {
		l.stop()
	}
	if err := os.MkdirAll(l.profileDir, 0o700); err != nil {
		return nil, err
	}
	opts := append(chromedp.DefaultExecAllocatorOptions[:],
		chromedp.UserDataDir(l.profileDir),
		chromedp.Flag("no-sandbox", true),
		chromedp.Flag("disable-dev-shm-usage", true),
		chromedp.Flag("disable-gpu", true),
		chromedp.WindowSize(1280, 900),
	)
	if l.chrome != "" {
		opts = append(opts, chromedp.ExecPath(l.chrome))
	}
	var actx context.Context
	var cancelA context.CancelFunc
	if l.cdpURL != "" {
		actx, cancelA = remote.NewAllocator(context.Background(), l.cdpURL)
	} else {
		actx, cancelA = chromedp.NewExecAllocator(context.Background(), opts...)
	}
	bctx, cancelB := chromedp.NewContext(actx)
	if err := chromedp.Do(bctx); err != nil { // starts the browser
		cancelB()
		cancelA()
		return nil, fmt.Errorf("start browser: %w", err)
	}
	l.browser, l.stop = bctx, func() { cancelB(); cancelA() }
	return bctx, nil
}

// Close stops the browser.
func (l *ISBLogin) Close() {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.stop != nil {
		l.stop()
		l.browser, l.stop = nil, nil
	}
}

// Login opens the ISB portal in a new tab, signs in when the session is gone, and returns both tokens.
func (l *ISBLogin) Login(ctx context.Context) (*Tokens, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	bctx, err := l.browserCtx()
	if err != nil {
		return nil, err
	}
	tab, closeTab := chromedp.NewContext(bctx)
	defer closeTab()
	tctx, cancelT := context.WithTimeout(tab, 3*time.Minute)
	defer cancelT()
	stopWatch := context.AfterFunc(ctx, cancelT)
	defer stopWatch()

	var ssoMu sync.Mutex
	sso := ""
	if err := chromedp.Listen(tctx, func(ev any) {
		if e, ok := ev.(*network.EventRequestWillBeSent); ok && strings.Contains(e.Request.URL, "portal.sso.") {
			for k, v := range e.Request.Headers {
				if s, _ := v.(string); strings.EqualFold(k, "authorization") && strings.HasPrefix(s, "Bearer ") && len(s) > 100 {
					ssoMu.Lock()
					sso = strings.TrimPrefix(s, "Bearer ")
					ssoMu.Unlock()
				}
			}
		}
	}); err != nil {
		return nil, fmt.Errorf("start browser: %w", err)
	}

	t := &Tokens{}
	if err := chromedp.Do(tctx, chromedp.Navigate(l.portal)); err != nil {
		return nil, fmt.Errorf("open portal: %w", err)
	}
	steps := map[string]int{}
	stale := 0
	for {
		if err := tctx.Err(); err != nil {
			return nil, fmt.Errorf("sign-in timed out (steps %v)", steps)
		}
		// What the page asks for: the visible inputs of the signin.aws form (ids are awsui-input-N).
		st, err := chromedp.Run(tctx, chromedp.Evaluate[pageState](`(() => {
			const vis = [...document.querySelectorAll('input')].filter(e => e.offsetParent && e.type !== 'checkbox' && e.type !== 'hidden');
			vis.forEach((e, i) => e.setAttribute('data-kw', String(i)));
			let jwt = ''; try { jwt = sessionStorage.getItem('isb-jwt') || '' } catch (e) {}
			const alert = document.querySelector('[role=alert], [data-testid*=error], .awsui-alert');
			const r = { host: location.host, jwt, step: '', error: alert ? alert.innerText.trim().slice(0, 200) : '' };
			if (!location.host.includes('signin.aws') || !vis.length) return r;
			const pw = vis.find(e => e.type === 'password');
			const code = vis.find(e => /code/i.test(e.placeholder) || /verification|MFA/i.test(document.body.innerText.slice(0, 600)));
			r.step = pw ? 'password' : code ? 'code' : 'username';
			[...document.querySelectorAll('input')].forEach(e => e.removeAttribute('data-kw-t'));
			(pw || code || vis[0]).setAttribute('data-kw-t', '1');
			return r;
		})()`))
		if err != nil {
			time.Sleep(500 * time.Millisecond) // navigation in progress
			continue
		}
		if st.JWT != "" && !strings.Contains(st.Host, "signin.aws") {
			// A browser that keeps sessionStorage between tabs (Lightpanda) gives back the
			// old token: drop it, and the portal gets a new one in the open session.
			minLife := l.minLife
			if minLife == 0 {
				minLife = 10 * time.Minute
			}
			if exp := jwtExp(st.JWT); time.Until(exp) < minLife && stale < 2 {
				stale++
				_, _ = chromedp.Run(tctx, chromedp.Evaluate[*int](`sessionStorage.removeItem("isb-jwt"); location.reload(); null`))
				time.Sleep(2 * time.Second)
				continue
			}
			t.ISB, t.ISBExp = st.JWT, jwtExp(st.JWT)
			break
		}
		if st.Step == "" {
			time.Sleep(700 * time.Millisecond)
			continue
		}
		if steps[st.Step]++; steps[st.Step] > 2 {
			if st.Error == "" {
				st.Error = "the " + st.Step + " step repeats"
			}
			return nil, fmt.Errorf("%w: %s", errLoginRefused, st.Error)
		}
		var value string
		switch st.Step {
		case "username":
			value = l.username
		case "password":
			value = l.password
		case "code":
			code, err := l.nextCode()
			if err != nil {
				return nil, err
			}
			value = code
		}
		t.Fresh = true
		field := chromedp.CSS(`[data-kw-t="1"]`)
		if err := chromedp.Do(tctx, chromedp.SetValue(field, ""), chromedp.SendKeys(field, value+"\r")); err != nil {
			return nil, fmt.Errorf("%s step: %w", st.Step, err)
		}
		time.Sleep(2500 * time.Millisecond)
	}

	// The access portal: its own calls carry the bearer token.
	if err := chromedp.Do(tctx, chromedp.Navigate(l.accessURL+"/#/?tab=accounts")); err != nil {
		return nil, fmt.Errorf("open access portal: %w", err)
	}
	for i := 0; i < 60; i++ {
		ssoMu.Lock()
		t.SSO = sso
		ssoMu.Unlock()
		if t.SSO != "" {
			break
		}
		time.Sleep(500 * time.Millisecond)
	}
	if t.SSO == "" {
		return nil, errors.New("access portal: no token seen")
	}
	t.At = time.Now()
	return t, nil
}

type pageState struct {
	Host  string `json:"host"`
	JWT   string `json:"jwt"`
	Step  string `json:"step"`
	Error string `json:"error"`
}

// nextCode gives a TOTP code that was not used before and has at least 5 s of life.
func (l *ISBLogin) nextCode() (string, error) {
	for i := 0; i < 40; i++ {
		now := time.Now()
		if 30-now.Unix()%30 < 5 {
			time.Sleep(time.Second)
			continue
		}
		c, err := totp(l.seed, now)
		if err != nil {
			return "", err
		}
		if c != l.lastCode {
			l.lastCode = c
			return c, nil
		}
		time.Sleep(time.Second)
	}
	return "", errors.New("no fresh TOTP code")
}
