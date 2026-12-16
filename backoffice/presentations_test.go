// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

import (
	"context"
	"strconv"
	"testing"
	"time"
)

func TestPresentationRule(t *testing.T) {
	st := testStore(t)
	ctx := context.Background()
	t0 := time.Date(2026, 12, 14, 10, 0, 0, 0, time.UTC)
	a, _ := st.presentationFor(ctx, "Linux", 7, "Monday", t0)
	b, _ := st.presentationFor(ctx, "Linux", 7, "Monday", t0.Add(40*time.Minute))
	c, _ := st.presentationFor(ctx, "Linux", 8, "Tuesday", t0.Add(41*time.Minute))
	d, _ := st.presentationFor(ctx, "Other", 7, "Monday", t0.Add(42*time.Minute))
	e, _ := st.presentationFor(ctx, "Linux", 7, "Monday", t0.Add(40*time.Minute+presentationGap+time.Second))
	if a == 0 || a != b || c == a || d == a || e == a {
		t.Fatalf("a=%d b=%d (same), c=%d d=%d e=%d (new)", a, b, c, d, e)
	}

	l, _ := st.presentations(ctx, `WHERE p.id = ?`, a)
	if len(l) != 1 || !l[0].Last.Equal(t0.Add(40*time.Minute)) {
		t.Fatalf("last activity: %+v", l)
	}
}

// The polls made before the presentations: the backfill gives each one the run of its time.
func TestPresentationBackfill(t *testing.T) {
	st := testStore(t)
	t0 := time.Date(2026, 12, 14, 10, 0, 0, 0, time.UTC)
	for _, m := range []int{0, 30, 200} {
		if _, err := st.db.Exec(`INSERT INTO poll (deck, key, question, answers, multiple, correct, group_id, group_name, opened_at, closed_at)
			VALUES ('Linux', 'k', 'q', '[]', 0, '[]', 7, 'Monday', ?, ?)`, ts(t0.Add(time.Duration(m)*time.Minute)), ts(t0.Add(time.Duration(m+5)*time.Minute+500*time.Millisecond))); err != nil {
			t.Fatal(err)
		}
	}
	if err := st.backfillPresentations(); err != nil {
		t.Fatal(err)
	}
	var ids []int64
	rows, _ := st.db.Query(`SELECT presentation_id FROM poll ORDER BY id`)
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		ids = append(ids, id)
	}
	rows.Close()
	if len(ids) != 3 || ids[0] == 0 || ids[0] != ids[1] || ids[2] == ids[0] {
		t.Fatalf("backfill: %v", ids)
	}
	l, _ := st.presentations(context.Background(), `WHERE p.id = ?`, ids[0])
	if len(l) != 1 || !l[0].Last.Equal(t0.Add(35*time.Minute+500*time.Millisecond)) {
		t.Fatalf("last activity: %+v", l)
	}
}

func TestClassNow(t *testing.T) {
	r := newPollRig(t).withSlides()
	const ana = "ana@campus.example"
	g := r.group("Monday", ana)
	r.page(ana, "tab-ana-1")
	now := time.Now()
	if _, err := r.s.store.db.Exec(`INSERT INTO attendance_session (name, group_id, group_name, starts_at, present_until, late_until, ends_at, created_at)
		VALUES ('Class 1', ?, 'Monday', ?, ?, ?, ?, ?)`, g, ts(now.Add(-time.Minute)), ts(now.Add(time.Minute)), ts(now.Add(2*time.Minute)),
		ts(now.Add(time.Hour)), ts(now)); err != nil {
		t.Fatal(err)
	}

	p := r.open(g, pollIn{Deck: "Linux"})
	var nb struct{ ID string }
	r.deck("POST", "/api/deck/slides", map[string]string{"deck": "Linux"}, &nb)
	r.upload(nb.ID, map[string]string{"index.html": "x"})
	r.deck("POST", "/api/deck/slides/"+nb.ID+"/start", map[string]int64{"group": g}, nil)
	r.as(ana, "/api/student/slides/"+nb.ID+"/view", map[string]any{"tab": "tab-ana-1", "on": true})
	r.open(0, pollIn{Deck: "Another deck"}) // another presentation

	var out struct {
		Live []struct {
			Presentation
			Broadcast *struct {
				Broadcast
				Students []SlideStudent
			}
			Polls      []Poll
			Attendance []ClassAttendance
		}
	}
	if c := r.admin("GET", "/api/class/now", nil, &out); c != 200 || len(out.Live) != 2 {
		t.Fatalf("now: %d %+v", c, out)
	}
	var linux = out.Live[0]
	if linux.Deck != "Linux" {
		linux = out.Live[1]
	}
	if linux.Broadcast == nil || linux.Broadcast.ID != nb.ID || len(linux.Broadcast.Students) != 1 || linux.Broadcast.Students[0].State != "watching" {
		t.Fatalf("broadcast: %+v", linux.Broadcast)
	}
	if len(linux.Polls) != 1 || linux.Polls[0].ID != p.ID || linux.Polls[0].PresentationID != linux.ID {
		t.Fatalf("polls: %+v", linux.Polls)
	}
	if len(linux.Attendance) != 1 || linux.Attendance[0].Name != "Class 1" {
		t.Fatalf("attendance: %+v", linux.Attendance)
	}
	if c := r.admin("DELETE", "/api/presentations/"+itoa(linux.ID), nil, nil); c != 409 {
		t.Fatalf("delete a live one: %d", c)
	}

	// The end of the class: the presentation is in the history, with its broadcast and its poll.
	r.deck("POST", "/api/deck/slides/"+nb.ID+"/stop", nil, nil)
	r.admin("POST", "/api/polls/"+itoa(p.ID)+"/close", nil, nil)
	var past struct {
		Presentations []struct {
			Presentation
			Broadcasts []Broadcast
			Polls      []Poll
			Attendance []ClassAttendance
		}
	}
	r.admin("GET", "/api/presentations", nil, &past)
	found := false
	for _, x := range past.Presentations {
		if x.ID == linux.ID {
			found = true
			if x.Live || len(x.Broadcasts) != 1 || x.Broadcasts[0].Peak != 1 || len(x.Polls) != 1 || len(x.Attendance) != 1 {
				t.Fatalf("history: %+v", x)
			}
		}
	}
	if !found {
		t.Fatal("not in the history")
	}
	if c := r.admin("DELETE", "/api/presentations/"+itoa(linux.ID), nil, nil); c != 204 {
		t.Fatalf("delete: %d", c)
	}
	var n int
	r.s.store.db.QueryRow(`SELECT (SELECT count(*) FROM poll WHERE presentation_id = ?1) + (SELECT count(*) FROM slide_broadcast WHERE presentation_id = ?1)`, linux.ID).Scan(&n)
	if n != 0 {
		t.Fatalf("rows left: %d", n)
	}
}

func itoa(n int64) string { return strconv.FormatInt(n, 10) }
