// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

import (
	"context"
	"encoding/base64"
	"path/filepath"
	"testing"
	"time"
)

func TestTOTP(t *testing.T) {
	// RFC 6238 appendix B, SHA-1 seed "12345678901234567890": the last 6 of the 8 digits.
	seed := "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
	for _, c := range []struct {
		t    int64
		want string
	}{{59, "287082"}, {1111111109, "081804"}, {1234567890, "005924"}, {2000000000, "279037"}} {
		got, err := totp(seed, time.Unix(c.t, 0))
		if err != nil || got != c.want {
			t.Errorf("totp(%d) = %q, %v; want %q", c.t, got, err, c.want)
		}
	}
	if got, _ := totp("gezd gnbv gy3t qojq gezd gnbv gy3t qojq", time.Unix(59, 0)); got != "287082" {
		t.Errorf("seed with spaces and lower case: %q", got)
	}
	if _, err := totp("not base32!", time.Now()); err == nil {
		t.Error("bad seed: no error")
	}
}

func TestLeaseKey(t *testing.T) {
	id := base64.StdEncoding.EncodeToString([]byte(`{"userEmail":"a.b@alumni.campus.example","uuid":"00000000-0000-4000-8000-000000000001"}`))
	e, u := leaseKey(id)
	if e != "a.b@alumni.campus.example" || u != "00000000-0000-4000-8000-000000000001" {
		t.Errorf("leaseKey = %q %q", e, u)
	}
	if e, u := leaseKey("%%%"); e != "" || u != "" {
		t.Errorf("bad id: %q %q", e, u)
	}
}

// The manager role comes first, with or without the ISB's namespace in front of its name.
func TestRolePref(t *testing.T) {
	x := &ISB{managerPS: "IsbManagersPS"}
	for _, c := range []struct {
		role string
		want int
	}{{"IsbManagersPS", 0}, {"campus_IsbManagersPS", 0}, {"campus_IsbAdminsPS", 1}, {"campus_IsbUsersPS", 2},
		{"NotIsbManagersPS", 3}, {"ReadOnly", 3}} {
		if got := x.rolePref(c.role); got != c.want {
			t.Errorf("rolePref(%q) = %d, want %d", c.role, got, c.want)
		}
	}
	// A full name in ISB_MANAGER_ROLE picks that role only.
	x.managerPS = "campus_IsbManagersPS"
	if x.rolePref("campus_IsbManagersPS") != 0 || x.rolePref("IsbManagersPS") != 3 || x.rolePref("other_IsbManagersPS") != 3 {
		t.Error("rolePref with a full role name")
	}
}

func TestJWTExp(t *testing.T) {
	p := base64.RawURLEncoding.EncodeToString([]byte(`{"exp":1796833644}`))
	if got := jwtExp("h." + p + ".s"); !got.Equal(time.Unix(1796833644, 0)) {
		t.Errorf("jwtExp = %v", got)
	}
	if !jwtExp("garbage").IsZero() {
		t.Error("garbage: not zero")
	}
}

func TestSkipTagged(t *testing.T) {
	if !skipTagged("ec2", "instance") || skipTagged("ec2", "transit-gateway") || !skipTagged("sagemaker", "context") || skipTagged("sagemaker", "pipeline") || !skipTagged("s3", "") || skipTagged("sns", "") {
		t.Error("skipTagged")
	}
}

func TestLeaseCostHistory(t *testing.T) {
	st, err := OpenStore(filepath.Join(t.TempDir(), "b.db"))
	if err != nil {
		t.Fatal(err)
	}
	if err := st.migrateAWS(); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	l := &ISBLease{UUID: "u1", UserEmail: "x@y", AccountID: "123456789012", TotalCostAccrued: 1.5}
	now := time.Now()
	for i, c := range []float64{1.5, 1.5, 2.25, 2.25, 3} {
		l.TotalCostAccrued = c
		if err := st.NoteLeaseCost(ctx, l, now.Add(time.Duration(i)*time.Minute)); err != nil {
			t.Fatal(err)
		}
	}
	h, err := st.LeaseCosts(ctx, "u1")
	if err != nil || len(h) != 3 || h[0].Cost != 1.5 || h[2].Cost != 3 {
		t.Errorf("history = %+v, %v", h, err)
	}
	sc := &AccountScan{Account: "123456789012", At: now, Resources: []Resource{{Service: "EC2", ID: "i-1", Active: true}}}
	if err := st.PutAWSScan(ctx, sc); err != nil {
		t.Fatal(err)
	}
	got, err := st.AWSScan(ctx, "123456789012")
	if err != nil || got == nil || len(got.Resources) != 1 {
		t.Errorf("scan = %+v, %v", got, err)
	}
	if info := scanInfo(got); info.Active != 1 || len(info.Services) != 1 {
		t.Errorf("scanInfo = %+v", info)
	}
}

func TestScanRegions(t *testing.T) {
	cost := &CostReport{ByRegion: []CostLine{{Key: "eu-north-1", Last30: 1.9}, {Key: "global", Last30: 0.1}, {Key: "ap-south-1", Last30: 0.001}, {Key: "us-west-2", Last30: 0.4}}}
	got := scanRegions([]string{"eu-west-1"}, []string{"eu-north-1", "us-east-1"}, cost)
	want := []string{"eu-west-1", "eu-north-1", "us-east-1", "us-west-2"}
	if len(got) != len(want) {
		t.Fatalf("scanRegions = %v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("scanRegions = %v, want %v", got, want)
		}
	}
}
