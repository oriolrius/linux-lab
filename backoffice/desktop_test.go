// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

import (
	"testing"
	"time"
)

func TestDeskNames(t *testing.T) {
	at := time.Date(2026, 12, 9, 15, 23, 18, 0, time.UTC)
	if got, want := deskFile("Anna.Puig@alumni.campus.example", "P2", 7, 3, at), "anna.puig@alumni.campus.example_p2_7_3_20261209T152318Z.webm"; got != want {
		t.Errorf("deskFile = %q, want %q", got, want)
	}
	if got, want := deskFile("x@y.z", "", 1, 1, at), "x@y.z_no-practice_1_1_20261209T152318Z.webm"; got != want {
		t.Errorf("deskFile = %q, want %q", got, want)
	}
	if got := deskFile("../evil/@x", "a/../b", 2, 1, at); got != "evil-@x_a-..-b_2_1_20261209T152318Z.webm" {
		t.Errorf("deskFile = %q", got)
	}
	if got, want := clipKey("A@b.c", "", 4, 2, at), "desktops/a@b.c/no-practice/a@b.c_no-practice_4_2_20261209T152318Z.webm"; got != want {
		t.Errorf("clipKey = %q, want %q", got, want)
	}
	if got, want := deskTitle("x@y.z", "P1", 3, at), "x@y.z · P1 · desktop 3 · 2026-12-09T15:23:18Z"; got != want {
		t.Errorf("deskTitle = %q, want %q", got, want)
	}
}
