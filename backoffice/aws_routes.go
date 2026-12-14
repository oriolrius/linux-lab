// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

// The AWS page of the backoffice (UI listener):
//   GET  /api/aws                          sign-in state, pending lease requests, leases of the accounts with access
//   POST /api/aws/refresh                  poll leases and accounts now
//   POST /api/aws/leases/review            {leaseId, action: Approve|Deny}
//   GET  /api/aws/accounts/{id}            leases, last scan (cost, resources, activity), cost history, audit
//   POST /api/aws/accounts/{id}/scan       scan now (cost too, at most once in 10 min)
//   POST /api/aws/accounts/{id}/credentials {role}: temporary credentials
//   POST /api/aws/accounts/{id}/console    {role}: one-time console sign-in link
// POST bodies are JSON (Content-Type checked: a cross-site form cannot send it).

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"regexp"
	"strings"
	"time"
)

var accountIDRe = regexp.MustCompile(`^[0-9]{12}$`)

type LeaseView struct {
	LeaseID      string    `json:"leaseId"`
	UUID         string    `json:"uuid"`
	Email        string    `json:"email"`
	Name         string    `json:"name,omitempty"`
	Workshop     bool      `json:"workshop"` // the user is a student of the console workshop
	Template     string    `json:"template"`
	TemplateMine bool      `json:"templateMine"`
	Status       string    `json:"status"`
	AccountID    string    `json:"accountId,omitempty"`
	AccountName  string    `json:"accountName,omitempty"`
	Roles        []string  `json:"roles,omitempty"`
	Access       bool      `json:"access"`
	Cost         float64   `json:"cost"`
	MaxSpend     float64   `json:"maxSpend"`
	Hours        float64   `json:"hours"`
	Created      string    `json:"created"`
	Start        string    `json:"start,omitempty"`
	Expiration   string    `json:"expiration,omitempty"`
	End          string    `json:"end,omitempty"`
	LastChecked  string    `json:"lastChecked,omitempty"`
	ApprovedBy   string    `json:"approvedBy,omitempty"`
	Comments     string    `json:"comments,omitempty"`
	Scan         *ScanInfo `json:"scan,omitempty"`
}

// ScanInfo is the short form of a scan for the lists.
type ScanInfo struct {
	At        time.Time `json:"at"`
	Active    int       `json:"active"`
	Resources int       `json:"resources"`
	Services  []string  `json:"services"` // services with active resources
	MTD       *float64  `json:"mtd,omitempty"`
	Last1     *float64  `json:"last1,omitempty"`
	CostAt    time.Time `json:"costAt"`
	Running   bool      `json:"running"`
	Errors    int       `json:"errors"`
}

func scanInfo(sc *AccountScan) *ScanInfo {
	if sc == nil {
		return nil
	}
	in := &ScanInfo{At: sc.At, Resources: len(sc.Resources), CostAt: sc.CostAt, Running: sc.Running, Errors: len(sc.Errors)}
	seen := map[string]bool{}
	for _, r := range sc.Resources {
		if r.Active {
			in.Active++
			if !seen[r.Service] {
				seen[r.Service] = true
				in.Services = append(in.Services, r.Service)
			}
		}
	}
	if sc.Cost != nil {
		mtd := sc.Cost.MTD
		in.MTD = &mtd
		if n := len(sc.Cost.Daily); n >= 2 {
			v := sc.Cost.Daily[n-2].Amount
			in.Last1 = &v
		}
	}
	return in
}

func (s *server) awsUser(r *http.Request) string {
	return r.Header.Get("X-Forwarded-Preferred-Username")
}

func (s *server) leaseView(l ISBLease, workshop map[string]bool, mine map[string]bool, withScan bool) LeaseView {
	v := LeaseView{LeaseID: l.LeaseID, UUID: l.UUID, Email: strings.ToLower(l.UserEmail), Template: strings.TrimSpace(l.TemplateName),
		TemplateMine: mine[l.TemplateUUID], Status: l.Status, AccountID: l.AccountID, Cost: l.TotalCostAccrued, MaxSpend: l.MaxSpend,
		Hours: l.DurationHours, Created: l.Meta.CreatedTime, Start: l.StartDate, Expiration: l.ExpirationDate, End: l.EndDate,
		LastChecked: l.LastCheckedDate, ApprovedBy: l.ApprovedBy, Comments: l.Comments}
	v.Workshop = workshop[v.Email]
	s.kcMu.Lock()
	for _, u := range s.kcData.Users {
		if strings.EqualFold(u.Email, v.Email) {
			v.Name = strings.TrimSpace(u.FirstName + " " + u.LastName)
		}
	}
	s.kcMu.Unlock()
	if a := s.isb.Account(l.AccountID); a != nil {
		v.Access, v.Roles, v.AccountName = true, a.Roles, a.Name
		if withScan {
			v.Scan = scanInfo(s.scan.Get(l.AccountID))
		}
	}
	return v
}

func (s *server) awsMaps(ctx context.Context) (workshop, mine map[string]bool) {
	workshop, mine = map[string]bool{}, map[string]bool{}
	if rows, err := s.store.Students(ctx); err == nil {
		for _, r := range rows {
			workshop[strings.ToLower(r.Email)] = true
		}
	}
	s.isb.mu.Lock()
	for _, t := range s.isb.templates {
		mine[t.UUID] = strings.EqualFold(t.CreatedBy, s.isb.user.Email) && t.CreatedBy != ""
	}
	s.isb.mu.Unlock()
	return
}

func jsonBody(w http.ResponseWriter, r *http.Request, v any) bool {
	if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		http.Error(w, "JSON only", http.StatusUnsupportedMediaType)
		return false
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(v); err != nil {
		http.Error(w, "bad body", http.StatusBadRequest)
		return false
	}
	return true
}

func httpErr(w http.ResponseWriter, err error) {
	code := http.StatusBadGateway
	if errors.Is(err, errNoAccess) {
		code = http.StatusForbidden
	}
	http.Error(w, err.Error(), code)
}

// awsOfStudent gives a student's leases for the student page: pending ones,
// and the others only on accounts with access (count of the rest).
func (s *server) awsOfStudent(ctx context.Context, email string) map[string]any {
	if s.isb == nil {
		return nil
	}
	workshop, mine := s.awsMaps(ctx)
	var views []LeaseView
	hidden := 0
	for _, l := range s.isb.leasesWhere(func(l *ISBLease) bool { return strings.EqualFold(l.UserEmail, email) }) {
		v := s.leaseView(l, workshop, mine, true)
		if v.Access || v.Status == "PendingApproval" {
			views = append(views, v)
		} else if v.Status == "Active" || v.Status == "Frozen" {
			hidden++
		}
	}
	if views == nil {
		views = []LeaseView{}
	}
	return map[string]any{"leases": views, "withoutAccess": hidden}
}

func (s *server) awsRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/aws", func(w http.ResponseWriter, r *http.Request) {
		if s.isb == nil {
			writeJSON(w, map[string]any{"enabled": false})
			return
		}
		x := s.isb
		workshop, mine := s.awsMaps(r.Context())
		pending, leases := []LeaseView{}, []LeaseView{}
		hidden := 0
		for _, l := range x.leasesWhere(func(*ISBLease) bool { return true }) {
			switch {
			case l.Status == "PendingApproval":
				pending = append(pending, s.leaseView(l, workshop, mine, false))
			case l.AccountID != "" && x.Account(l.AccountID) != nil:
				leases = append(leases, s.leaseView(l, workshop, mine, true))
			case l.Status == "Active" || l.Status == "Frozen":
				hidden++
			}
		}
		x.tokMu.Lock()
		connected := x.tok != nil && time.Until(x.tok.ISBExp) > 0
		state := map[string]any{"connected": connected, "user": x.user, "loginAt": x.loginAt, "error": x.loginErr}
		if !x.nextTry.IsZero() {
			state["nextTry"] = x.nextTry
		}
		x.tokMu.Unlock()
		x.mu.Lock()
		type tpl struct {
			UUID             string  `json:"uuid"`
			Name             string  `json:"name"`
			Mine             bool    `json:"mine"`
			RequiresApproval bool    `json:"requiresApproval"`
			MaxSpend         float64 `json:"maxSpend"`
			Hours            float64 `json:"hours"`
		}
		var tpls []tpl
		for _, t := range x.templates {
			tpls = append(tpls, tpl{t.UUID, strings.TrimSpace(t.Name), mine[t.UUID], t.RequiresApproval, t.MaxSpend, t.DurationHours})
		}
		out := map[string]any{"enabled": true, "session": state, "portal": x.login.portal, "accessPortal": x.login.accessURL,
			"leasesAt": x.leasesAt, "leasesError": x.leasesErr, "accountsAt": x.accountsAt, "accountsError": x.accountsEr,
			"accounts": len(x.accounts), "config": x.config["leases"], "pending": pending, "leases": leases,
			"withoutAccess": hidden, "templates": tpls}
		x.mu.Unlock()
		out["regions"] = x.Regions()
		writeJSON(w, out)
	})

	mux.HandleFunc("POST /api/aws/refresh", func(w http.ResponseWriter, r *http.Request) {
		if s.isb == nil {
			http.NotFound(w, r)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 4*time.Minute)
		defer cancel()
		err := errors.Join(s.isb.refreshLeases(ctx), s.isb.RefreshAccountsNow(ctx))
		if err != nil {
			httpErr(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})

	mux.HandleFunc("POST /api/aws/leases/review", func(w http.ResponseWriter, r *http.Request) {
		if s.isb == nil {
			http.NotFound(w, r)
			return
		}
		var in struct {
			LeaseID string `json:"leaseId"`
			Action  string `json:"action"`
		}
		if !jsonBody(w, r, &in) {
			return
		}
		if in.Action != "Approve" && in.Action != "Deny" {
			http.Error(w, "action: Approve or Deny", http.StatusBadRequest)
			return
		}
		l := s.isb.Lease(in.LeaseID)
		if l == nil || l.Status != "PendingApproval" {
			http.Error(w, "no pending request with this id", http.StatusNotFound)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Minute)
		defer cancel()
		err := s.isb.Review(ctx, in.LeaseID, in.Action == "Approve")
		detail := fmt.Sprintf("%s · %s", l.UserEmail, strings.TrimSpace(l.TemplateName))
		if err != nil {
			detail += " · failed: " + err.Error()
		}
		_ = s.store.Audit(context.WithoutCancel(ctx), s.awsUser(r), strings.ToLower(in.Action), "lease:"+l.UUID, detail)
		log.Printf("aws: %s %s lease %s: %v", s.awsUser(r), in.Action, l.UUID, err)
		if err != nil {
			httpErr(w, err)
			return
		}
		// A new lease may give the instructor a role on the account: look again soon.
		go func() {
			time.Sleep(90 * time.Second)
			c, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
			defer cancel()
			_ = s.isb.refreshLeases(c)
			_ = s.isb.RefreshAccountsNow(c)
		}()
		writeJSON(w, map[string]any{"ok": true})
	})

	account := func(w http.ResponseWriter, r *http.Request) (string, bool) {
		id := r.PathValue("id")
		if s.isb == nil || !accountIDRe.MatchString(id) {
			http.NotFound(w, r)
			return "", false
		}
		if s.isb.Account(id) == nil {
			http.Error(w, errNoAccess.Error(), http.StatusForbidden)
			return "", false
		}
		return id, true
	}

	mux.HandleFunc("GET /api/aws/accounts/{id}", func(w http.ResponseWriter, r *http.Request) {
		id, ok := account(w, r)
		if !ok {
			return
		}
		ctx := r.Context()
		workshop, mine := s.awsMaps(ctx)
		var leases []LeaseView
		var history []CostPoint
		for i, l := range s.isb.leasesWhere(func(l *ISBLease) bool { return l.AccountID == id }) {
			leases = append(leases, s.leaseView(l, workshop, mine, false))
			if i == 0 {
				history, _ = s.store.LeaseCosts(ctx, l.UUID)
			}
		}
		audit, _ := s.store.AuditOf(ctx, "account:"+id, 30)
		writeJSON(w, map[string]any{"account": s.isb.Account(id), "leases": leases, "scan": s.scan.Get(id),
			"costHistory": history, "audit": audit, "costEvery": s.scan.costEvery.String(), "scanEvery": s.scan.scanEvery.String()})
	})

	mux.HandleFunc("POST /api/aws/accounts/{id}/scan", func(w http.ResponseWriter, r *http.Request) {
		id, ok := account(w, r)
		if !ok {
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 3*time.Minute)
		defer cancel()
		sc, err := s.scan.Scan(ctx, id, true)
		if err != nil {
			httpErr(w, err)
			return
		}
		writeJSON(w, sc)
	})

	roleCreds := func(w http.ResponseWriter, r *http.Request) (string, string, RoleCreds, bool) {
		id, ok := account(w, r)
		if !ok {
			return "", "", RoleCreds{}, false
		}
		var in struct {
			Role string `json:"role"`
		}
		if !jsonBody(w, r, &in) {
			return "", "", RoleCreds{}, false
		}
		c, err := s.isb.Creds(r.Context(), id, in.Role)
		if err != nil {
			httpErr(w, err)
			return "", "", RoleCreds{}, false
		}
		if in.Role == "" {
			in.Role = s.isb.Account(id).Roles[0]
		}
		return id, in.Role, c, true
	}

	mux.HandleFunc("POST /api/aws/accounts/{id}/credentials", func(w http.ResponseWriter, r *http.Request) {
		id, role, c, ok := roleCreds(w, r)
		if !ok {
			return
		}
		_ = s.store.Audit(r.Context(), s.awsUser(r), "credentials", "account:"+id, role)
		region := s.isb.Regions()[0]
		writeJSON(w, map[string]any{"account": id, "role": role, "region": region, "credentials": c,
			"exports": fmt.Sprintf("export AWS_ACCESS_KEY_ID=%q\nexport AWS_SECRET_ACCESS_KEY=%q\nexport AWS_SESSION_TOKEN=%q\nexport AWS_REGION=%q\n",
				c.AccessKeyID, c.SecretAccessKey, c.SessionToken, region)})
	})

	mux.HandleFunc("POST /api/aws/accounts/{id}/console", func(w http.ResponseWriter, r *http.Request) {
		id, role, c, ok := roleCreds(w, r)
		if !ok {
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		u, err := consoleURL(ctx, s.isb.http, s.scan.ep, s.scan.issuer, c, s.isb.Regions()[0])
		if err != nil {
			httpErr(w, err)
			return
		}
		_ = s.store.Audit(ctx, s.awsUser(r), "console", "account:"+id, role)
		writeJSON(w, map[string]any{"url": u})
	})
}

// noteLeaseCosts keeps the cost history of every lease (called after each poll).
func (s *server) noteLeaseCosts() {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	now := time.Now()
	for _, l := range s.isb.leasesWhere(func(l *ISBLease) bool { return l.AccountID != "" }) {
		if err := s.store.NoteLeaseCost(ctx, &l, now); err != nil {
			log.Printf("aws cost history: %v", err)
			return
		}
	}
}
