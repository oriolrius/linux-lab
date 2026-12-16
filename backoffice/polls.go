// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

// Polls from a Slidev deck (slidev-addon/): the instructor launches a poll from a slide,
// it opens in the Web window of each student of the chosen group, and the totals go back
// to the slide and to the backoffice's Polls page while the students answer.
//
// A deck's program (the addon's part in the Slidev server, never a browser) calls
// /api/deck/ on the UI listener with the header X-Deck-Token (DECK_TOKEN_FILE):
//   - GET /api/deck/groups: the groups a deck can choose
//   - POST /api/deck/polls {deck, key, group, question, answers, multiple, correct}: opens a
//     poll (group 0: every connected student); the deck's earlier open poll closes
//   - GET /api/deck/polls?deck=&key=: the last run of a slide's poll in the last 12 h, or null
//   - POST /api/deck/polls/{id}/close
//
// The student's page gets {type: "poll", poll} on its control WebSocket (control.go), at the
// launch or when it connects, and calls:
//   - POST /api/student/polls/{id}/seen: the poll shows
//   - POST /api/student/polls/{id}/answer {answers: [index]}: once for each student
//
// The answers are anonymous. One transaction adds 1 to the total of each chosen answer
// (poll_count) and marks the student as one who answered (poll_person); no row has both, and
// neither has a time. poll_person keeps no email: it keeps the HMAC of the email with the
// poll's random key, to count each student once. When the poll closes, only the two counts
// stay: the key and the rows are deleted. No answer is logged, and no API says who answered.
package main

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"strings"
	"time"
)

const (
	pollAnswersMax = 20
	pollBodyMax    = 256 << 10
	pollTextMax    = 2000
	pollRecent     = 12 * time.Hour // how long a slide shows the last run of its poll
)

// PollAnswer is one answer: its text and, when the slide formats it, its HTML (the student's
// page keeps only a list of plain elements of it: web/src/components/Poll.tsx).
type PollAnswer struct {
	Text string `json:"text"`
	HTML string `json:"html,omitempty"`
}

// Poll is one run of a poll, with its totals.
type Poll struct {
	ID       int64        `json:"id"`
	Deck     string       `json:"deck"`
	Key      string       `json:"key"`
	Question string       `json:"question"`
	Answers  []PollAnswer `json:"answers"`
	Multiple bool         `json:"multiple"`
	Correct  []int        `json:"correct"`
	GroupID  int64        `json:"groupId"` // 0: every connected student
	Group    string       `json:"group"`
	Opened   time.Time    `json:"opened"`
	Closed   *time.Time   `json:"closed,omitempty"`
	Sent     int          `json:"sent"`     // students whose page showed it
	Answered int          `json:"answered"` // students who answered
	Counts   []int        `json:"counts"`   // students who chose each answer
	// PresentationID: the run of the deck that the poll is part of (presentations.go).
	PresentationID int64 `json:"presentationId"`
}

// studentPoll is what the student's page gets. Correct comes when the poll closes.
type studentPoll struct {
	ID       int64        `json:"id"`
	Question string       `json:"question,omitempty"`
	Answers  []PollAnswer `json:"answers,omitempty"`
	Multiple bool         `json:"multiple,omitempty"`
	Correct  []int        `json:"correct,omitempty"`
	// Deck and Key say which slide of which deck has the poll: the student's page answers it in the
	// slides when it shows them (web/src/components/Slides.tsx).
	Deck string `json:"deck,omitempty"`
	Key  string `json:"key,omitempty"`
}

var (
	errPollClosed   = errors.New("the poll is closed")
	errPollAnswered = errors.New("already answered")
	errPollNotYours = errors.New("no such poll")
	errPollAnswer   = errors.New("bad answer")
)

func (s *Store) migratePolls() error {
	_, err := s.db.Exec(`CREATE TABLE IF NOT EXISTS student_roster (
		email TEXT PRIMARY KEY,
		name TEXT NOT NULL DEFAULT '',
		added_at TEXT NOT NULL
	);
	CREATE TABLE IF NOT EXISTS student_group (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT NOT NULL COLLATE NOCASE UNIQUE,
		created_at TEXT NOT NULL
	);
	CREATE TABLE IF NOT EXISTS student_group_member (
		group_id INTEGER NOT NULL REFERENCES student_group(id) ON DELETE CASCADE,
		email TEXT NOT NULL,
		PRIMARY KEY (group_id, email)
	);
	CREATE TABLE IF NOT EXISTS poll (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		deck TEXT NOT NULL,
		key TEXT NOT NULL,
		question TEXT NOT NULL,
		answers TEXT NOT NULL,
		multiple INTEGER NOT NULL,
		correct TEXT NOT NULL,
		group_id INTEGER NOT NULL,
		group_name TEXT NOT NULL,
		secret BLOB,
		opened_at TEXT NOT NULL,
		closed_at TEXT NOT NULL DEFAULT '',
		sent INTEGER NOT NULL DEFAULT 0,
		answered INTEGER NOT NULL DEFAULT 0
	);
	CREATE INDEX IF NOT EXISTS poll_deck ON poll(deck, key, id);
	CREATE TABLE IF NOT EXISTS poll_count (
		poll_id INTEGER NOT NULL REFERENCES poll(id) ON DELETE CASCADE,
		answer INTEGER NOT NULL,
		n INTEGER NOT NULL DEFAULT 0,
		PRIMARY KEY (poll_id, answer)
	);
	-- In the order of the HMAC, not of the arrival (no rowid).
	CREATE TABLE IF NOT EXISTS poll_person (
		poll_id INTEGER NOT NULL REFERENCES poll(id) ON DELETE CASCADE,
		person BLOB NOT NULL,
		answered INTEGER NOT NULL DEFAULT 0,
		PRIMARY KEY (poll_id, person)
	) WITHOUT ROWID;`)
	return err
}

// AddPoll opens a poll.
func (s *Store) AddPoll(ctx context.Context, p *Poll) error {
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return err
	}
	answers, _ := json.Marshal(p.Answers)
	correct, _ := json.Marshal(p.Correct)
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	r, err := tx.ExecContext(ctx, `INSERT INTO poll (deck, key, question, answers, multiple, correct, group_id, group_name, secret, opened_at, presentation_id)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, p.Deck, p.Key, p.Question, answers, p.Multiple, correct, p.GroupID, p.Group, secret, ts(p.Opened), p.PresentationID)
	if err != nil {
		return err
	}
	if p.ID, err = r.LastInsertId(); err != nil {
		return err
	}
	for i := range p.Answers {
		if _, err := tx.ExecContext(ctx, `INSERT INTO poll_count (poll_id, answer) VALUES (?, ?)`, p.ID, i); err != nil {
			return err
		}
	}
	p.Counts = make([]int, len(p.Answers))
	return tx.Commit()
}

// polls reads polls with their totals; an open one counts its rows.
func (s *Store) polls(ctx context.Context, where string, args ...any) ([]Poll, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT p.id, p.deck, p.key, p.question, p.answers, p.multiple, p.correct, p.group_id, p.group_name,
		p.opened_at, p.closed_at, p.presentation_id,
		p.sent + (SELECT count(*) FROM poll_person x WHERE x.poll_id = p.id),
		p.answered + (SELECT count(*) FROM poll_person x WHERE x.poll_id = p.id AND x.answered = 1),
		(SELECT json_group_array(n) FROM (SELECT n FROM poll_count c WHERE c.poll_id = p.id ORDER BY c.answer))
		FROM poll p `+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Poll{}
	for rows.Next() {
		var p Poll
		var answers, correct, opened, closed, counts string
		if err := rows.Scan(&p.ID, &p.Deck, &p.Key, &p.Question, &answers, &p.Multiple, &correct, &p.GroupID, &p.Group,
			&opened, &closed, &p.PresentationID, &p.Sent, &p.Answered, &counts); err != nil {
			return nil, err
		}
		if err := errors.Join(json.Unmarshal([]byte(answers), &p.Answers), json.Unmarshal([]byte(correct), &p.Correct),
			json.Unmarshal([]byte(counts), &p.Counts)); err != nil {
			return nil, err
		}
		p.Opened, _ = time.Parse(time.RFC3339Nano, opened)
		p.Closed = pts(closed)
		out = append(out, p)
	}
	return out, rows.Err()
}

func (s *Store) Poll(ctx context.Context, id int64) (*Poll, error) {
	l, err := s.polls(ctx, `WHERE p.id = ?`, id)
	if err != nil || len(l) == 0 {
		return nil, err
	}
	return &l[0], nil
}

func (s *Store) OpenPolls(ctx context.Context) ([]Poll, error) {
	return s.polls(ctx, `WHERE p.closed_at = '' ORDER BY p.id`)
}

// pollPerson is the student's mark in a poll: no email, and no way back after the key is gone.
func pollPerson(secret []byte, email string) []byte {
	m := hmac.New(sha256.New, secret)
	m.Write([]byte(strings.ToLower(email)))
	return m.Sum(nil)
}

// openPollTx reads what a student's call needs and checks that the poll is for the student.
func openPollTx(ctx context.Context, tx *sql.Tx, id int64, email string) (person []byte, answers int, multiple bool, err error) {
	var secret []byte
	var group int64
	var closed string
	err = tx.QueryRowContext(ctx, `SELECT secret, group_id, multiple, closed_at, json_array_length(answers) FROM poll WHERE id = ?`, id).
		Scan(&secret, &group, &multiple, &closed, &answers)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, 0, false, errPollNotYours
	}
	if err != nil {
		return nil, 0, false, err
	}
	if group != 0 {
		var one int
		err = tx.QueryRowContext(ctx, `SELECT 1 FROM student_group_member WHERE group_id = ? AND email = ?`, group, strings.ToLower(email)).Scan(&one)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, 0, false, errPollNotYours
		}
		if err != nil {
			return nil, 0, false, err
		}
	}
	if closed != "" {
		return nil, 0, false, errPollClosed
	}
	return pollPerson(secret, email), answers, multiple, nil
}

// PollSeen counts the student as one who got the poll.
func (s *Store) PollSeen(ctx context.Context, id int64, email string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	person, _, _, err := openPollTx(ctx, tx, id, email)
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO poll_person (poll_id, person) VALUES (?, ?)`, id, person); err != nil {
		return err
	}
	return tx.Commit()
}

// PollAnswered says whether the student answered an open poll.
func (s *Store) PollAnswered(ctx context.Context, id int64, email string) (bool, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	person, _, _, err := openPollTx(ctx, tx, id, email)
	if err != nil {
		return false, err
	}
	var n int
	err = tx.QueryRowContext(ctx, `SELECT count(*) FROM poll_person WHERE poll_id = ? AND person = ? AND answered = 1`, id, person).Scan(&n)
	return n > 0, err
}

// AnswerPoll adds the student's answer to the totals, once.
func (s *Store) AnswerPoll(ctx context.Context, id int64, email string, chosen []int) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	person, answers, multiple, err := openPollTx(ctx, tx, id, email)
	if err != nil {
		return err
	}
	if len(chosen) == 0 || (!multiple && len(chosen) != 1) || !answerSet(chosen, answers) {
		return errPollAnswer
	}
	r, err := tx.ExecContext(ctx, `INSERT INTO poll_person (poll_id, person, answered) VALUES (?, ?, 1)
		ON CONFLICT(poll_id, person) DO UPDATE SET answered = 1 WHERE answered = 0`, id, person)
	if err != nil {
		return err
	}
	if n, err := r.RowsAffected(); err != nil || n == 0 {
		return errors.Join(err, errPollAnswered)
	}
	for _, i := range chosen {
		if _, err := tx.ExecContext(ctx, `UPDATE poll_count SET n = n + 1 WHERE poll_id = ? AND answer = ?`, id, i); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// answerSet: indexes of answers, each one at most once.
func answerSet(l []int, answers int) bool {
	seen := map[int]bool{}
	for _, i := range l {
		if i < 0 || i >= answers || seen[i] {
			return false
		}
		seen[i] = true
	}
	return true
}

// ClosePoll keeps the two counts and deletes what they come from. It says whether the poll was open.
func (s *Store) ClosePoll(ctx context.Context, id int64) (bool, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	r, err := tx.ExecContext(ctx, `UPDATE poll SET closed_at = ?, secret = NULL,
		sent = (SELECT count(*) FROM poll_person WHERE poll_id = poll.id),
		answered = (SELECT count(*) FROM poll_person WHERE poll_id = poll.id AND answered = 1)
		WHERE id = ? AND closed_at = ''`, ts(time.Now()), id)
	if err != nil {
		return false, err
	}
	if n, err := r.RowsAffected(); err != nil || n == 0 {
		return false, err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM poll_person WHERE poll_id = ?`, id); err != nil {
		return false, err
	}
	return true, tx.Commit()
}

// forStudents gives the test of who gets the poll.
func (s *server) forStudents(ctx context.Context, p *Poll) (func(email string) bool, error) {
	if p.GroupID == 0 {
		return func(string) bool { return true }, nil
	}
	groups, err := s.store.Groups(ctx)
	if err != nil {
		return nil, err
	}
	in := map[string]bool{}
	for _, g := range groups {
		if g.ID == p.GroupID {
			for _, e := range g.Members {
				in[e] = true
			}
		}
	}
	return func(email string) bool { return in[email] }, nil
}

// sendToStudents sends a message to the connected pages of the poll's students.
func (s *server) sendToStudents(ctx context.Context, p *Poll, m ctlMsg) error {
	gets, err := s.forStudents(ctx, p)
	if err != nil {
		return err
	}
	for email, pages := range s.ctl.connected() {
		if !gets(email) {
			continue
		}
		for _, page := range pages {
			go page.send(m)
		}
	}
	return nil
}

func pollMsg(p *Poll) ctlMsg {
	return ctlMsg{Type: "poll", Poll: &studentPoll{ID: p.ID, Question: p.Question, Answers: p.Answers, Multiple: p.Multiple, Deck: p.Deck, Key: p.Key}}
}

// pushOpenPolls sends a page the open polls that its student did not answer.
func (s *server) pushOpenPolls(ctx context.Context, email string, page *ctlPage) {
	open, err := s.store.OpenPolls(ctx)
	if err != nil {
		log.Printf("polls: %v", err)
		return
	}
	for i := range open {
		// An error here is a poll of another group, or one that closed meanwhile.
		if done, err := s.store.PollAnswered(ctx, open[i].ID, email); err == nil && !done {
			_ = page.send(pollMsg(&open[i]))
		}
	}
}

func (s *server) closePoll(ctx context.Context, id int64) error {
	was, err := s.store.ClosePoll(ctx, id)
	if err != nil || !was {
		return err
	}
	p, err := s.store.Poll(ctx, id)
	if err != nil || p == nil {
		return err
	}
	if err := s.store.touchPresentation(ctx, p.PresentationID, time.Now()); err != nil {
		return err
	}
	log.Printf("poll %d closed: sent to %d, answered by %d", id, p.Sent, p.Answered)
	return s.sendToStudents(ctx, p, ctlMsg{Type: "pollClosed", Poll: &studentPoll{ID: id, Correct: p.Correct}})
}

// pollIn is a deck's request to open a poll.
type pollIn struct {
	Deck     string       `json:"deck"`
	Key      string       `json:"key"`
	Group    int64        `json:"group"`
	Question string       `json:"question"`
	Answers  []PollAnswer `json:"answers"`
	Multiple bool         `json:"multiple"`
	Correct  []int        `json:"correct"`
}

func (in *pollIn) check() error {
	if in.Deck == "" || len(in.Deck) > pollTextMax || in.Key == "" || len(in.Key) > pollTextMax ||
		strings.TrimSpace(in.Question) == "" || len(in.Question) > pollTextMax {
		return errors.New("a poll needs a deck, a key and a question")
	}
	if len(in.Answers) < 2 || len(in.Answers) > pollAnswersMax {
		return errors.New("a poll needs 2 to 20 answers")
	}
	for _, a := range in.Answers {
		if strings.TrimSpace(a.Text) == "" || len(a.Text) > pollTextMax {
			return errors.New("an answer is empty or too long")
		}
	}
	if !answerSet(in.Correct, len(in.Answers)) {
		return errors.New("a correct answer is not one of the answers")
	}
	return nil
}

func (s *server) openPoll(ctx context.Context, in *pollIn) (*Poll, error) {
	p := &Poll{Deck: in.Deck, Key: in.Key, Question: in.Question, Answers: in.Answers, Multiple: in.Multiple, Correct: in.Correct,
		GroupID: in.Group, Group: "All connected students", Opened: time.Now()}
	if p.Correct == nil {
		p.Correct = []int{}
	}
	if in.Group != 0 {
		groups, err := s.store.Groups(ctx)
		if err != nil {
			return nil, err
		}
		p.Group = ""
		for _, g := range groups {
			if g.ID == in.Group {
				p.Group = g.Name
			}
		}
		if p.Group == "" {
			return nil, errNoGroup
		}
	}
	open, err := s.store.OpenPolls(ctx)
	if err != nil {
		return nil, err
	}
	for _, o := range open {
		if o.Deck == in.Deck {
			if err := s.closePoll(ctx, o.ID); err != nil {
				return nil, err
			}
		}
	}
	if p.PresentationID, err = s.store.presentationFor(ctx, p.Deck, p.GroupID, p.Group, p.Opened); err != nil {
		return nil, err
	}
	if err := s.store.AddPoll(ctx, p); err != nil {
		return nil, err
	}
	log.Printf("poll %d opened from a deck for group %d", p.ID, p.GroupID)
	return p, s.sendToStudents(ctx, p, pollMsg(p))
}

// deckHandler serves /api/deck/, for a program that has the decks' token.
func (s *server) deckHandler() http.Handler {
	mux := http.NewServeMux()
	fail := func(w http.ResponseWriter, err error) {
		log.Printf("deck: %v", err)
		http.Error(w, "the store failed", http.StatusInternalServerError)
	}
	mux.HandleFunc("GET /api/deck/groups", func(w http.ResponseWriter, r *http.Request) {
		groups, err := s.store.Groups(r.Context())
		if err != nil {
			fail(w, err)
			return
		}
		type deckGroup struct {
			ID       int64  `json:"id"`
			Name     string `json:"name"`
			Students int    `json:"students"`
			Online   int    `json:"online"`
		}
		live := s.ctl.connected()
		out := []deckGroup{{Name: "All connected students", Students: len(live), Online: len(live)}}
		for _, g := range groups {
			d := deckGroup{ID: g.ID, Name: g.Name, Students: len(g.Members)}
			for _, e := range g.Members {
				if len(live[e]) > 0 {
					d.Online++
				}
			}
			out = append(out, d)
		}
		writeJSON(w, map[string]any{"groups": out})
	})
	mux.HandleFunc("GET /api/deck/polls", func(w http.ResponseWriter, r *http.Request) {
		l, err := s.store.polls(r.Context(), `WHERE p.deck = ? AND p.key = ? ORDER BY p.id DESC LIMIT 1`,
			r.URL.Query().Get("deck"), r.URL.Query().Get("key"))
		if err != nil {
			fail(w, err)
			return
		}
		var p *Poll
		if len(l) > 0 && (l[0].Closed == nil || time.Since(l[0].Opened) < pollRecent) {
			p = &l[0]
		}
		writeJSON(w, map[string]any{"poll": p})
	})
	mux.HandleFunc("POST /api/deck/polls", func(w http.ResponseWriter, r *http.Request) {
		var in pollIn
		if err := json.NewDecoder(io.LimitReader(r.Body, pollBodyMax)).Decode(&in); err != nil {
			http.Error(w, "bad body", http.StatusBadRequest)
			return
		}
		if err := in.check(); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		p, err := s.openPoll(r.Context(), &in)
		if errors.Is(err, errNoGroup) {
			http.Error(w, err.Error(), http.StatusNotFound)
			return
		}
		if err != nil {
			fail(w, err)
			return
		}
		writeJSON(w, map[string]any{"poll": p})
	})
	mux.HandleFunc("POST /api/deck/polls/{id}/close", func(w http.ResponseWriter, r *http.Request) {
		if err := s.closePoll(r.Context(), pathID(r)); err != nil {
			fail(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	s.deckSlideRoutes(mux) // and the slides: slides.go
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.deckToken == "" {
			http.Error(w, "polls are off: DECK_TOKEN_FILE is empty", http.StatusNotFound)
			return
		}
		got, want := sha256.Sum256([]byte(r.Header.Get("X-Deck-Token"))), sha256.Sum256([]byte(s.deckToken))
		if subtle.ConstantTimeCompare(got[:], want[:]) != 1 {
			http.Error(w, "bad deck token", http.StatusUnauthorized)
			return
		}
		mux.ServeHTTP(w, r)
	})
}

func (s *server) studentPollRoutes(mux *http.ServeMux) {
	call := func(f func(ctx context.Context, id int64, email string, r *http.Request) error) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			email := strings.ToLower(r.Header.Get("X-Forwarded-Email"))
			if email == "" {
				http.Error(w, "no user", http.StatusUnauthorized)
				return
			}
			switch err := f(r.Context(), pathID(r), email, r); {
			case err == nil:
				w.WriteHeader(http.StatusNoContent)
			case errors.Is(err, errPollNotYours):
				http.Error(w, err.Error(), http.StatusNotFound)
			case errors.Is(err, errPollClosed):
				http.Error(w, err.Error(), http.StatusGone)
			case errors.Is(err, errPollAnswered):
				http.Error(w, err.Error(), http.StatusConflict)
			case errors.Is(err, errPollAnswer):
				http.Error(w, err.Error(), http.StatusBadRequest)
			default:
				log.Printf("poll %d: %v", pathID(r), err)
				http.Error(w, "the store failed", http.StatusInternalServerError)
			}
		}
	}
	mux.HandleFunc("POST /api/student/polls/{id}/seen", call(func(ctx context.Context, id int64, email string, _ *http.Request) error {
		return s.store.PollSeen(ctx, id, email)
	}))
	mux.HandleFunc("POST /api/student/polls/{id}/answer", call(func(ctx context.Context, id int64, email string, r *http.Request) error {
		var in struct {
			Answers []int `json:"answers"`
		}
		if json.NewDecoder(io.LimitReader(r.Body, 2048)).Decode(&in) != nil {
			return errPollAnswer
		}
		return s.store.AnswerPoll(ctx, id, email, in.Answers)
	}))
}

func (s *server) adminPollRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/polls", func(w http.ResponseWriter, r *http.Request) {
		l, err := s.store.polls(r.Context(), `ORDER BY p.closed_at = '' DESC, p.id DESC LIMIT 200`)
		if err != nil {
			storeErr(w, err)
			return
		}
		writeJSON(w, map[string]any{"polls": l, "enabled": s.deckToken != ""})
	})
	mux.HandleFunc("POST /api/polls/{id}/close", func(w http.ResponseWriter, r *http.Request) {
		if err := s.closePoll(r.Context(), pathID(r)); err != nil {
			storeErr(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("DELETE /api/polls/{id}", func(w http.ResponseWriter, r *http.Request) {
		id := pathID(r)
		err := s.closePoll(r.Context(), id) // an open one leaves the students' pages first
		if err == nil {
			_, err = s.store.db.ExecContext(r.Context(), `DELETE FROM poll WHERE id = ?`, id)
		}
		if err != nil {
			storeErr(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
}
