// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func testPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 32, 24))
	img.Set(3, 3, color.RGBA{R: 200, A: 255})
	var b bytes.Buffer
	if err := png.Encode(&b, img); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

// raw sends a body as it is, as a student.
func (r *pollRig) raw(email, path, typ string, body []byte) (int, string) {
	r.t.Helper()
	req, _ := http.NewRequest("POST", r.student.URL+path, bytes.NewReader(body))
	req.Header.Set("X-Forwarded-Email", email)
	if typ != "" {
		req.Header.Set("Content-Type", typ)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		r.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(b)
}

func (r *pollRig) me(email string) map[string]any {
	r.t.Helper()
	req, _ := http.NewRequest("GET", r.student.URL+"/api/student/me", nil)
	req.Header.Set("X-Forwarded-Email", email)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		r.t.Fatal(err)
	}
	defer res.Body.Close()
	var out map[string]any
	if err := json.NewDecoder(res.Body).Decode(&out); err != nil {
		r.t.Fatal(err)
	}
	return out
}

func (r *pollRig) session(name string, group int64, start time.Time, present, late, end time.Duration) Attendance {
	r.t.Helper()
	var a Attendance
	in := attendanceIn{Name: name, Group: group, StartsAt: start, PresentUntil: start.Add(present), LateUntil: start.Add(late), EndsAt: start.Add(end)}
	if c := r.admin("POST", "/api/attendance", in, &a); c != 200 {
		r.t.Fatalf("session: %d", c)
	}
	return a
}

type attendanceView struct {
	Session  Attendance `json:"session"`
	Students []Mark     `json:"students"`
}

func (r *pollRig) list(id int64) map[string]Mark {
	r.t.Helper()
	var v attendanceView
	if c := r.admin("GET", fmt.Sprintf("/api/attendance/%d", id), nil, &v); c != 200 {
		r.t.Fatalf("list: %d", c)
	}
	out := map[string]Mark{}
	for _, m := range v.Students {
		out[m.Email] = m
	}
	return out
}

func TestAttendanceMarkOnce(t *testing.T) {
	r := newPollRig(t)
	r.s.practices = []string{"P1", "P2"}
	g := r.group("Class A", "ana.lopez@campus.example", "joan.puig@campus.example")
	r.group("Class B", "marc.soler@campus.example")
	a := r.session("Session 1", g, time.Now().Add(-time.Minute), 10*time.Minute, 30*time.Minute, time.Hour)

	att, _ := r.me("ana.lopez@campus.example")["attendance"].(map[string]any)
	if att == nil || att["name"] != "Session 1" || att["mark"] != nil {
		t.Fatalf("me: %v", att)
	}
	if r.me("marc.soler@campus.example")["attendance"] != nil {
		t.Fatal("a student of another group got the session")
	}
	// The workshop is the session's name while it is on.
	if c := r.as("ana.lopez@campus.example", "/api/student/practice", map[string]string{"practice": "P1"}); c != 400 {
		t.Fatalf("P1 during the session: %d", c)
	}
	if c := r.as("marc.soler@campus.example", "/api/student/practice", map[string]string{"practice": "P1"}); c != 204 {
		t.Fatalf("P1 out of the session: %d", c)
	}

	path := fmt.Sprintf("/api/student/attendance/%d", a.ID)
	if c, _ := r.raw("ana.lopez@campus.example", path, "image/png", []byte("not an image")); c != 400 {
		t.Fatalf("bad image: %d", c)
	}
	if c, _ := r.raw("marc.soler@campus.example", path, "image/png", testPNG(t)); c != 409 {
		t.Fatalf("another group: %d", c)
	}
	c, body := r.raw("ana.lopez@campus.example", path, "image/png", testPNG(t))
	if c != 200 || !strings.Contains(body, `"state":"present"`) || !strings.Contains(body, `"photo":true`) {
		t.Fatalf("mark: %d %s", c, body)
	}
	// Once: a second form changes nothing.
	if _, body := r.raw("ana.lopez@campus.example", path+"?nophoto=1", "", nil); !strings.Contains(body, `"photo":true`) {
		t.Fatalf("second mark: %s", body)
	}
	if c := r.as("ana.lopez@campus.example", "/api/student/practice", map[string]string{"practice": "Session 1"}); c != 204 {
		t.Fatalf("session name: %d", c)
	}
	if mark, _ := r.me("ana.lopez@campus.example")["attendance"].(map[string]any)["mark"].(map[string]any); mark["state"] != "present" {
		t.Fatalf("me after the mark: %v", mark)
	}
	// No camera: a mark without a photo.
	if _, body := r.raw("joan.puig@campus.example", path+"?nophoto=1", "", nil); !strings.Contains(body, `"photo":false`) {
		t.Fatalf("no photo: %s", body)
	}

	l := r.list(a.ID)
	if len(l) != 2 || l["ana.lopez@campus.example"].State != "present" || !l["ana.lopez@campus.example"].Photo ||
		l["joan.puig@campus.example"].Photo {
		t.Fatalf("list: %+v", l)
	}
	// The instructor changes a state.
	if c := r.admin("PUT", fmt.Sprintf("/api/attendance/%d/marks/joan.puig@campus.example", a.ID), map[string]string{"state": "excused"}, nil); c != 204 {
		t.Fatalf("set: %d", c)
	}
	if c := r.admin("PUT", fmt.Sprintf("/api/attendance/%d/marks/joan.puig@campus.example", a.ID), map[string]string{"state": "gone"}, nil); c != 400 {
		t.Fatalf("bad state: %d", c)
	}
	if m := r.list(a.ID)["joan.puig@campus.example"]; m.State != "excused" || m.ChangedBy != "daniel.reyes" {
		t.Fatalf("after the change: %+v", m)
	}

	req, _ := http.NewRequest("GET", fmt.Sprintf("%s/api/attendance/%d/photos/ana.lopez@campus.example", r.ui.URL, a.ID), nil)
	req.Header.Set("X-Forwarded-Preferred-Username", "daniel.reyes")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	img, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 200 || res.Header.Get("Content-Type") != "image/png" || !bytes.Equal(img, testPNG(t)) {
		t.Fatalf("photo: %d %s", res.StatusCode, res.Header.Get("Content-Type"))
	}

	req, _ = http.NewRequest("GET", fmt.Sprintf("%s/api/attendance/%d/csv", r.ui.URL, a.ID), nil)
	req.Header.Set("X-Forwarded-Preferred-Username", "daniel.reyes")
	res, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	rows, err := csv.NewReader(res.Body).ReadAll()
	res.Body.Close()
	if err != nil || len(rows) != 3 || rows[0][3] != "state" {
		t.Fatalf("csv: %v %v", rows, err)
	}

	// The session's deletion takes its marks and photos.
	if c := r.admin("DELETE", fmt.Sprintf("/api/attendance/%d", a.ID), nil, nil); c != 204 {
		t.Fatalf("delete: %d", c)
	}
	var n int
	_ = r.s.store.db.QueryRow(`SELECT (SELECT count(*) FROM attendance_mark) + (SELECT count(*) FROM attendance_photo)`).Scan(&n)
	if n != 0 {
		t.Fatalf("%d rows left", n)
	}
}

func TestAttendanceStates(t *testing.T) {
	s := time.Date(2026, 12, 16, 9, 0, 0, 0, time.UTC)
	a := &Attendance{StartsAt: s, PresentUntil: s.Add(10 * time.Minute), LateUntil: s.Add(30 * time.Minute), EndsAt: s.Add(2 * time.Hour)}
	for _, c := range []struct {
		at   time.Duration
		want string
	}{{0, "present"}, {9 * time.Minute, "present"}, {10 * time.Minute, "late"}, {29 * time.Minute, "late"}, {30 * time.Minute, "absent"}, {90 * time.Minute, "absent"}} {
		if got := a.stateAt(s.Add(c.at)); got != c.want {
			t.Errorf("at +%v: %s, want %s", c.at, got, c.want)
		}
	}
	if a.on(s.Add(-time.Second)) || !a.on(s) || a.on(s.Add(2*time.Hour)) {
		t.Error("on")
	}
}

func TestAttendanceAfterLateWindow(t *testing.T) {
	r := newPollRig(t)
	g := r.group("Class A", "ana.lopez@campus.example", "joan.puig@campus.example")
	a := r.session("Session 2", g, time.Now().Add(-40*time.Minute), 10*time.Minute, 30*time.Minute, time.Hour)
	// After the late window the form still takes the photo; the state is absent.
	if _, body := r.raw("ana.lopez@campus.example", fmt.Sprintf("/api/student/attendance/%d", a.ID), "image/png", testPNG(t)); !strings.Contains(body, `"state":"absent"`) || !strings.Contains(body, `"photo":true`) {
		t.Fatalf("mark: %s", body)
	}
	// A student who never came is absent too, without a mark.
	if m := r.list(a.ID)["joan.puig@campus.example"]; m.State != "absent" || !m.Marked.IsZero() {
		t.Fatalf("never came: %+v", m)
	}
}

func TestAttendanceEnded(t *testing.T) {
	r := newPollRig(t)
	r.s.practices = []string{"P1"}
	g := r.group("Class A", "ana.lopez@campus.example")
	a := r.session("Session 3", g, time.Now().Add(-2*time.Hour), 10*time.Minute, 30*time.Minute, time.Hour)
	if r.me("ana.lopez@campus.example")["attendance"] != nil {
		t.Fatal("an ended session is on")
	}
	if c, _ := r.raw("ana.lopez@campus.example", fmt.Sprintf("/api/student/attendance/%d", a.ID), "image/png", testPNG(t)); c != 409 {
		t.Fatalf("mark after the end: %d", c)
	}
	if c := r.as("ana.lopez@campus.example", "/api/student/practice", map[string]string{"practice": "P1"}); c != 204 {
		t.Fatalf("P1 after the end: %d", c)
	}
	// Before the late window ends, a student without a mark is not absent yet.
	b := r.session("Session 4", g, time.Now().Add(-time.Minute), 10*time.Minute, 30*time.Minute, time.Hour)
	if m := r.list(b.ID)["ana.lopez@campus.example"]; m.State != "" {
		t.Fatalf("waiting: %+v", m)
	}
}

func TestAttendanceCheck(t *testing.T) {
	r := newPollRig(t)
	g := r.group("Class A", "ana.lopez@campus.example")
	start := time.Now().Add(time.Hour)
	r.session("Session 1", g, start, 10*time.Minute, 30*time.Minute, time.Hour)
	for name, c := range map[string]struct {
		in   attendanceIn
		code int
	}{
		"overlap":   {attendanceIn{Name: "Other", Group: g, StartsAt: start.Add(30 * time.Minute), PresentUntil: start.Add(40 * time.Minute), LateUntil: start.Add(50 * time.Minute), EndsAt: start.Add(2 * time.Hour)}, 409},
		"all":       {attendanceIn{Name: "Other", Group: 0, StartsAt: start.Add(30 * time.Minute), PresentUntil: start.Add(40 * time.Minute), LateUntil: start.Add(50 * time.Minute), EndsAt: start.Add(2 * time.Hour)}, 409},
		"order":     {attendanceIn{Name: "Other", Group: g, StartsAt: start.Add(3 * time.Hour), PresentUntil: start.Add(5 * time.Hour), LateUntil: start.Add(4 * time.Hour), EndsAt: start.Add(6 * time.Hour)}, 400},
		"no name":   {attendanceIn{Name: " ", Group: g, StartsAt: start.Add(3 * time.Hour), PresentUntil: start.Add(4 * time.Hour), LateUntil: start.Add(4 * time.Hour), EndsAt: start.Add(5 * time.Hour)}, 400},
		"no group":  {attendanceIn{Name: "Other", Group: 999, StartsAt: start.Add(3 * time.Hour), PresentUntil: start.Add(4 * time.Hour), LateUntil: start.Add(4 * time.Hour), EndsAt: start.Add(5 * time.Hour)}, 404},
		"too long":  {attendanceIn{Name: "Other", Group: g, StartsAt: start.Add(3 * time.Hour), PresentUntil: start.Add(4 * time.Hour), LateUntil: start.Add(4 * time.Hour), EndsAt: start.Add(30 * time.Hour)}, 400},
		"other grp": {attendanceIn{Name: "Other", Group: r.group("Class B"), StartsAt: start.Add(30 * time.Minute), PresentUntil: start.Add(40 * time.Minute), LateUntil: start.Add(50 * time.Minute), EndsAt: start.Add(2 * time.Hour)}, 200},
	} {
		if code := r.admin("POST", "/api/attendance", c.in, nil); code != c.code {
			t.Errorf("%s: %d, want %d", name, code, c.code)
		}
	}
}

func TestAttendanceNotice(t *testing.T) {
	r := newPollRig(t)
	g := r.group("Class A", "ana.lopez@campus.example")
	next := r.page("ana.lopez@campus.example", "00000000-0000-4000-8000-000000000001")
	if m := next(); m != nil {
		t.Fatalf("no session yet: %+v", m)
	}
	a := r.session("Session 1", g, time.Now().Add(-time.Second), 10*time.Minute, 30*time.Minute, time.Hour)
	r.s.notifyAttendance(t.Context(), nil)
	if m := next(); m == nil || m.Type != "attendance" {
		t.Fatalf("notice: %+v", m)
	}
	r.s.notifyAttendance(t.Context(), nil) // once for each page
	if m := next(); m != nil {
		t.Fatalf("second notice: %+v", m)
	}
	// A page that connects during the session gets it at once; none after the mark.
	next2 := r.page("ana.lopez@campus.example", "00000000-0000-4000-8000-000000000002")
	if m := next2(); m == nil || m.Type != "attendance" {
		t.Fatalf("on connect: %+v", m)
	}
	r.raw("ana.lopez@campus.example", fmt.Sprintf("/api/student/attendance/%d", a.ID), "image/png", testPNG(t))
	next3 := r.page("ana.lopez@campus.example", "00000000-0000-4000-8000-000000000003")
	if m := next3(); m != nil {
		t.Fatalf("after the mark: %+v", m)
	}
}

func TestAttendancePhotoRetention(t *testing.T) {
	r := newPollRig(t)
	g := r.group("Class A", "ana.lopez@campus.example", "joan.puig@campus.example", "marta.vila@campus.example")
	a := r.session("Session 1", g, time.Now().Add(-time.Minute), 10*time.Minute, 30*time.Minute, time.Hour)
	if h := r.me("ana.lopez@campus.example")["attendance"].(map[string]any)["photoHours"]; h != float64(48) {
		t.Fatalf("photoHours: %v", h)
	}
	path := fmt.Sprintf("/api/student/attendance/%d", a.ID)
	for _, e := range []string{"ana.lopez@campus.example", "joan.puig@campus.example", "marta.vila@campus.example"} {
		r.raw(e, path, "image/png", testPNG(t))
	}
	// One student confirmed: that photo goes, the mark stays.
	var out map[string]int
	if c := r.admin("POST", fmt.Sprintf("/api/attendance/%d/verify", a.ID), map[string]any{"emails": []string{"ana.lopez@campus.example"}}, &out); c != 200 || out["verified"] != 1 {
		t.Fatalf("verify one: %d %v", c, out)
	}
	l := r.list(a.ID)
	if m := l["ana.lopez@campus.example"]; m.Photo || m.PhotoGone != "verified" || m.VerifiedBy != "daniel.reyes" || m.State != "present" {
		t.Fatalf("after verify: %+v", m)
	}
	if !l["joan.puig@campus.example"].Photo {
		t.Fatal("another photo went")
	}
	// An old photo expires; a new one stays.
	if _, err := r.s.store.db.Exec(`UPDATE attendance_photo SET taken_at = ? WHERE email = ?`, ts(time.Now().Add(-49*time.Hour)), "joan.puig@campus.example"); err != nil {
		t.Fatal(err)
	}
	if n, err := r.s.store.ExpirePhotos(t.Context(), time.Now().Add(-48*time.Hour)); err != nil || n != 1 {
		t.Fatalf("expire: %d %v", n, err)
	}
	l = r.list(a.ID)
	if m := l["joan.puig@campus.example"]; m.Photo || m.PhotoGone != "expired" {
		t.Fatalf("expired: %+v", m)
	}
	if !l["marta.vila@campus.example"].Photo {
		t.Fatal("a new photo expired")
	}
	// No emails: every photo that is left.
	if c := r.admin("POST", fmt.Sprintf("/api/attendance/%d/verify", a.ID), map[string]any{}, &out); c != 200 || out["verified"] != 1 {
		t.Fatalf("verify all: %d %v", c, out)
	}
	var n int
	_ = r.s.store.db.QueryRow(`SELECT count(*) FROM attendance_photo`).Scan(&n)
	if n != 0 {
		t.Fatalf("%d photos left", n)
	}
}

func TestAttendanceRetake(t *testing.T) {
	r := newPollRig(t)
	g := r.group("Class A", "ana.lopez@campus.example", "joan.puig@campus.example", "marta.vila@campus.example")
	a := r.session("Session 1", g, time.Now().Add(-time.Minute), 10*time.Minute, 30*time.Minute, time.Hour)
	path := fmt.Sprintf("/api/student/attendance/%d", a.ID)
	r.raw("ana.lopez@campus.example", path, "image/png", testPNG(t))
	r.raw("joan.puig@campus.example", path+"?nophoto=1", "", nil)
	r.admin("POST", fmt.Sprintf("/api/attendance/%d/verify", a.ID), map[string]any{"emails": []string{"ana.lopez@campus.example"}}, nil)
	next := r.page("ana.lopez@campus.example", "00000000-0000-4000-8000-000000000001")
	if m := next(); m != nil {
		t.Fatalf("marked: %+v", m)
	}

	// One student: the photo state starts again, the mark stays, the page gets the notice.
	var out map[string]int
	if c := r.admin("POST", fmt.Sprintf("/api/attendance/%d/retake", a.ID), map[string]any{"emails": []string{"ana.lopez@campus.example", "marta.vila@campus.example"}}, &out); c != 200 || out["asked"] != 1 {
		t.Fatalf("retake: %d %v", c, out)
	}
	if m := next(); m == nil || m.Type != "attendance" {
		t.Fatalf("notice: %+v", m)
	}
	m := r.list(a.ID)["ana.lopez@campus.example"]
	if m.RetakeBy != "daniel.reyes" || m.VerifiedBy != "" || m.PhotoGone != "" || m.State != "present" {
		t.Fatalf("after retake: %+v", m)
	}
	if mark := r.me("ana.lopez@campus.example")["attendance"].(map[string]any)["mark"].(map[string]any); mark["retake"] != true {
		t.Fatalf("me: %v", mark)
	}
	// No camera: the request stays.
	if _, body := r.raw("ana.lopez@campus.example", path+"?nophoto=1", "", nil); !strings.Contains(body, `"retake":true`) {
		t.Fatalf("nophoto: %s", body)
	}
	// The new photo ends it; the state and the time of the mark stay.
	if _, body := r.raw("ana.lopez@campus.example", path, "image/png", testPNG(t)); !strings.Contains(body, `"retake":false`) || !strings.Contains(body, `"photo":true`) {
		t.Fatalf("new photo: %s", body)
	}
	if m2 := r.list(a.ID)["ana.lopez@campus.example"]; !m2.Photo || m2.State != "present" || !m2.Marked.Equal(m.Marked) {
		t.Fatalf("after the new photo: %+v", m2)
	}
	// A photo without a request changes nothing.
	r.raw("joan.puig@campus.example", path, "image/png", testPNG(t))
	if r.list(a.ID)["joan.puig@campus.example"].Photo {
		t.Fatal("a photo without a request")
	}

	// The whole class: everyone with a mark of their own.
	if c := r.admin("POST", fmt.Sprintf("/api/attendance/%d/retake", a.ID), map[string]any{}, &out); c != 200 || out["asked"] != 2 {
		t.Fatalf("retake all: %d %v", c, out)
	}
	// The new photo's own time counts for the expiry, not the mark's.
	r.raw("joan.puig@campus.example", path, "image/png", testPNG(t))
	if _, err := r.s.store.db.Exec(`UPDATE attendance_mark SET marked_at = ?`, ts(time.Now().Add(-49*time.Hour))); err != nil {
		t.Fatal(err)
	}
	if n, err := r.s.store.ExpirePhotos(t.Context(), time.Now().Add(-48*time.Hour)); err != nil || n != 0 {
		t.Fatalf("expire: %d %v", n, err)
	}

	// Not after the end.
	b := r.session("Session 0", r.group("Class B", "marc.soler@campus.example"), time.Now().Add(-3*time.Hour), 10*time.Minute, 30*time.Minute, time.Hour)
	if c := r.admin("POST", fmt.Sprintf("/api/attendance/%d/retake", b.ID), map[string]any{}, nil); c != 409 {
		t.Fatalf("retake after the end: %d", c)
	}
}

func TestAttendanceBatchState(t *testing.T) {
	r := newPollRig(t)
	g := r.group("Class A", "ana.lopez@campus.example", "joan.puig@campus.example")
	a := r.session("Session 1", g, time.Now().Add(-time.Minute), 10*time.Minute, 30*time.Minute, time.Hour)
	var out map[string]int
	if c := r.admin("POST", fmt.Sprintf("/api/attendance/%d/marks", a.ID), map[string]any{"emails": []string{"ana.lopez@campus.example", "Joan.Puig@campus.example"}, "state": "excused"}, &out); c != 200 || out["changed"] != 2 {
		t.Fatalf("batch: %d %v", c, out)
	}
	l := r.list(a.ID)
	if l["ana.lopez@campus.example"].State != "excused" || l["joan.puig@campus.example"].State != "excused" || l["joan.puig@campus.example"].ChangedBy != "daniel.reyes" {
		t.Fatalf("list: %+v", l)
	}
	for name, body := range map[string]any{
		"no emails": map[string]any{"state": "late"},
		"bad state": map[string]any{"emails": []string{"ana.lopez@campus.example"}, "state": "gone"},
		"bad email": map[string]any{"emails": []string{"nobody"}, "state": "late"},
	} {
		if c := r.admin("POST", fmt.Sprintf("/api/attendance/%d/marks", a.ID), body, nil); c != 400 {
			t.Errorf("%s: %d", name, c)
		}
	}
}
