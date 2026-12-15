// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
)

const testDeckToken = "a-token-of-a-test-with-32-letters"

type pollRig struct {
	t           *testing.T
	s           *server
	student, ui *httptest.Server
}

func newPollRig(t *testing.T) *pollRig {
	s := &server{presence: NewPresence(time.Minute), allowed: map[string]bool{"daniel.reyes": true}, store: testStore(t),
		producers: map[int64]int{}, ctl: NewControl(nil), deckToken: testDeckToken}
	r := &pollRig{t: t, s: s, student: httptest.NewServer(s.presenceHandler()), ui: httptest.NewServer(s.uiHandler())}
	t.Cleanup(func() { r.student.Close(); r.ui.Close() })
	return r
}

func (r *pollRig) call(base, method, path, hdr, val string, body, out any) int {
	r.t.Helper()
	b, _ := json.Marshal(body)
	req, _ := http.NewRequest(method, base+path, bytes.NewReader(b))
	req.Header.Set(hdr, val)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		r.t.Fatal(err)
	}
	defer res.Body.Close()
	if out != nil && res.StatusCode == 200 {
		if err := json.NewDecoder(res.Body).Decode(out); err != nil {
			r.t.Fatal(err)
		}
	}
	return res.StatusCode
}
func (r *pollRig) deck(method, path string, body, out any) int {
	r.t.Helper()
	return r.call(r.ui.URL, method, path, "X-Deck-Token", testDeckToken, body, out)
}
func (r *pollRig) admin(method, path string, body, out any) int {
	r.t.Helper()
	return r.call(r.ui.URL, method, path, "X-Forwarded-Preferred-Username", "daniel.reyes", body, out)
}
func (r *pollRig) as(email, path string, body any) int {
	r.t.Helper()
	return r.call(r.student.URL, "POST", path, "X-Forwarded-Email", email, body, nil)
}

// page connects a student's page; next reads a message, or fails after a second.
func (r *pollRig) page(email, tab string) (next func() *ctlMsg) {
	r.t.Helper()
	c, _, err := websocket.Dial(context.Background(), "ws"+strings.TrimPrefix(r.student.URL, "http")+"/api/student/control/ws?tab="+tab,
		&websocket.DialOptions{HTTPHeader: http.Header{"X-Forwarded-Email": {email}}})
	if err != nil {
		r.t.Fatal(err)
	}
	r.t.Cleanup(func() { c.CloseNow() })
	for r.s.ctl.page(ctlKey(strings.ToLower(email), tab)) == nil {
		time.Sleep(5 * time.Millisecond)
	}
	msgs := make(chan ctlMsg, 10)
	go func() {
		for {
			_, b, err := c.Read(context.Background())
			if err != nil {
				return
			}
			var m ctlMsg
			_ = json.Unmarshal(b, &m)
			msgs <- m
		}
	}()
	return func() *ctlMsg {
		select {
		case m := <-msgs:
			return &m
		case <-time.After(300 * time.Millisecond):
			return nil
		}
	}
}

func (r *pollRig) group(name string, emails ...string) int64 {
	r.t.Helper()
	var g Group
	if c := r.admin("POST", "/api/groups", map[string]string{"name": name}, &g); c != 200 {
		r.t.Fatalf("group: %d", c)
	}
	var l []newStudent
	for _, e := range emails {
		l = append(l, newStudent{Email: e})
	}
	if len(l) == 0 {
		return g.ID
	}
	if c := r.admin("POST", fmt.Sprintf("/api/groups/%d/members", g.ID), map[string]any{"students": l}, nil); c != 204 {
		r.t.Fatalf("members: %d", c)
	}
	return g.ID
}

func (r *pollRig) open(group int64, in pollIn) Poll {
	r.t.Helper()
	in.Group = group
	if in.Deck == "" {
		in.Deck = "deck"
	}
	if in.Key == "" {
		in.Key = "k"
	}
	if in.Question == "" {
		in.Question = "Which one?"
	}
	if in.Answers == nil {
		in.Answers = []PollAnswer{{Text: "A"}, {Text: "B", HTML: "<b>B</b>"}, {Text: "C"}}
	}
	var out struct{ Poll Poll }
	if c := r.deck("POST", "/api/deck/polls", in, &out); c != 200 {
		r.t.Fatalf("open: %d", c)
	}
	return out.Poll
}

func (r *pollRig) last() Poll {
	r.t.Helper()
	var out struct{ Poll Poll }
	if c := r.deck("GET", "/api/deck/polls?deck=deck&key=k", nil, &out); c != 200 {
		r.t.Fatalf("last: %d", c)
	}
	return out.Poll
}

func TestPollFlow(t *testing.T) {
	r := newPollRig(t)
	const ana, ben, eve = "ana@campus.example", "ben@campus.example", "eve@campus.example"
	g := r.group("Monday", ana, "Ben@Campus.Example")
	anaPage, evePage := r.page(ana, "tab-ana-1"), r.page(eve, "tab-eve-1")

	p := r.open(g, pollIn{Correct: []int{1}})
	m := anaPage()
	if m == nil || m.Type != "poll" || m.Poll.ID != p.ID || len(m.Poll.Answers) != 3 || m.Poll.Answers[1].HTML != "<b>B</b>" {
		t.Fatalf("ana: %+v", m)
	}
	if m.Poll.Correct != nil {
		t.Fatal("the correct answer went out with the question")
	}
	if m := evePage(); m != nil {
		t.Fatalf("eve is not in the group: %+v", m)
	}
	benPage := r.page(ben, "tab-ben-1") // connects after the launch
	if m := benPage(); m == nil || m.Type != "poll" {
		t.Fatalf("ben: %+v", m)
	}

	seen, answer := fmt.Sprintf("/api/student/polls/%d/seen", p.ID), fmt.Sprintf("/api/student/polls/%d/answer", p.ID)
	one := func(i ...int) any { return map[string]any{"answers": i} }
	for _, c := range []struct {
		email, path string
		body        any
		want        int
	}{
		{ana, seen, nil, 204}, {ana, seen, nil, 204}, {ben, seen, nil, 204}, {eve, seen, nil, 404}, {"", seen, nil, 401},
		{ana, answer, one(3), 400}, {ana, answer, one(-1), 400}, {ana, answer, one(), 400}, {ana, answer, one(0, 1), 400},
		{eve, answer, one(0), 404},
		{ana, answer, one(1), 204}, {ana, answer, one(2), 409}, {"ANA@campus.example", answer, one(2), 409},
	} {
		if got := r.as(c.email, c.path, c.body); got != c.want {
			t.Errorf("%s %s %v: %d, want %d", c.email, c.path, c.body, got, c.want)
		}
	}
	if l := r.last(); l.Sent != 2 || l.Answered != 1 || !reflect.DeepEqual(l.Counts, []int{0, 1, 0}) || l.Closed != nil || l.Group != "Monday" {
		t.Fatalf("live: %+v", l)
	}

	// A page that connects again gets the poll only when its student did not answer.
	if m := r.page(ana, "tab-ana-2")(); m != nil {
		t.Fatalf("ana answered: %+v", m)
	}

	if c := r.deck("POST", fmt.Sprintf("/api/deck/polls/%d/close", p.ID), nil, nil); c != 204 {
		t.Fatalf("close: %d", c)
	}
	if m := benPage(); m == nil || m.Type != "pollClosed" || m.Poll.ID != p.ID || !reflect.DeepEqual(m.Poll.Correct, []int{1}) {
		t.Fatalf("closed: %+v", m)
	}
	if got := r.as(ben, answer, one(0)); got != 410 {
		t.Errorf("answer after the close: %d", got)
	}
	if l := r.last(); l.Sent != 2 || l.Answered != 1 || !reflect.DeepEqual(l.Counts, []int{0, 1, 0}) || l.Closed == nil {
		t.Fatalf("after the close: %+v", l)
	}
}

// No row joins a student and an answer, and after the close nothing names who took part.
func TestPollIsAnonymous(t *testing.T) {
	dir := t.TempDir()
	st, err := OpenStore(filepath.Join(dir, "a.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.db.Close()
	ctx := context.Background()
	p := &Poll{Deck: "d", Key: "k", Question: "q", Answers: []PollAnswer{{Text: "A"}, {Text: "B"}}, Correct: []int{}, Opened: time.Now()}
	if err := st.AddPoll(ctx, p); err != nil {
		t.Fatal(err)
	}
	const email = "zoe-the-student@campus.example"
	if err := st.AnswerPoll(ctx, p.ID, email, []int{1}); err != nil {
		t.Fatal(err)
	}
	var secret []byte
	if err := st.db.QueryRow(`SELECT secret FROM poll WHERE id = ?`, p.ID).Scan(&secret); err != nil || len(secret) != 32 {
		t.Fatalf("secret: %d bytes, %v", len(secret), err)
	}
	person := pollPerson(secret, email)
	if _, err := st.ClosePoll(ctx, p.ID); err != nil {
		t.Fatal(err)
	}
	var rows int
	var gone bool
	if err := st.db.QueryRow(`SELECT (SELECT count(*) FROM poll_person), secret IS NULL FROM poll`).Scan(&rows, &gone); err != nil || rows != 0 || !gone {
		t.Fatalf("after the close: %d people, key gone %v, %v", rows, gone, err)
	}
	if _, err := st.db.Exec(`PRAGMA wal_checkpoint(TRUNCATE)`); err != nil {
		t.Fatal(err)
	}
	files, _ := filepath.Glob(filepath.Join(dir, "a.db*"))
	for _, f := range files {
		b, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		for name, x := range map[string][]byte{"email": []byte(email), "key": secret, "HMAC": person} {
			if bytes.Contains(b, x) {
				t.Errorf("%s holds the %s", filepath.Base(f), name)
			}
		}
	}
}

func TestPollMultipleAndConcurrent(t *testing.T) {
	r := newPollRig(t)
	p := r.open(0, pollIn{Multiple: true})
	path := fmt.Sprintf("/api/student/polls/%d/answer", p.ID)
	if c := r.as("ana@campus.example", path, map[string]any{"answers": []int{0, 0}}); c != 400 {
		t.Errorf("the same answer twice: %d", c)
	}
	// 20 students, each one sends twice at the same time: one counts.
	var wg sync.WaitGroup
	var mu sync.Mutex
	codes := map[int]int{}
	for i := range 40 {
		wg.Go(func() {
			c := r.as(fmt.Sprintf("s%d@campus.example", i/2), path, map[string]any{"answers": []int{0, 2}})
			mu.Lock()
			codes[c]++
			mu.Unlock()
		})
	}
	wg.Wait()
	if codes[204] != 20 || codes[409] != 20 {
		t.Errorf("codes: %v", codes)
	}
	if l := r.last(); l.Answered != 20 || l.Sent != 20 || !reflect.DeepEqual(l.Counts, []int{20, 0, 20}) {
		t.Errorf("totals: %+v", l)
	}
}

func TestPollLaunchClosesTheDecksOpenPoll(t *testing.T) {
	r := newPollRig(t)
	a, other := r.open(0, pollIn{Key: "a"}), r.open(0, pollIn{Deck: "other"})
	b := r.open(0, pollIn{Key: "b"})
	open, err := r.s.store.OpenPolls(context.Background())
	if err != nil || len(open) != 2 || open[0].ID != other.ID || open[1].ID != b.ID {
		t.Fatalf("open: %+v %v (a is %d)", open, err, a.ID)
	}
}

func TestDeckAPIRefuses(t *testing.T) {
	r := newPollRig(t)
	for _, h := range [][2]string{{"X-Deck-Token", "wrong"}, {"X-Deck-Token", ""}, {"X-Forwarded-Preferred-Username", "daniel.reyes"}} {
		if c := r.call(r.ui.URL, "GET", "/api/deck/groups", h[0], h[1], nil, nil); c != 401 {
			t.Errorf("%v: %d", h, c)
		}
	}
	// The token opens /api/deck/ only.
	if c := r.deck("GET", "/api/polls", nil, nil); c != 403 {
		t.Errorf("the token on the admin API: %d", c)
	}
	two := []PollAnswer{{Text: "A"}, {Text: "B"}}
	for name, in := range map[string]pollIn{
		"no key":      {Deck: "d", Question: "q", Answers: two},
		"no question": {Deck: "d", Key: "k", Question: " ", Answers: two},
		"one answer":  {Deck: "d", Key: "k", Question: "q", Answers: two[:1]},
		"bad correct": {Deck: "d", Key: "k", Question: "q", Answers: two, Correct: []int{2}},
	} {
		if c := r.deck("POST", "/api/deck/polls", in, nil); c != 400 {
			t.Errorf("%s: %d", name, c)
		}
	}
	if c := r.deck("POST", "/api/deck/polls", pollIn{Deck: "d", Key: "k", Question: "q", Answers: two, Group: 99}, nil); c != 404 {
		t.Errorf("no group: %d", c)
	}
	r.s.deckToken = ""
	if c := r.call(r.ui.URL, "GET", "/api/deck/groups", "X-Deck-Token", "", nil, nil); c != 404 {
		t.Errorf("polls off: %d", c)
	}
}

func TestGroups(t *testing.T) {
	r := newPollRig(t)
	g := r.group("DevOps", "ana@campus.example", "ben@campus.example")
	if c := r.admin("POST", "/api/groups", map[string]string{"name": "devops"}, nil); c != 409 {
		t.Errorf("same name: %d", c)
	}
	for _, bad := range []string{"", "ana", "a b@campus.example", "Ana <ana@campus.example>", "x|y@campus.example"} {
		if c := r.admin("POST", fmt.Sprintf("/api/groups/%d/members", g), map[string]any{"students": []newStudent{{Email: bad}}}, nil); c != 400 {
			t.Errorf("email %q: %d", bad, c)
		}
	}
	if err := r.s.store.Add(context.Background(), Choice{Email: "ben@campus.example", Name: "Ben", Practice: "P1", At: time.Now()}); err != nil {
		t.Fatal(err)
	}
	get := func() (out struct {
		Groups   []Group
		Students []RosterStudent
	}) {
		if c := r.admin("GET", "/api/groups", nil, &out); c != 200 {
			t.Fatalf("groups: %d", c)
		}
		return out
	}
	want := []RosterStudent{{Email: "ana@campus.example", Added: true}, {Email: "ben@campus.example", Name: "Ben"}}
	if l := get(); !reflect.DeepEqual(l.Students, want) || len(l.Groups[0].Members) != 2 {
		t.Errorf("list: %+v", l)
	}

	// A student who joins the group while its poll is open gets it.
	next := r.page("cleo@campus.example", "tab-cleo-1")
	p := r.open(g, pollIn{})
	if m := next(); m != nil {
		t.Fatalf("not a member yet: %+v", m)
	}
	r.admin("POST", fmt.Sprintf("/api/groups/%d/members", g), map[string]any{"students": []newStudent{{Email: "cleo@campus.example"}}}, nil)
	if m := next(); m == nil || m.Poll == nil || m.Poll.ID != p.ID {
		t.Fatalf("new member: %+v", m)
	}

	if c := r.admin("DELETE", "/api/roster/ana@campus.example", nil, nil); c != 204 {
		t.Errorf("roster: %d", c)
	}
	if l := get(); len(l.Groups[0].Members) != 2 {
		t.Errorf("after the delete: %+v", l.Groups)
	}
	if c := r.admin("DELETE", fmt.Sprintf("/api/groups/%d", g), nil, nil); c != 204 {
		t.Errorf("delete: %d", c)
	}
	if open, _ := r.s.store.OpenPolls(context.Background()); len(open) != 0 || len(get().Groups) != 0 {
		t.Errorf("a deleted group leaves %d open polls", len(open))
	}
	if c := r.admin("PUT", fmt.Sprintf("/api/groups/%d", g), map[string]string{"name": "x"}, nil); c != 404 {
		t.Errorf("rename a deleted group: %d", c)
	}
}

func TestGroupsManage(t *testing.T) {
	r := newPollRig(t)
	get := func() (out struct {
		Groups   []Group
		Students []RosterStudent
	}) {
		if c := r.admin("GET", "/api/groups", nil, &out); c != 200 {
			t.Fatalf("groups: %d", c)
		}
		return out
	}
	members := func(id int64) []string {
		for _, g := range get().Groups {
			if g.ID == id {
				return g.Members
			}
		}
		return nil
	}
	name := func(email string) string {
		for _, s := range get().Students {
			if s.Email == email {
				return s.Name
			}
		}
		return "?"
	}

	// An import makes the group and its students in one step, or nothing.
	var a Group
	in := map[string]any{"name": "Class A", "students": []newStudent{{Email: "Ana@Campus.example", Name: "Ana"}, {Email: "ben@campus.example"}}}
	if c := r.admin("POST", "/api/groups", in, &a); c != 200 || !reflect.DeepEqual(a.Members, []string{"ana@campus.example", "ben@campus.example"}) {
		t.Fatalf("import: %d %+v", c, a)
	}
	bad := map[string]any{"name": "Class B", "students": []newStudent{{Email: "cleo@campus.example"}, {Email: "nope"}}}
	if c := r.admin("POST", "/api/groups", bad, nil); c != 400 || len(get().Groups) != 1 {
		t.Fatalf("a bad import: %d, %d groups", c, len(get().Groups))
	}
	b := r.group("Class B")

	// Copy keeps the students in both groups; move takes them out of the first.
	if c := r.admin("POST", fmt.Sprintf("/api/groups/%d/move", a.ID), map[string]any{"emails": []string{"ana@campus.example"}, "to": b, "copy": true}, nil); c != 204 {
		t.Fatalf("copy: %d", c)
	}
	if len(members(a.ID)) != 2 || len(members(b)) != 1 {
		t.Errorf("after the copy: %v %v", members(a.ID), members(b))
	}
	if c := r.admin("POST", fmt.Sprintf("/api/groups/%d/move", a.ID), map[string]any{"emails": []string{"ANA@campus.example", "ben@campus.example"}, "to": b}, nil); c != 204 {
		t.Fatalf("move: %d", c)
	}
	if len(members(a.ID)) != 0 || len(members(b)) != 2 {
		t.Errorf("after the move: %v %v", members(a.ID), members(b))
	}
	if c := r.admin("POST", fmt.Sprintf("/api/groups/%d/move", b), map[string]any{"emails": []string{"ana@campus.example"}, "to": 999}, nil); c != 404 || len(members(b)) != 2 {
		t.Errorf("move to no group: %d %v", c, members(b))
	}
	if c := r.admin("POST", fmt.Sprintf("/api/groups/%d/remove", b), map[string]any{"emails": []string{"ben@campus.example"}}, nil); c != 204 || !reflect.DeepEqual(members(b), []string{"ana@campus.example"}) {
		t.Errorf("remove: %d %v", c, members(b))
	}

	// Edit: the instructor's name wins over the login's; the email of a student who used the lab stays.
	if err := r.s.store.Add(context.Background(), Choice{Email: "ben@campus.example", Name: "Ben", Practice: "P1", At: time.Now()}); err != nil {
		t.Fatal(err)
	}
	if c := r.admin("PUT", "/api/roster/ben@campus.example", newStudent{Email: "ben@campus.example", Name: "Benjamin"}, nil); c != 204 || name("ben@campus.example") != "Benjamin" {
		t.Errorf("rename: %d %q", c, name("ben@campus.example"))
	}
	if c := r.admin("PUT", "/api/roster/ben@campus.example", newStudent{Email: "ben2@campus.example"}, nil); c != 409 {
		t.Errorf("email of a student who used the lab: %d", c)
	}
	if c := r.admin("PUT", "/api/roster/ana@campus.example", newStudent{Email: "ben@campus.example"}, nil); c != 409 {
		t.Errorf("email of another student: %d", c)
	}
	if c := r.admin("PUT", "/api/roster/ana@campus.example", newStudent{Email: "anna@campus.example", Name: "Anna"}, nil); c != 204 {
		t.Fatalf("new email: %d", c)
	}
	if !reflect.DeepEqual(members(b), []string{"anna@campus.example"}) || name("anna@campus.example") != "Anna" || name("ana@campus.example") != "?" {
		t.Errorf("after the new email: %v %q", members(b), name("anna@campus.example"))
	}
	if c := r.admin("PUT", "/api/roster/anna@campus.example", newStudent{Email: "x y"}, nil); c != 400 {
		t.Errorf("a bad email: %d", c)
	}
}
