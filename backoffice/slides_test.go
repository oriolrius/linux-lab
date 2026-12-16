// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"io"
	"net/http"
	"testing"
	"time"
)

func (r *pollRig) withSlides() *pollRig {
	r.t.Helper()
	sl, err := NewSlides(r.t.TempDir(), r.s.store)
	if err != nil {
		r.t.Fatal(err)
	}
	r.s.slides = sl
	return r
}

func (r *pollRig) upload(id string, files map[string]string) int {
	r.t.Helper()
	type file struct {
		Path string `json:"path"`
		Data []byte `json:"data"`
	}
	var l []file
	for p, d := range files {
		l = append(l, file{p, []byte(d)})
	}
	var b bytes.Buffer
	z := gzip.NewWriter(&b)
	_ = json.NewEncoder(z).Encode(map[string]any{"files": l})
	_ = z.Close()
	req, _ := http.NewRequest("PUT", r.ui.URL+"/api/deck/slides/"+id+"/files", &b)
	req.Header.Set("X-Deck-Token", testDeckToken)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		r.t.Fatal(err)
	}
	res.Body.Close()
	return res.StatusCode
}

func (r *pollRig) get(email, path string) (int, string, http.Header) {
	r.t.Helper()
	req, _ := http.NewRequest("GET", r.student.URL+path, nil)
	req.Header.Set("X-Forwarded-Email", email)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		r.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(b), res.Header
}

func TestSlidesFlow(t *testing.T) {
	r := newPollRig(t).withSlides()
	const ana, eve = "ana@campus.example", "eve@campus.example"
	g := r.group("Monday", ana)
	anaPage, evePage := r.page(ana, "tab-ana-1"), r.page(eve, "tab-eve-1")

	var nb struct{ ID, Base string }
	if c := r.deck("POST", "/api/deck/slides", map[string]string{"deck": "Kubernetes"}, &nb); c != 200 || nb.Base != slidesBase+nb.ID+"/" {
		t.Fatalf("new: %d %+v", c, nb)
	}
	if c := r.deck("POST", "/api/deck/slides/"+nb.ID+"/start", map[string]int64{"group": g}, nil); c != 409 {
		t.Fatalf("a start without files: %d", c)
	}
	if c := r.upload(nb.ID, map[string]string{"../x": "no"}); c != 400 {
		t.Fatalf("a bad path: %d", c)
	}
	if c := r.upload(nb.ID, map[string]string{"a.js": "x"}); c != 400 {
		t.Fatalf("no index.html: %d", c)
	}
	if c := r.upload(nb.ID, map[string]string{"index.html": "<p>deck", "assets/a.js": "go()"}); c != 204 {
		t.Fatalf("upload: %d", c)
	}
	if c, _, _ := r.get(ana, "/api/student/slides/"+nb.ID+"/"); c != 410 {
		t.Fatalf("before the start: %d", c)
	}
	if c := r.deck("POST", "/api/deck/slides/"+nb.ID+"/start", map[string]int64{"group": g, "page": 3}, nil); c != 200 {
		t.Fatalf("start: %d", c)
	}
	m := anaPage()
	if m == nil || m.Type != "slides" || m.Slides.ID != nb.ID || m.Slides.Page != 3 || m.Slides.URL != nb.Base || m.Slides.Deck != "Kubernetes" {
		t.Fatalf("ana: %+v", m)
	}
	if m := evePage(); m != nil {
		t.Fatalf("eve is not in the group: %+v", m)
	}

	// Only the group's students get the files.
	c, body, h := r.get(ana, "/api/student/slides/"+nb.ID+"/")
	if c != 200 || body != "<p>deck" || h.Get("Cross-Origin-Embedder-Policy") != "credentialless" {
		t.Fatalf("index: %d %q %v", c, body, h)
	}
	if c, body, _ := r.get(ana, "/api/student/slides/"+nb.ID+"/assets/a.js"); c != 200 || body != "go()" {
		t.Fatalf("asset: %d %q", c, body)
	}
	if c, _, _ := r.get(eve, "/api/student/slides/"+nb.ID+"/"); c != 404 {
		t.Fatalf("eve: %d", c)
	}

	if c := r.deck("POST", "/api/deck/slides/"+nb.ID+"/goto", map[string]int{"page": 4, "clicks": 2}, nil); c != 204 {
		t.Fatalf("goto: %d", c)
	}
	if m := anaPage(); m == nil || m.Type != "slides" || m.Slides.Page != 4 || m.Slides.Clicks != 2 {
		t.Fatalf("ana goto: %+v", m)
	}
	var st struct {
		Broadcast Broadcast
		Online    int
	}
	if c := r.deck("GET", "/api/deck/slides/"+nb.ID, nil, &st); c != 200 || !st.Broadcast.Live || st.Online != 1 || st.Broadcast.Group != "Monday" {
		t.Fatalf("state: %d %+v", c, st)
	}

	// A page that connects during the broadcast gets it.
	if m := r.page(ana, "tab-ana-2")(); m == nil || m.Type != "slides" || m.Slides.Page != 4 {
		t.Fatalf("a new page: %+v", m)
	}

	// A second broadcast of the deck stops the first.
	var nb2 struct{ ID string }
	r.deck("POST", "/api/deck/slides", map[string]string{"deck": "Kubernetes"}, &nb2)
	r.upload(nb2.ID, map[string]string{"index.html": "two"})
	if c := r.deck("POST", "/api/deck/slides/"+nb2.ID+"/start", map[string]int64{"group": 0}, nil); c != 200 {
		t.Fatalf("start 2: %d", c)
	}
	got := map[string]bool{}
	for m := anaPage(); m != nil; m = anaPage() {
		got[m.Type+":"+m.Slides.ID] = true
	}
	if !got["slidesEnd:"+nb.ID] || !got["slides:"+nb2.ID] {
		t.Fatalf("ana after the second start: %v", got)
	}
	if c, _, _ := r.get(ana, "/api/student/slides/"+nb.ID+"/"); c != 410 {
		t.Fatalf("the first after its end: %d", c)
	}
	if c, body, _ := r.get(eve, "/api/student/slides/"+nb2.ID+"/index.html"); c != 200 || body != "two" {
		t.Fatalf("group 0 is everyone: %d %q", c, body)
	}

	// The instructors' page gets the build of a live broadcast too (the preview of Now).
	if c := r.admin("GET", "/api/student/slides/"+nb2.ID+"/index.html", nil, nil); c != 200 {
		t.Fatalf("preview: %d", c)
	}
	req, _ := http.NewRequest("GET", r.ui.URL+"/api/student/slides/"+nb2.ID+"/index.html", nil)
	req.Header.Set("X-Forwarded-Preferred-Username", "daniel.reyes")
	if res, err := http.DefaultClient.Do(req); err != nil || res.StatusCode != 200 || res.Header.Get("X-Frame-Options") != "SAMEORIGIN" {
		t.Fatalf("the preview cannot be framed: %v %v", err, res.Header)
	} else {
		res.Body.Close()
	}
	if c := r.admin("GET", "/api/student/slides/"+nb2.ID+"/../x", nil, nil); c == 200 {
		t.Fatalf("preview outside the build: %d", c)
	}
	if c := r.deck("POST", "/api/deck/slides/"+nb2.ID+"/stop", nil, nil); c != 204 {
		t.Fatalf("stop: %d", c)
	}
	if c := r.admin("GET", "/api/student/slides/"+nb2.ID+"/index.html", nil, nil); c != 410 {
		t.Fatalf("preview after the end: %d", c)
	}
	if m := evePage(); m == nil || m.Type != "slides" {
		t.Fatalf("eve start: %+v", m)
	}
	if m := evePage(); m == nil || m.Type != "slidesEnd" || m.Slides.ID != nb2.ID {
		t.Fatalf("eve end: %+v", m)
	}
	if c := r.deck("POST", "/api/deck/slides/"+nb2.ID+"/goto", map[string]int{"page": 1}, nil); c != 404 {
		t.Fatalf("goto after the end: %d", c)
	}
	if c, _, _ := r.get(ana, "/api/student/slides/"+nb2.ID+"/"); c != 410 {
		t.Fatalf("files after the end: %d", c)
	}
}

func TestSlidesViewersAndRestart(t *testing.T) {
	r := newPollRig(t).withSlides()
	const ana, ben, eve = "ana@campus.example", "ben@campus.example", "eve@campus.example"
	g := r.group("Monday", ana, ben)
	anaPage := r.page(ana, "tab-ana-1")
	r.page(eve, "tab-eve-1")
	var nb struct{ ID string }
	r.deck("POST", "/api/deck/slides", map[string]string{"deck": "Linux"}, &nb)
	r.upload(nb.ID, map[string]string{"index.html": "x"})
	if c := r.deck("POST", "/api/deck/slides/"+nb.ID+"/start", map[string]int64{"group": g}, nil); c != 200 {
		t.Fatalf("start: %d", c)
	}
	anaPage()
	view := func(email, tab string, on bool) int {
		return r.as(email, "/api/student/slides/"+nb.ID+"/view", map[string]any{"tab": tab, "on": on})
	}
	if c := view(eve, "tab-eve-1", true); c != 404 {
		t.Fatalf("eve is not in the group: %d", c)
	}
	if c := view(ana, "bad tab", true); c != 400 {
		t.Fatalf("a bad tab: %d", c)
	}
	if c := view(ana, "tab-ana-1", true); c != 204 {
		t.Fatalf("view: %d", c)
	}
	type page struct {
		Live []struct {
			Broadcast
			Students []SlideStudent
		}
		Ended []Broadcast
	}
	states := func() map[string]string {
		t.Helper()
		var p page
		if c := r.admin("GET", "/api/slides", nil, &p); c != 200 || len(p.Live) != 1 {
			t.Fatalf("admin: %d %+v", c, p)
		}
		out := map[string]string{}
		for _, s := range p.Live[0].Students {
			out[s.Email] = s.State
		}
		return out
	}
	if got := states(); got[ana] != "watching" || got[ben] != "offline" || len(got) != 2 {
		t.Fatalf("states: %v", got)
	}
	var st struct{ Online, Watching int }
	if r.deck("GET", "/api/deck/slides/"+nb.ID, nil, &st); st.Online != 1 || st.Watching != 1 {
		t.Fatalf("deck counts: %+v", st)
	}
	view(ana, "tab-ana-1", false)
	if got := states(); got[ana] != "online" {
		t.Fatalf("after off: %v", got)
	}
	view(ana, "tab-ana-1", true)

	// The tab's page goes away: it watches no more.
	r.s.ctl.mu.Lock()
	p := r.s.ctl.pages[ctlKey(ana, "tab-ana-1")]
	r.s.ctl.mu.Unlock()
	p.c.CloseNow()
	for i := 0; i < 100 && states()[ana] == "watching"; i++ {
		time.Sleep(10 * time.Millisecond)
	}
	if got := states(); got[ana] != "offline" {
		t.Fatalf("after the page closed: %v", got)
	}

	// A restart keeps the live broadcast, with its slide and files.
	r.deck("POST", "/api/deck/slides/"+nb.ID+"/goto", map[string]int{"page": 5, "clicks": 1}, nil)
	again, err := NewSlides(r.s.slides.dir, r.s.store)
	if err != nil {
		t.Fatal(err)
	}
	r.s.slides = again
	if b, ok := again.get(nb.ID); !ok || !b.Live || b.Page != 5 || b.Clicks != 1 || b.Peak != 1 {
		t.Fatalf("after a restart: %+v", b)
	}
	if c, body, _ := r.get(ana, "/api/student/slides/"+nb.ID+"/"); c != 200 || body != "x" {
		t.Fatalf("files after a restart: %d", c)
	}

	// The instructor stops it from the backoffice: it moves to the ended ones.
	if c := r.admin("POST", "/api/slides/"+nb.ID+"/stop", nil, nil); c != 204 {
		t.Fatalf("stop: %d", c)
	}
	var pg page
	r.admin("GET", "/api/slides", nil, &pg)
	if len(pg.Live) != 0 || len(pg.Ended) != 1 || pg.Ended[0].Ended == nil || pg.Ended[0].Peak != 1 || pg.Ended[0].Group != "Monday" {
		t.Fatalf("after the stop: %+v", pg)
	}
	if c := r.admin("DELETE", "/api/slides/"+nb.ID, nil, nil); c != 204 {
		t.Fatalf("delete: %d", c)
	}
	r.admin("GET", "/api/slides", nil, &pg)
	if len(pg.Ended) != 0 {
		t.Fatalf("after the delete: %+v", pg.Ended)
	}
}
