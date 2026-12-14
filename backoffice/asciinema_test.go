// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

import (
	"testing"
	"time"
)

func TestUsernameFor(t *testing.T) {
	for in, want := range map[string]string{
		"Jane.Doe@alumni.campus.example":                      "jane-doe",
		"__x__@campus.example":                                "x",
		"@example.org":                                        "student",
		"a.very.long.name.that.goes.on.and.on@campus.example": "a-very-long-name-that-goes-on",
	} {
		if got := usernameFor(in, 30); got != want {
			t.Errorf("%q: got %q want %q", in, got, want)
		}
	}
}

func TestStreamTokensAndTitle(t *testing.T) {
	s := NewStream{URL: "https://asciinema.example.com/s/PUB123", ProducerURL: "wss://asciinema.example.com/ws/S/PROD456?x=1"}
	if s.PublicToken() != "PUB123" || s.ProducerToken() != "PROD456" {
		t.Fatalf("tokens: %q %q", s.PublicToken(), s.ProducerToken())
	}
	at := time.Date(2026, 12, 9, 15, 4, 5, 0, time.UTC)
	if got := streamTitle("ana@campus.example", "P2", 42, at); got != "ana@campus.example · P2 · 42 · 2026-12-09T15:04:05Z" {
		t.Fatalf("title: %q", got)
	}
	if got := streamTitle("ana@campus.example", "", 42, at); got != "ana@campus.example · no-practice · 42 · 2026-12-09T15:04:05Z" {
		t.Fatalf("title: %q", got)
	}
}
