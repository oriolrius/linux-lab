// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

// The student's own AWS sandbox, for the page's desktop widget (student listener):
//   GET /api/student/aws   the signed-in student's Innovation Sandbox leases (X-Forwarded-Email)
// Each lease has what the ISB knows (status, cost so far, budget, expiry). On an
// account where the instructor has a role, also the last scan: spend by service
// and by day (Cost Explorer) and the billable resources. Never another user's.

import (
	"net/http"
	"sort"
	"strings"
	"time"
)

// studentLease is one lease as the widget shows it.
type studentLease struct {
	Status     string  `json:"status"`
	Template   string  `json:"template"`
	AccountID  string  `json:"accountId,omitempty"`
	Cost       float64 `json:"cost"`
	MaxSpend   float64 `json:"maxSpend"`
	Hours      float64 `json:"hours"`
	Created    string  `json:"created,omitempty"`
	Start      string  `json:"start,omitempty"`
	Expiration string  `json:"expiration,omitempty"`
	End        string  `json:"end,omitempty"`
	Checked    string  `json:"lastChecked,omitempty"`
	// Detail: the instructor has a role on the account, so Scan may follow.
	Detail bool         `json:"detail"`
	Scan   *studentScan `json:"scan,omitempty"`
}

type studentScan struct {
	At        time.Time  `json:"at"`
	CostAt    time.Time  `json:"costAt,omitzero"`
	Currency  string     `json:"currency,omitempty"`
	MTD       *float64   `json:"mtd,omitempty"`
	ByService []CostLine `json:"byService,omitempty"`
	Daily     []CostDay  `json:"daily,omitempty"`
	Active    int        `json:"active"`
	Resources []Resource `json:"resources"`
}

// leaseRank orders a student's leases: the running one first, then a request, then the ended ones.
func leaseRank(status string) int {
	switch status {
	case "Active":
		return 0
	case "Frozen":
		return 1
	case "PendingApproval":
		return 2
	default:
		return 3
	}
}

// studentScanOf keeps what a student needs of a scan: the spend of the last 14 days, the top
// services, and the resources (active ones first, at most 40).
func studentScanOf(sc *AccountScan) *studentScan {
	if sc == nil {
		return nil
	}
	out := &studentScan{At: sc.At, CostAt: sc.CostAt, Resources: []Resource{}}
	if c := sc.Cost; c != nil {
		mtd := c.MTD
		out.MTD, out.Currency = &mtd, c.Currency
		out.ByService = c.ByService
		if len(out.ByService) > 6 {
			out.ByService = out.ByService[:6]
		}
		out.Daily = c.Daily
		if n := len(out.Daily); n > 14 {
			out.Daily = out.Daily[n-14:]
		}
	}
	res := append([]Resource(nil), sc.Resources...)
	sort.SliceStable(res, func(i, j int) bool { return res[i].Active && !res[j].Active })
	for _, r := range res {
		if r.Active {
			out.Active++
		}
	}
	if len(res) > 40 {
		res = res[:40]
	}
	out.Resources = append(out.Resources, res...)
	return out
}

func (s *server) studentAWSRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/student/aws", func(w http.ResponseWriter, r *http.Request) {
		email := r.Header.Get("X-Forwarded-Email")
		if email == "" {
			http.Error(w, "no user", http.StatusUnauthorized)
			return
		}
		if s.isb == nil {
			writeJSON(w, map[string]any{"enabled": false})
			return
		}
		x := s.isb
		var out []studentLease
		for _, l := range x.leasesWhere(func(l *ISBLease) bool { return strings.EqualFold(l.UserEmail, email) }) {
			v := studentLease{Status: l.Status, Template: strings.TrimSpace(l.TemplateName), AccountID: l.AccountID,
				Cost: l.TotalCostAccrued, MaxSpend: l.MaxSpend, Hours: l.DurationHours, Created: l.Meta.CreatedTime,
				Start: l.StartDate, Expiration: l.ExpirationDate, End: l.EndDate, Checked: l.LastCheckedDate}
			if l.AccountID != "" && x.Account(l.AccountID) != nil && leaseRank(l.Status) < 2 {
				v.Detail = true
				v.Scan = studentScanOf(s.scan.Get(l.AccountID))
			}
			out = append(out, v)
		}
		sort.SliceStable(out, func(i, j int) bool {
			if a, b := leaseRank(out[i].Status), leaseRank(out[j].Status); a != b {
				return a < b
			}
			return out[i].Created > out[j].Created
		})
		if len(out) > 5 {
			out = out[:5]
		}
		if out == nil {
			out = []studentLease{}
		}
		x.mu.Lock()
		at := x.leasesAt
		x.mu.Unlock()
		portal := ""
		if x.login != nil {
			portal = x.login.portal
		}
		writeJSON(w, map[string]any{"enabled": true, "leases": out, "leasesAt": at, "portal": portal})
	})
}
