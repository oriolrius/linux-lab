// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

// AWS Innovation Sandbox (ISB) for the instructor: the leases of every user
// (the ISB API, role Manager), the review of lease requests, and the AWS
// accounts the instructor's Identity Center user can enter (the access portal
// API), with temporary credentials for each role there.
//
// With no browser: ISB_TOKEN_FILE gives both bearer tokens from a file
// (readTokenFile), and ISB_SSO_URL and the AWS_* endpoints (awsscan.go) send
// the calls to other hosts, such as a local simulation of the ISB and of AWS.
// All are empty by default: the browser sign-in and the AWS hosts.
//
// Facts of an ISB deployment (checked 2026-12-09):
//   - A lease request (POST /api/leases {leaseTemplateUuid, comments}) is always
//     for the caller; there is no lease for another user. Students request
//     their lease in the ISB portal; the backoffice reviews it
//     (POST /api/leases/{leaseId}/review {action: Approve|Deny}).
//   - The ISB names its permission sets <namespace>_IsbManagersPS,
//     <namespace>_IsbUsersPS and <namespace>_IsbAdminsPS. The instructor's user
//     has a role (the managers' one, or the users' one on the instructor's own
//     leases) on a few accounts only. The backoffice shows the leases of those
//     accounts, and the pending requests; other accounts give 403 and stay hidden.

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"sort"
	"strings"
	"sync"
	"time"
)

type ISBLease struct {
	UUID              string    `json:"uuid"`
	LeaseID           string    `json:"leaseId"`
	UserEmail         string    `json:"userEmail"`
	Status            string    `json:"status"`
	TemplateUUID      string    `json:"originalLeaseTemplateUuid"`
	TemplateName      string    `json:"originalLeaseTemplateName"`
	AccountID         string    `json:"awsAccountId"`
	DurationHours     float64   `json:"leaseDurationInHours"`
	MaxSpend          float64   `json:"maxSpend"`
	Comments          string    `json:"comments"`
	ApprovedBy        string    `json:"approvedBy"`
	StartDate         string    `json:"startDate"`
	ExpirationDate    string    `json:"expirationDate"`
	EndDate           string    `json:"endDate"`
	LastCheckedDate   string    `json:"lastCheckedDate"`
	TotalCostAccrued  float64   `json:"totalCostAccrued"`
	Meta              leaseMeta `json:"meta"`
	BudgetThresholds  []any     `json:"budgetThresholds"`
	DurationThreshold []any     `json:"durationThresholds"`
}

type leaseMeta struct {
	CreatedTime  string `json:"createdTime"`
	LastEditTime string `json:"lastEditTime"`
}

type ISBTemplate struct {
	UUID             string  `json:"uuid"`
	Name             string  `json:"name"`
	Description      string  `json:"description"`
	RequiresApproval bool    `json:"requiresApproval"`
	CreatedBy        string  `json:"createdBy"`
	MaxSpend         float64 `json:"maxSpend"`
	DurationHours    float64 `json:"leaseDurationInHours"`
	Visibility       string  `json:"visibility"`
}

// SSOAccount is an AWS account the instructor can enter, with the roles there.
type SSOAccount struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Email    string   `json:"email"`
	Instance string   `json:"-"`
	Roles    []string `json:"roles"`
}

// RoleCreds are temporary credentials of one role in one account.
type RoleCreds struct {
	AccessKeyID     string    `json:"accessKeyId"`
	SecretAccessKey string    `json:"secretAccessKey"`
	SessionToken    string    `json:"sessionToken"`
	Expiration      time.Time `json:"expiration"`
}

// ISB keeps the tokens, the polled leases and accounts, and the credentials.
type ISB struct {
	login     *ISBLogin
	tokenFile string // ISB_TOKEN_FILE: the tokens come from this file, not from a browser sign-in
	api       string // ISB API base, <portal>/api
	ssoAPI    string // https://portal.sso.<region>.amazonaws.com, or ISB_SSO_URL
	http      *http.Client
	managerPS string // ISB_MANAGER_ROLE: the preferred role, with or without its <namespace>_ prefix

	tokMu    sync.Mutex
	tok      *Tokens
	loginErr string
	loginAt  time.Time
	nextTry  time.Time // after a refused sign-in: no new attempt before this
	user     isbUser

	mu         sync.Mutex
	leases     []ISBLease
	leasesAt   time.Time
	leasesErr  string
	templates  []ISBTemplate
	config     map[string]any
	accounts   map[string]SSOAccount
	accountsAt time.Time
	accountsEr string

	credMu sync.Mutex
	creds  map[string]RoleCreds // account|role
}

type isbUser struct {
	DisplayName string   `json:"displayName"`
	UserName    string   `json:"userName"`
	Email       string   `json:"email"`
	Roles       []string `json:"roles"`
}

var errNoAccess = errors.New("no access to this account")

// leaseKey decodes a leaseId (base64 JSON {userEmail, uuid}); empty when it is not one.
func leaseKey(id string) (email, uuid string) {
	b, err := base64.URLEncoding.DecodeString(id)
	if err != nil {
		if b, err = base64.StdEncoding.DecodeString(id); err != nil {
			return "", ""
		}
	}
	var k struct {
		UserEmail string `json:"userEmail"`
		UUID      string `json:"uuid"`
	}
	if json.Unmarshal(b, &k) != nil {
		return "", ""
	}
	return k.UserEmail, k.UUID
}

// tokens gives valid tokens, signing in again when the ISB token has less than 5 min.
func (x *ISB) tokens(ctx context.Context, force bool) (*Tokens, error) {
	x.tokMu.Lock()
	defer x.tokMu.Unlock()
	if !force && x.tok != nil && time.Until(x.tok.ISBExp) > 5*time.Minute {
		return x.tok, nil
	}
	if time.Now().Before(x.nextTry) {
		return nil, fmt.Errorf("sign-in paused until %s: %s", x.nextTry.Format("15:04"), x.loginErr)
	}
	c, cancel := context.WithTimeout(context.WithoutCancel(ctx), 4*time.Minute)
	defer cancel()
	var t *Tokens
	var err error
	if x.tokenFile != "" {
		t, err = readTokenFile(x.tokenFile, time.Now())
	} else {
		t, err = x.login.Login(c)
	}
	if err != nil {
		x.loginErr = err.Error()
		wait := 2 * time.Minute
		if errors.Is(err, errLoginRefused) {
			wait = 30 * time.Minute
		}
		x.nextTry = time.Now().Add(wait)
		log.Printf("isb: sign-in failed: %v", err)
		return nil, err
	}
	x.tok, x.loginErr, x.loginAt, x.nextTry = t, "", time.Now(), time.Time{}
	if parts := strings.Split(t.ISB, "."); len(parts) > 1 {
		if b, err := base64.RawURLEncoding.DecodeString(strings.TrimRight(parts[1], "=")); err == nil {
			var c struct {
				User isbUser `json:"user"`
			}
			if json.Unmarshal(b, &c) == nil {
				x.user = c.User
			}
		}
	}
	log.Printf("isb: signed in (full sign-in: %v), ISB token until %s", t.Fresh, t.ISBExp.Format(time.RFC3339))
	return t, nil
}

// tokenFileLife is the life given to an ISB token from a file that has no exp claim:
// the file is read again after it.
const tokenFileLife = 15 * time.Minute

// readTokenFile reads the token mode's file: JSON {"isb": <ISB API token>, "sso":
// <access portal token>}. It is read again when the ISB token has less than 5 min
// and after a 401, so a process outside the backoffice can renew the file.
func readTokenFile(path string, now time.Time) (*Tokens, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("token file: %w", err)
	}
	var f struct {
		ISB string `json:"isb"`
		SSO string `json:"sso"`
	}
	if err := json.Unmarshal(b, &f); err != nil {
		return nil, fmt.Errorf("token file %s: %w", path, err)
	}
	f.ISB, f.SSO = strings.TrimSpace(f.ISB), strings.TrimSpace(f.SSO)
	if f.ISB == "" || f.SSO == "" {
		return nil, fmt.Errorf(`token file %s: needs both "isb" and "sso"`, path)
	}
	t := &Tokens{ISB: f.ISB, ISBExp: jwtExp(f.ISB), SSO: f.SSO, At: now}
	if t.ISBExp.IsZero() {
		t.ISBExp = now.Add(tokenFileLife)
	}
	if !t.ISBExp.After(now) {
		return nil, fmt.Errorf("token file %s: the ISB token expired at %s", path, t.ISBExp.Format(time.RFC3339))
	}
	return t, nil
}

// ssoAPIURL gives the access portal API: ISB_SSO_URL, else the AWS host of the region.
func ssoAPIURL(override, region string) string {
	if u := strings.TrimRight(strings.TrimSpace(override), "/"); u != "" {
		return u
	}
	return "https://portal.sso." + region + ".amazonaws.com"
}

// call sends one request; on 401 or 403 from the ISB API it signs in again once.
func (x *ISB) isbCall(ctx context.Context, method, path string, body any, out any) error {
	for attempt := 0; attempt < 2; attempt++ {
		t, err := x.tokens(ctx, attempt > 0)
		if err != nil {
			return err
		}
		var rd io.Reader
		if body != nil {
			b, _ := json.Marshal(body)
			rd = bytes.NewReader(b)
		}
		req, _ := http.NewRequestWithContext(ctx, method, x.api+path, rd)
		req.Header.Set("Authorization", "Bearer "+t.ISB)
		req.Header.Set("Accept", "application/json")
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		resp, err := x.http.Do(req)
		if err != nil {
			return err
		}
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 32<<20))
		resp.Body.Close()
		if resp.StatusCode == http.StatusUnauthorized && attempt == 0 {
			continue
		}
		if resp.StatusCode/100 != 2 {
			return fmt.Errorf("ISB %s %s: HTTP %d: %s", method, path, resp.StatusCode, strings.TrimSpace(string(b[:min(len(b), 300)])))
		}
		if out != nil && len(b) > 0 {
			var env struct {
				Data json.RawMessage `json:"data"`
			}
			if err := json.Unmarshal(b, &env); err != nil {
				return err
			}
			return json.Unmarshal(env.Data, out)
		}
		return nil
	}
	return errors.New("ISB: unauthorized")
}

// isbList reads every page of a list endpoint.
func isbList[T any](ctx context.Context, x *ISB, path string) ([]T, error) {
	var all []T
	next := ""
	for i := 0; i < 50; i++ {
		p := path + "?pageSize=200"
		if next != "" {
			p += "&pageIdentifier=" + url.QueryEscape(next)
		}
		var page struct {
			Result []T     `json:"result"`
			Next   *string `json:"nextPageIdentifier"`
		}
		if err := x.isbCall(ctx, "GET", p, nil, &page); err != nil {
			return nil, err
		}
		all = append(all, page.Result...)
		if page.Next == nil || *page.Next == "" || len(page.Result) == 0 {
			break
		}
		next = *page.Next
	}
	return all, nil
}

func (x *ISB) ssoCall(ctx context.Context, path string, out any) (int, error) {
	for attempt := 0; attempt < 2; attempt++ {
		t, err := x.tokens(ctx, attempt > 0)
		if err != nil {
			return 0, err
		}
		req, _ := http.NewRequestWithContext(ctx, "GET", x.ssoAPI+path, nil)
		req.Header.Set("Authorization", "Bearer "+t.SSO)
		resp, err := x.http.Do(req)
		if err != nil {
			return 0, err
		}
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
		resp.Body.Close()
		if resp.StatusCode == http.StatusUnauthorized && attempt == 0 {
			continue
		}
		if resp.StatusCode/100 != 2 {
			return resp.StatusCode, fmt.Errorf("access portal %s: HTTP %d: %s", path, resp.StatusCode, strings.TrimSpace(string(b[:min(len(b), 200)])))
		}
		return resp.StatusCode, json.Unmarshal(b, out)
	}
	return 401, errors.New("access portal: unauthorized")
}

// refreshLeases polls the leases (all users), and the templates and configuration.
func (x *ISB) refreshLeases(ctx context.Context) error {
	leases, err := isbList[ISBLease](ctx, x, "/leases")
	if err != nil {
		x.mu.Lock()
		x.leasesErr = err.Error()
		x.mu.Unlock()
		return err
	}
	tpl, terr := isbList[ISBTemplate](ctx, x, "/leaseTemplates")
	var cfg map[string]any
	cerr := x.isbCall(ctx, "GET", "/configurations", nil, &cfg)
	x.mu.Lock()
	defer x.mu.Unlock()
	x.leases, x.leasesAt, x.leasesErr = leases, time.Now(), ""
	if terr == nil {
		x.templates = tpl
	}
	if cerr == nil {
		x.config = cfg
	}
	return nil
}

// refreshAccounts lists the accounts and roles the instructor's user can enter.
func (x *ISB) refreshAccounts(ctx context.Context) error {
	var inst struct {
		Result []struct {
			ID   string `json:"id"`
			Name string `json:"name"`
			App  string `json:"applicationName"`
			Meta struct {
				AccountID    string `json:"AccountId"`
				AccountEmail string `json:"AccountEmail"`
				AccountName  string `json:"AccountName"`
			} `json:"searchMetadata"`
		} `json:"result"`
	}
	_, err := x.ssoCall(ctx, "/instance/appinstances", &inst)
	if err != nil {
		x.mu.Lock()
		x.accountsEr = err.Error()
		x.mu.Unlock()
		return err
	}
	acc := map[string]SSOAccount{}
	for _, i := range inst.Result {
		if i.Meta.AccountID == "" {
			continue
		}
		var prof struct {
			Result []struct {
				Name string `json:"name"`
			} `json:"result"`
		}
		a := SSOAccount{ID: i.Meta.AccountID, Name: i.Meta.AccountName, Email: i.Meta.AccountEmail, Instance: i.ID}
		if _, err := x.ssoCall(ctx, "/instance/appinstance/"+url.PathEscape(i.ID)+"/profiles", &prof); err == nil {
			for _, p := range prof.Result {
				a.Roles = append(a.Roles, p.Name)
			}
		}
		sort.Slice(a.Roles, func(p, q int) bool { return x.rolePref(a.Roles[p]) < x.rolePref(a.Roles[q]) })
		acc[a.ID] = a
	}
	x.mu.Lock()
	x.accounts, x.accountsAt, x.accountsEr = acc, time.Now(), ""
	x.mu.Unlock()
	return nil
}

// rolePref orders roles: manager first, then admin, then user, then the rest.
// The manager role is ISB_MANAGER_ROLE, also behind an ISB namespace (<namespace>_<role>).
func (x *ISB) rolePref(r string) int {
	switch {
	case r == x.managerPS || strings.HasSuffix(r, "_"+x.managerPS):
		return 0
	case strings.Contains(r, "Admins"):
		return 1
	case strings.Contains(r, "Users"):
		return 2
	}
	return 3
}

// Account gives the instructor's access to one account (nil without access).
func (x *ISB) Account(id string) *SSOAccount {
	x.mu.Lock()
	defer x.mu.Unlock()
	if a, ok := x.accounts[id]; ok && len(a.Roles) > 0 {
		return &a
	}
	return nil
}

// Creds gives temporary credentials of a role in an account (cached until 10 min before expiry).
func (x *ISB) Creds(ctx context.Context, account, role string) (RoleCreds, error) {
	a := x.Account(account)
	if a == nil {
		return RoleCreds{}, errNoAccess
	}
	if role == "" {
		role = a.Roles[0]
	}
	if !contains(a.Roles, role) {
		return RoleCreds{}, fmt.Errorf("role %s not available in %s", role, account)
	}
	k := account + "|" + role
	x.credMu.Lock()
	c, ok := x.creds[k]
	x.credMu.Unlock()
	if ok && time.Until(c.Expiration) > 10*time.Minute {
		return c, nil
	}
	var out struct {
		RC struct {
			AccessKeyID     string `json:"accessKeyId"`
			SecretAccessKey string `json:"secretAccessKey"`
			SessionToken    string `json:"sessionToken"`
			Expiration      int64  `json:"expiration"`
		} `json:"roleCredentials"`
	}
	code, err := x.ssoCall(ctx, "/federation/credentials?account_id="+url.QueryEscape(account)+"&role_name="+url.QueryEscape(role), &out)
	if err != nil {
		if code == http.StatusForbidden {
			return RoleCreds{}, errNoAccess
		}
		return RoleCreds{}, err
	}
	c = RoleCreds{AccessKeyID: out.RC.AccessKeyID, SecretAccessKey: out.RC.SecretAccessKey, SessionToken: out.RC.SessionToken,
		Expiration: time.UnixMilli(out.RC.Expiration)}
	if c.AccessKeyID == "" {
		return RoleCreds{}, errors.New("access portal: no credentials in the answer")
	}
	x.credMu.Lock()
	x.creds[k] = c
	x.credMu.Unlock()
	return c, nil
}

// Review approves or denies a pending lease request.
func (x *ISB) Review(ctx context.Context, leaseID string, approve bool) error {
	action := "Deny"
	if approve {
		action = "Approve"
	}
	if err := x.isbCall(ctx, "POST", "/leases/"+url.PathEscape(leaseID)+"/review", map[string]string{"action": action}, nil); err != nil {
		return err
	}
	return x.refreshLeases(ctx)
}

// Lease finds a lease by leaseId.
func (x *ISB) Lease(leaseID string) *ISBLease {
	x.mu.Lock()
	defer x.mu.Unlock()
	for i := range x.leases {
		if x.leases[i].LeaseID == leaseID {
			l := x.leases[i]
			return &l
		}
	}
	return nil
}

// LeasesOf gives the leases of a user (newest first) or of an account.
func (x *ISB) leasesWhere(f func(*ISBLease) bool) []ISBLease {
	x.mu.Lock()
	defer x.mu.Unlock()
	var out []ISBLease
	for i := range x.leases {
		if f(&x.leases[i]) {
			out = append(out, x.leases[i])
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Meta.CreatedTime > out[j].Meta.CreatedTime })
	return out
}

func (x *ISB) Regions() []string {
	x.mu.Lock()
	defer x.mu.Unlock()
	var out []string
	if r, ok := x.config["isbManagedRegions"].([]any); ok {
		for _, v := range r {
			if s, ok := v.(string); ok && s != "" {
				out = append(out, s)
			}
		}
	}
	if len(out) == 0 {
		out = []string{"eu-west-1"}
	}
	return out
}

// Run polls the leases every 2 min and the accounts every 10 min.
func (x *ISB) Run(ctx context.Context, onLeases func()) {
	lt := time.NewTicker(2 * time.Minute)
	defer lt.Stop()
	var lastAcc time.Time
	for {
		c, cancel := context.WithTimeout(ctx, 5*time.Minute)
		if err := x.refreshLeases(c); err != nil {
			log.Printf("isb: leases: %v", err)
		}
		if time.Since(lastAcc) > 10*time.Minute {
			if err := x.refreshAccounts(c); err != nil {
				log.Printf("isb: accounts: %v", err)
			} else {
				lastAcc = time.Now()
			}
		}
		cancel()
		if onLeases != nil {
			onLeases()
		}
		select {
		case <-ctx.Done():
			return
		case <-lt.C:
		}
	}
}

// RefreshAccountsNow re-reads the accounts (after a new lease, roles may appear).
func (x *ISB) RefreshAccountsNow(ctx context.Context) error { return x.refreshAccounts(ctx) }

// setupISB reads the ISB settings and starts the pollers.
func (s *server) setupISB(ctx context.Context, username string) {
	read := func(k string) string {
		b, err := os.ReadFile(need(k, "ISB_USERNAME"))
		if err != nil {
			log.Fatalf("%s: %v", k, err)
		}
		return strings.TrimSpace(string(b))
	}
	// The token mode (ISB_TOKEN_FILE) needs no password, TOTP seed or browser.
	tokenFile := env("ISB_TOKEN_FILE", "")
	var password, seed string
	if tokenFile == "" {
		seed = read("ISB_TOTP_FILE")
		if _, err := totp(seed, time.Now()); err != nil {
			log.Fatalf("ISB_TOTP_FILE: %v", err)
		}
		password = read("ISB_PASSWORD_FILE")
	} else if _, err := os.Stat(tokenFile); err != nil {
		log.Fatalf("ISB_TOKEN_FILE: %v", err)
	}
	scanEvery, err1 := time.ParseDuration(env("SCAN_EVERY", "15m"))
	costEvery, err2 := time.ParseDuration(env("COST_EVERY", "6h"))
	if err := errors.Join(err1, err2); err != nil {
		log.Fatalf("SCAN_EVERY/COST_EVERY: %v", err)
	}
	ep, err := awsEndpointsFromEnv(env)
	if err != nil {
		log.Fatal(err)
	}
	portal := strings.TrimRight(need("ISB_PORTAL", "ISB_USERNAME"), "/")
	// The browser sign-in opens the access portal; the token mode does not.
	accessURL := env("ISB_ACCESS_PORTAL", "")
	if tokenFile == "" {
		accessURL = need("ISB_ACCESS_PORTAL", "ISB_USERNAME")
	}
	hc := &http.Client{Timeout: 60 * time.Second}
	s.isb = &ISB{
		login: &ISBLogin{portal: portal, accessURL: strings.TrimRight(accessURL, "/"),
			username: username, password: password, seed: seed,
			profileDir: env("ISB_PROFILE_DIR", "/data/isb-chrome"), chrome: findChrome(env("CHROME_PATH", "")),
			cdpURL: env("ISB_CDP_URL", "")},
		tokenFile: tokenFile,
		api:       portal + "/api", ssoAPI: ssoAPIURL(env("ISB_SSO_URL", ""), env("ISB_SSO_REGION", "eu-west-1")),
		http: hc, managerPS: env("ISB_MANAGER_ROLE", "IsbManagersPS"), accounts: map[string]SSOAccount{}, creds: map[string]RoleCreds{},
	}
	if err := s.store.migrateAWS(); err != nil {
		log.Fatalf("aws tables: %v", err)
	}
	s.scan = &Scanner{isb: s.isb, store: s.store, scanEvery: scanEvery, costEvery: costEvery, regions: list(env("SCAN_REGIONS", "eu-north-1,us-east-1")),
		scans: map[string]*AccountScan{}, busy: map[string]bool{}, httpClient: hc, ep: ep,
		issuer: env("AWS_SIGNIN_ISSUER", "")}
	go s.isb.Run(ctx, s.noteLeaseCosts)
	go s.scan.Run(ctx)
	if tokenFile != "" {
		log.Printf("isb: on for %s (portal %s, access portal API %s, tokens from %s, no browser)", username, portal, s.isb.ssoAPI, tokenFile)
	} else {
		browser := s.isb.login.cdpURL
		if browser == "" {
			if s.isb.login.chrome == "" {
				log.Fatal("ISB: no browser: set ISB_CDP_URL (a Lightpanda or Chrome CDP endpoint) or CHROME_PATH, or ISB_TOKEN_FILE")
			}
			browser = s.isb.login.chrome
		}
		log.Printf("isb: on for %s (portal %s, browser %s)", username, portal, browser)
	}
	if ep != (awsEndpoints{}) {
		log.Printf("aws: endpoints: services %q, sign-in %q, console %q", ep.Services, ep.Signin, ep.Console)
	}
}
