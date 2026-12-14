// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

// The settings for a local simulation of the ISB and of AWS (ISB_TOKEN_FILE,
// ISB_SSO_URL, AWS_ENDPOINT_URL, AWS_SIGNIN_URL, AWS_CONSOLE_URL): with them,
// every call goes to the given hosts and the sign-in needs no browser. Each
// test's HTTP client refuses any other host, so a call to a real AWS host fails
// the test.

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"
)

// onlyHost is a transport that sends requests to one host and refuses every other.
type onlyHost struct {
	host    string
	mu      sync.Mutex
	refused []string
}

func (o *onlyHost) RoundTrip(r *http.Request) (*http.Response, error) {
	if r.URL.Host != o.host {
		o.mu.Lock()
		o.refused = append(o.refused, r.URL.Host)
		o.mu.Unlock()
		return nil, fmt.Errorf("test: request to %s refused", r.URL.Host)
	}
	return http.DefaultTransport.RoundTrip(r)
}

func guardedClient(t *testing.T, srv *httptest.Server) (*http.Client, *onlyHost) {
	u, _ := url.Parse(srv.URL)
	g := &onlyHost{host: u.Host}
	t.Cleanup(func() {
		if len(g.refused) > 0 {
			t.Errorf("requests to other hosts: %v", g.refused)
		}
	})
	return &http.Client{Timeout: 20 * time.Second, Transport: g}, g
}

// fakeJWT makes an unsigned JWT with the given claims (the backoffice reads, never checks, them).
func fakeJWT(claims string) string {
	enc := base64.RawURLEncoding.EncodeToString
	return enc([]byte(`{"alg":"none"}`)) + "." + enc([]byte(claims)) + ".sig"
}

func writeTokenFile(t *testing.T, body string) string {
	p := filepath.Join(t.TempDir(), "tokens.json")
	if err := os.WriteFile(p, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestReadTokenFile(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	isb := fakeJWT(`{"exp":1800003600,"user":{"email":"daniel.reyes@campus.example"}}`)
	tk, err := readTokenFile(writeTokenFile(t, `{"isb":" `+isb+` ","sso":"sso-token"}`), now)
	if err != nil || tk.ISB != isb || tk.SSO != "sso-token" || !tk.ISBExp.Equal(time.Unix(1800003600, 0)) || tk.Fresh {
		t.Fatalf("readTokenFile = %+v, %v", tk, err)
	}
	// No exp claim: the file is read again after tokenFileLife.
	tk, err = readTokenFile(writeTokenFile(t, `{"isb":"opaque","sso":"s"}`), now)
	if err != nil || !tk.ISBExp.Equal(now.Add(tokenFileLife)) {
		t.Fatalf("no exp: %+v, %v", tk, err)
	}
	for name, body := range map[string]string{
		"no sso":   `{"isb":"x"}`,
		"no isb":   `{"sso":"x"}`,
		"not json": `isb=x`,
		"expired":  `{"isb":"` + fakeJWT(`{"exp":1700000000}`) + `","sso":"s"}`,
	} {
		if _, err := readTokenFile(writeTokenFile(t, body), now); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
	if _, err := readTokenFile(filepath.Join(t.TempDir(), "missing"), now); err == nil {
		t.Error("missing file: no error")
	}
}

func TestEndpointSettings(t *testing.T) {
	if got := ssoAPIURL("", "eu-west-1"); got != "https://portal.sso.eu-west-1.amazonaws.com" {
		t.Errorf("default access portal API: %s", got)
	}
	if got := ssoAPIURL(" http://aws:4780/sso/ ", "eu-west-1"); got != "http://aws:4780/sso" {
		t.Errorf("ISB_SSO_URL: %s", got)
	}
	none := func(string, string) string { return "" }
	ep, err := awsEndpointsFromEnv(none)
	if err != nil || ep != (awsEndpoints{}) {
		t.Fatalf("empty settings: %+v, %v", ep, err)
	}
	// Empty settings: the SDK gets no endpoint, so it uses the AWS hosts as before.
	if cfg := (&Scanner{}).awsConfig(RoleCreds{}, "eu-west-1"); cfg.BaseEndpoint != nil {
		t.Errorf("empty AWS_ENDPOINT_URL: BaseEndpoint %q", *cfg.BaseEndpoint)
	}
	set := map[string]string{"AWS_ENDPOINT_URL": "http://aws:4780/", "AWS_SIGNIN_URL": "http://aws:4780/federation", "AWS_CONSOLE_URL": "http://console.{region}.local"}
	ep, err = awsEndpointsFromEnv(func(k, _ string) string { return set[k] })
	if err != nil || ep.Services != "http://aws:4780" || ep.Signin != "http://aws:4780/federation" || ep.Console != "http://console.{region}.local" {
		t.Fatalf("settings: %+v, %v", ep, err)
	}
	if cfg := (&Scanner{ep: ep}).awsConfig(RoleCreds{}, "eu-west-1"); cfg.BaseEndpoint == nil || *cfg.BaseEndpoint != "http://aws:4780" {
		t.Errorf("AWS_ENDPOINT_URL not in the SDK config")
	}
	for _, bad := range []string{"aws:4780", "ftp://aws", "http://"} {
		if _, err := awsEndpointsFromEnv(func(k, _ string) string {
			if k == "AWS_SIGNIN_URL" {
				return bad
			}
			return ""
		}); err == nil {
			t.Errorf("AWS_SIGNIN_URL=%q: no error", bad)
		}
	}
}

// TestTokenModeISB runs the ISB poll, the accounts, the credentials and a review
// against a stand-in of the ISB API and the access portal, with the tokens of a file.
func TestTokenModeISB(t *testing.T) {
	isbTok := fakeJWT(`{"exp":4102444800,"user":{"displayName":"Daniel Reyes","userName":"daniel.reyes","email":"daniel.reyes@campus.example","roles":["Manager"]}}`)
	var mu sync.Mutex
	status := "PendingApproval"
	var seen []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		seen = append(seen, r.Method+" "+r.URL.Path)
		data := func(v any) { _ = json.NewEncoder(w).Encode(map[string]any{"status": "success", "data": v}) }
		if strings.HasPrefix(r.URL.Path, "/api/") {
			if r.Header.Get("Authorization") != "Bearer "+isbTok {
				http.Error(w, "bad token", http.StatusUnauthorized)
				return
			}
		} else if r.Header.Get("Authorization") != "Bearer sso-token" {
			http.Error(w, "bad token", http.StatusUnauthorized)
			return
		}
		switch {
		case r.URL.Path == "/api/leases":
			data(map[string]any{"result": []map[string]any{{"uuid": "u1", "leaseId": "L1", "userEmail": "lena.hoffmann@campus.example", "status": status,
				"awsAccountId": "100000000003", "maxSpend": 50, "meta": map[string]string{"createdTime": "2026-12-12T09:00:00Z"}}}, "nextPageIdentifier": nil})
		case r.URL.Path == "/api/leaseTemplates":
			data(map[string]any{"result": []map[string]any{{"uuid": "t1", "name": "Cloud basics", "createdBy": "daniel.reyes@campus.example"}}})
		case r.URL.Path == "/api/configurations":
			data(map[string]any{"isbManagedRegions": []string{"eu-west-1"}})
		case r.URL.Path == "/api/leases/L1/review" && r.Method == "POST":
			var in struct{ Action string }
			_ = json.NewDecoder(r.Body).Decode(&in)
			if in.Action == "Approve" {
				status = "Active"
			}
			data(nil)
		case r.URL.Path == "/sso/instance/appinstances":
			_ = json.NewEncoder(w).Encode(map[string]any{"result": []map[string]any{{"id": "ins-1", "searchMetadata": map[string]string{"AccountId": "100000000003", "AccountName": "sandbox-03"}}}})
		case r.URL.Path == "/sso/instance/appinstance/ins-1/profiles":
			_ = json.NewEncoder(w).Encode(map[string]any{"result": []map[string]string{{"name": "IsbUsersPS"}, {"name": "IsbManagersPS"}}})
		case r.URL.Path == "/sso/federation/credentials":
			if r.URL.Query().Get("account_id") != "100000000003" {
				http.Error(w, "no", http.StatusForbidden)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"roleCredentials": map[string]any{"accessKeyId": "ASIASIMULATED0000001", "secretAccessKey": "simulated",
				"sessionToken": "simulated", "expiration": time.Now().Add(time.Hour).UnixMilli()}})
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	hc, _ := guardedClient(t, srv)
	x := &ISB{login: &ISBLogin{portal: srv.URL}, tokenFile: writeTokenFile(t, `{"isb":"`+isbTok+`","sso":"sso-token"}`),
		api: srv.URL + "/api", ssoAPI: ssoAPIURL(srv.URL+"/sso/", "eu-west-1"), http: hc, managerPS: "IsbManagersPS",
		accounts: map[string]SSOAccount{}, creds: map[string]RoleCreds{}}
	ctx := context.Background()
	if err := x.refreshLeases(ctx); err != nil {
		t.Fatalf("refreshLeases: %v", err)
	}
	if err := x.refreshAccounts(ctx); err != nil {
		t.Fatalf("refreshAccounts: %v", err)
	}
	if x.user.Email != "daniel.reyes@campus.example" || x.tok.Fresh {
		t.Errorf("user from the token file: %+v (fresh %v)", x.user, x.tok.Fresh)
	}
	if a := x.Account("100000000003"); a == nil || a.Roles[0] != "IsbManagersPS" {
		t.Fatalf("account: %+v", a)
	}
	if got := x.Regions(); len(got) != 1 || got[0] != "eu-west-1" {
		t.Errorf("regions: %v", got)
	}
	c, err := x.Creds(ctx, "100000000003", "")
	if err != nil || c.AccessKeyID != "ASIASIMULATED0000001" {
		t.Fatalf("Creds: %+v, %v", c, err)
	}
	if _, err := x.Creds(ctx, "100000000009", ""); err != errNoAccess {
		t.Errorf("Creds without a role: %v", err)
	}
	if err := x.Review(ctx, "L1", true); err != nil {
		t.Fatalf("Review: %v", err)
	}
	if l := x.Lease("L1"); l == nil || l.Status != "Active" {
		t.Fatalf("lease after the approval: %+v", l)
	}
	mu.Lock()
	defer mu.Unlock()
	if !contains(seen, "POST /api/leases/L1/review") {
		t.Errorf("no review call: %v", seen)
	}
}

// TestTokenModeNoFile: a token file that cannot be read pauses the sign-in, with no browser.
func TestTokenModeNoFile(t *testing.T) {
	x := &ISB{login: &ISBLogin{}, tokenFile: filepath.Join(t.TempDir(), "missing")}
	if _, err := x.tokens(context.Background(), false); err == nil || !strings.Contains(err.Error(), "token file") {
		t.Fatalf("tokens: %v", err)
	}
	if x.nextTry.IsZero() || x.login.browser != nil {
		t.Errorf("no pause after the failure, or a browser started")
	}
}

var sigv4Scope = regexp.MustCompile(`Credential=([^/]+)/[0-9]{8}/([^/]+)/([^/]+)/aws4_request`)

// fakeAWS answers the calls of one scan: Cost Explorer, EC2 and CloudTrail with
// data, every other service with an error (the scan keeps it as a note).
func fakeAWS(t *testing.T, calls *[]string, mu *sync.Mutex) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		m := sigv4Scope.FindStringSubmatch(r.Header.Get("Authorization"))
		if m == nil {
			http.Error(w, "not signed", http.StatusForbidden)
			return
		}
		akid, region, svc := m[1], m[2], m[3]
		body, _ := io.ReadAll(r.Body)
		target := r.Header.Get("X-Amz-Target")
		form, _ := url.ParseQuery(string(body))
		mu.Lock()
		*calls = append(*calls, svc+"@"+region+" "+target+form.Get("Action")+" "+akid)
		mu.Unlock()
		today := time.Now().UTC().Truncate(24 * time.Hour)
		day := func(n int) string { return today.AddDate(0, 0, n).Format("2006-01-02") }
		switch {
		case svc == "ce" && strings.HasSuffix(target, ".GetCostAndUsage"):
			w.Header().Set("Content-Type", "application/x-amz-json-1.1")
			if strings.Contains(string(body), `"DAILY"`) {
				fmt.Fprintf(w, `{"ResultsByTime":[
					{"TimePeriod":{"Start":%q,"End":%q},"Groups":[{"Keys":["Amazon Elastic Compute Cloud - Compute"],"Metrics":{"UnblendedCost":{"Amount":"1.25","Unit":"USD"}}}]},
					{"TimePeriod":{"Start":%q,"End":%q},"Groups":[{"Keys":["Amazon Elastic Compute Cloud - Compute"],"Metrics":{"UnblendedCost":{"Amount":"0.75","Unit":"USD"}}},
					 {"Keys":["Amazon Simple Storage Service"],"Metrics":{"UnblendedCost":{"Amount":"0.02","Unit":"USD"}}}]}]}`, day(-1), day(0), day(0), day(1))
			} else {
				fmt.Fprintf(w, `{"ResultsByTime":[{"TimePeriod":{"Start":%q,"End":%q},"Groups":[{"Keys":["eu-west-1"],"Metrics":{"UnblendedCost":{"Amount":"2.0","Unit":"USD"}}},
					{"Keys":["NoRegion"],"Metrics":{"UnblendedCost":{"Amount":"0.02","Unit":"USD"}}}]}]}`, day(-1), day(1))
			}
		case svc == "ec2" && form.Get("Action") == "DescribeInstances":
			w.Header().Set("Content-Type", "text/xml")
			fmt.Fprint(w, `<DescribeInstancesResponse xmlns="http://ec2.amazonaws.com/doc/2016-11-15/"><requestId>r1</requestId><reservationSet><item><reservationId>r-1</reservationId><instancesSet><item>
				<instanceId>i-0sim0000000000001</instanceId><instanceType>t3.micro</instanceType><instanceState><code>16</code><name>running</name></instanceState>
				<launchTime>2026-12-11T08:00:00.000Z</launchTime><ipAddress>203.0.113.7</ipAddress><tagSet><item><key>Name</key><value>course-site</value></item></tagSet>
				</item></instancesSet></item></reservationSet></DescribeInstancesResponse>`)
		case svc == "cloudtrail":
			w.Header().Set("Content-Type", "application/x-amz-json-1.1")
			fmt.Fprintf(w, `{"Events":[{"EventId":"e1","EventName":"RunInstances","EventSource":"ec2.amazonaws.com","EventTime":%d,
				"Username":"marc.soler@campus.example","Resources":[{"ResourceType":"AWS::EC2::Instance","ResourceName":"i-0sim0000000000001"}],"CloudTrailEvent":"{}"}]}`,
				time.Now().Add(-time.Hour).Unix())
		default:
			w.Header().Set("Content-Type", "application/x-amz-json-1.1")
			w.WriteHeader(http.StatusBadRequest)
			fmt.Fprint(w, `{"__type":"UnsupportedOperation","message":"not in this test"}`)
		}
	}
}

// TestScanEndpoint scans one account with AWS_ENDPOINT_URL: every service call
// goes to that host, signed for its own service and region.
func TestScanEndpoint(t *testing.T) {
	var mu sync.Mutex
	var calls []string
	srv := httptest.NewServer(fakeAWS(t, &calls, &mu))
	defer srv.Close()
	hc, _ := guardedClient(t, srv)
	st, err := OpenStore(filepath.Join(t.TempDir(), "b.db"))
	if err != nil {
		t.Fatal(err)
	}
	if err := st.migrateAWS(); err != nil {
		t.Fatal(err)
	}
	const acct = "100000000001"
	x := &ISB{http: hc, managerPS: "IsbManagersPS", config: map[string]any{"isbManagedRegions": []any{"eu-west-1"}},
		accounts: map[string]SSOAccount{acct: {ID: acct, Roles: []string{"IsbManagersPS"}}},
		creds:    map[string]RoleCreds{acct + "|IsbManagersPS": {AccessKeyID: "ASIASIMULATED0000001", SecretAccessKey: "s", SessionToken: "t", Expiration: time.Now().Add(time.Hour)}}}
	ep, _ := awsEndpointsFromEnv(func(k, _ string) string {
		if k == "AWS_ENDPOINT_URL" {
			return srv.URL
		}
		return ""
	})
	sc := &Scanner{isb: x, store: st, scanEvery: 15 * time.Minute, costEvery: 6 * time.Hour, scans: map[string]*AccountScan{}, busy: map[string]bool{}, httpClient: hc, ep: ep}
	s, err := sc.Scan(context.Background(), acct, true)
	if err != nil {
		t.Fatalf("Scan: %v", err)
	}
	if s.Cost == nil || s.CostErr != "" || len(s.Cost.Daily) != 2 || len(s.Cost.ByService) != 2 || len(s.Cost.ByRegion) != 2 {
		t.Fatalf("cost: %+v (%s)", s.Cost, s.CostErr)
	}
	if s.Cost.Last30 < 2.01 || s.Cost.Last30 > 2.03 {
		t.Errorf("cost of 30 days: %v", s.Cost.Last30)
	}
	var active []string
	for _, r := range s.Resources {
		if r.Active {
			active = append(active, r.Service+" "+r.ID+" "+r.Region)
		}
	}
	if len(active) != 1 || active[0] != "EC2 i-0sim0000000000001 eu-west-1" {
		t.Errorf("active resources: %v", active)
	}
	if len(s.Activity) == 0 || s.Activity[0].Name != "RunInstances" || s.Activity[0].User != "marc.soler@campus.example" {
		t.Errorf("activity: %+v", s.Activity)
	}
	mu.Lock()
	defer mu.Unlock()
	services := map[string]bool{}
	for _, c := range calls {
		services[strings.SplitN(c, "@", 2)[0]] = true
		if !strings.HasSuffix(c, " ASIASIMULATED0000001") {
			t.Errorf("call without the role's key: %s", c)
		}
	}
	for _, want := range []string{"ce", "ec2", "cloudtrail", "s3", "tagging", "rds", "lambda", "elasticloadbalancing"} {
		if !services[want] {
			t.Errorf("no call to %s at the endpoint: %v", want, calls)
		}
	}
}

func TestConsoleURLEndpoint(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/federation" || r.URL.Query().Get("Action") != "getSigninToken" || !strings.Contains(r.URL.Query().Get("Session"), "ASIASIMULATED") {
			http.Error(w, "bad", http.StatusBadRequest)
			return
		}
		fmt.Fprint(w, `{"SigninToken":"tok"}`)
	}))
	defer srv.Close()
	hc, _ := guardedClient(t, srv)
	ep := awsEndpoints{Signin: srv.URL + "/federation", Console: "http://console.{region}.local"}
	creds := RoleCreds{AccessKeyID: "ASIASIMULATED0000001"}
	u, err := consoleURL(context.Background(), hc, ep, "", creds, "eu-west-1")
	if err != nil {
		t.Fatal(err)
	}
	p, _ := url.Parse(u)
	if !strings.HasPrefix(u, srv.URL+"/federation?Action=login") || p.Query().Get("SigninToken") != "tok" ||
		p.Query().Get("Destination") != "http://console.eu-west-1.local/console/home?region=eu-west-1" ||
		p.Query().Get("Issuer") != defaultSigninIssuer {
		t.Errorf("console URL: %s", u)
	}
	// AWS_SIGNIN_ISSUER names who made the link.
	if u, err = consoleURL(context.Background(), hc, ep, "Campus backoffice", creds, "eu-west-1"); err != nil {
		t.Fatal(err)
	}
	if p, _ = url.Parse(u); p.Query().Get("Issuer") != "Campus backoffice" {
		t.Errorf("issuer: %s", u)
	}
}
