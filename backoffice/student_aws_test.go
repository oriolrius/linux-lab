// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestStudentAWS(t *testing.T) {
	x := &ISB{
		leases: []ISBLease{
			{UUID: "a", UserEmail: "Ana@campus.example", Status: "Expired", AccountID: "111111111111", TotalCostAccrued: 3, Meta: leaseMeta{CreatedTime: "2026-12-01"}},
			{UUID: "b", UserEmail: "ana@campus.example", Status: "Active", AccountID: "222222222222", TotalCostAccrued: 4.5, MaxSpend: 50, Meta: leaseMeta{CreatedTime: "2026-12-08"}},
			{UUID: "c", UserEmail: "bob@campus.example", Status: "Active", AccountID: "333333333333", TotalCostAccrued: 9},
		},
		accounts: map[string]SSOAccount{"222222222222": {Roles: []string{"campus_IsbManagersPS"}}, "333333333333": {Roles: []string{"campus_IsbManagersPS"}}},
	}
	sc := &Scanner{isb: x, scans: map[string]*AccountScan{"222222222222": {
		At:        time.Now(),
		Resources: []Resource{{Service: "s3", ID: "bucket"}, {Service: "ec2", ID: "i-1", Active: true}},
		Cost:      &CostReport{MTD: 4.2, Currency: "USD", ByService: []CostLine{{Key: "Amazon EC2", MTD: 4}}, Daily: []CostDay{{Date: "2026-12-08", Amount: 1}}},
	}}}
	s := &server{isb: x, scan: sc}
	mux := http.NewServeMux()
	s.studentAWSRoutes(mux)
	get := func(email string) (int, map[string]any) {
		r := httptest.NewRequest("GET", "/api/student/aws", nil)
		if email != "" {
			r.Header.Set("X-Forwarded-Email", email)
		}
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		var out map[string]any
		_ = json.Unmarshal(w.Body.Bytes(), &out)
		return w.Code, out
	}
	if c, _ := get(""); c != http.StatusUnauthorized {
		t.Fatalf("no user: %d", c)
	}
	c, out := get("ana@campus.example")
	if c != 200 {
		t.Fatalf("code %d", c)
	}
	leases := out["leases"].([]any)
	if len(leases) != 2 {
		t.Fatalf("leases %v", leases)
	}
	first := leases[0].(map[string]any)
	if first["status"] != "Active" || first["detail"] != true || first["cost"].(float64) != 4.5 {
		t.Fatalf("first %v", first)
	}
	scan := first["scan"].(map[string]any)
	if scan["active"].(float64) != 1 || scan["mtd"].(float64) != 4.2 {
		t.Fatalf("scan %v", scan)
	}
	if res := scan["resources"].([]any); res[0].(map[string]any)["active"] != true {
		t.Fatalf("active resources first: %v", res)
	}
	// An ended lease gets no scan, even on an account with access.
	if second := leases[1].(map[string]any); second["status"] != "Expired" || second["scan"] != nil {
		t.Fatalf("second %v", second)
	}
	// Never another user's lease.
	if _, out := get("carla@campus.example"); len(out["leases"].([]any)) != 0 {
		t.Fatalf("carla %v", out)
	}
	s.isb = nil
	if _, out := get("ana@campus.example"); out["enabled"] != false {
		t.Fatalf("off %v", out)
	}
}
