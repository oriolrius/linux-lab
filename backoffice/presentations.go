// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

// Presentations: one run of a Slidev deck for a group, which ties together what the deck did
// in a class: its broadcasts of the slides (slides.go) and its polls (polls.go). The
// attendance sessions of the same group at the same time (attendance.go) show with it.
//
// The deck does not say when a class starts or ends: the backoffice finds the presentation.
// A broadcast that starts, or a poll that opens, joins the deck's last presentation for the
// same group when that one is live (a broadcast live or a poll open) or its last activity is
// less than presentationGap ago; else it starts a new one. The last activity (last_at) moves
// at each start, open, close and end.
//
// The instructors' page (UI listener), section Class:
//   - GET /api/class/now: the live presentations, each with its live broadcast and the
//     students' states (slides.go), its polls, and the attendance sessions open now for its group
//   - GET /api/presentations: the last presentations, each with its broadcasts, its polls and
//     the attendance sessions of its group at its time
//   - DELETE /api/presentations/{id}: one that is not live, with its broadcasts and polls
package main

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"sort"
	"time"
)

const (
	presentationGap    = time.Hour
	presentationRecent = 50
)

// Presentation is one run of a deck for a group.
type Presentation struct {
	ID      int64     `json:"id"`
	Deck    string    `json:"deck"`
	GroupID int64     `json:"groupId"`
	Group   string    `json:"group"`
	Started time.Time `json:"started"`
	Last    time.Time `json:"last"`
	Live    bool      `json:"live"`
}

// ClassAttendance is an attendance session shown with a presentation.
type ClassAttendance struct {
	ID       int64          `json:"id"`
	Name     string         `json:"name"`
	StartsAt time.Time      `json:"startsAt"`
	EndsAt   time.Time      `json:"endsAt"`
	Counts   map[string]int `json:"counts,omitempty"`
}

// pts9 writes a time with a fixed width, so that the text order of last_at is the time order
// (ts drops the trailing zeros of the fraction).
func pts9(t time.Time) string { return t.UTC().Format("2006-01-02T15:04:05.000000000Z07:00") }

var errPresentationLive = errors.New("the presentation is live")

func hasColumn(db *sql.DB, table, col string) (bool, error) {
	var n int
	err := db.QueryRow(`SELECT count(*) FROM pragma_table_info(?) WHERE name = ?`, table, col).Scan(&n)
	return n > 0, err
}

func (s *Store) migratePresentations() error {
	if _, err := s.db.Exec(`CREATE TABLE IF NOT EXISTS presentation (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		deck TEXT NOT NULL,
		group_id INTEGER NOT NULL,
		group_name TEXT NOT NULL,
		started_at TEXT NOT NULL,
		last_at TEXT NOT NULL
	);
	CREATE INDEX IF NOT EXISTS presentation_deck ON presentation(deck, group_id, last_at);`); err != nil {
		return err
	}
	added := false
	for _, t := range []string{"poll", "slide_broadcast"} {
		ok, err := hasColumn(s.db, t, "presentation_id")
		if err != nil {
			return err
		}
		if !ok {
			if _, err := s.db.Exec(`ALTER TABLE ` + t + ` ADD COLUMN presentation_id INTEGER NOT NULL DEFAULT 0`); err != nil {
				return err
			}
			added = true
		}
	}
	if added {
		return s.backfillPresentations()
	}
	return nil
}

// backfillPresentations gives the polls and broadcasts made before the presentations theirs, in the order of time.
func (s *Store) backfillPresentations() error {
	type event struct {
		table      string
		id         any
		deck       string
		group      int64
		name       string
		start, end time.Time
	}
	var l []event
	read := func(table, q string) error {
		rows, err := s.db.Query(q)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var e event
			var start, end string
			if err := rows.Scan(&e.id, &e.deck, &e.group, &e.name, &start, &end); err != nil {
				return err
			}
			e.table = table
			e.start, _ = time.Parse(time.RFC3339Nano, start)
			e.end = e.start
			if t := pts(end); t != nil {
				e.end = *t
			}
			l = append(l, e)
		}
		return rows.Err()
	}
	if err := read("poll", `SELECT id, deck, group_id, group_name, opened_at, closed_at FROM poll WHERE presentation_id = 0`); err != nil {
		return err
	}
	if err := read("slide_broadcast", `SELECT id, deck, group_id, group_name, started_at, ended_at FROM slide_broadcast
		WHERE presentation_id = 0 AND started_at != ''`); err != nil {
		return err
	}
	sort.Slice(l, func(i, j int) bool { return l[i].start.Before(l[j].start) })
	for _, e := range l {
		id, err := s.presentationFor(context.Background(), e.deck, e.group, e.name, e.start)
		if err != nil {
			return err
		}
		if _, err := s.db.Exec(`UPDATE `+e.table+` SET presentation_id = ? WHERE id = ?`, id, e.id); err != nil {
			return err
		}
		if err := s.touchPresentation(context.Background(), id, e.end); err != nil {
			return err
		}
	}
	return nil
}

// presentationLive: a broadcast of it is live, or a poll of it is open.
func (s *Store) presentationLive(ctx context.Context, id int64) (bool, error) {
	var n int
	err := s.db.QueryRowContext(ctx, `SELECT (SELECT count(*) FROM slide_broadcast WHERE presentation_id = ?1 AND live = 1)
		+ (SELECT count(*) FROM poll WHERE presentation_id = ?1 AND closed_at = '')`, id).Scan(&n)
	return n > 0, err
}

// presentationFor gives the presentation that an activity of a deck for a group at `at` joins, and
// moves its last activity there.
func (s *Store) presentationFor(ctx context.Context, deck string, group int64, name string, at time.Time) (int64, error) {
	var id int64
	var last string
	err := s.db.QueryRowContext(ctx, `SELECT id, last_at FROM presentation WHERE deck = ? AND group_id = ?
		ORDER BY last_at DESC, id DESC LIMIT 1`, deck, group).Scan(&id, &last)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return 0, err
	}
	if err == nil {
		t, _ := time.Parse(time.RFC3339Nano, last)
		live, err := s.presentationLive(ctx, id)
		if err != nil {
			return 0, err
		}
		if live || at.Sub(t) < presentationGap {
			return id, s.touchPresentation(ctx, id, at)
		}
	}
	r, err := s.db.ExecContext(ctx, `INSERT INTO presentation (deck, group_id, group_name, started_at, last_at) VALUES (?, ?, ?, ?, ?)`,
		deck, group, name, pts9(at), pts9(at))
	if err != nil {
		return 0, err
	}
	return r.LastInsertId()
}

// touchPresentation moves the last activity of a presentation to `at`, when that is later.
func (s *Store) touchPresentation(ctx context.Context, id int64, at time.Time) error {
	if id == 0 {
		return nil
	}
	_, err := s.db.ExecContext(ctx, `UPDATE presentation SET last_at = ? WHERE id = ? AND last_at < ?`, pts9(at), id, pts9(at))
	return err
}

func (s *Store) presentations(ctx context.Context, where string, args ...any) ([]Presentation, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT p.id, p.deck, p.group_id, p.group_name, p.started_at, p.last_at,
		(SELECT count(*) FROM slide_broadcast b WHERE b.presentation_id = p.id AND b.live = 1)
		+ (SELECT count(*) FROM poll q WHERE q.presentation_id = p.id AND q.closed_at = '')
		FROM presentation p `+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Presentation{}
	for rows.Next() {
		var p Presentation
		var started, last string
		var live int
		if err := rows.Scan(&p.ID, &p.Deck, &p.GroupID, &p.Group, &started, &last, &live); err != nil {
			return nil, err
		}
		p.Started, _ = time.Parse(time.RFC3339Nano, started)
		p.Last, _ = time.Parse(time.RFC3339Nano, last)
		p.Live = live > 0
		out = append(out, p)
	}
	return out, rows.Err()
}

// classAttendances gives the attendance sessions of a group that overlap [from, to], with their counts.
func (s *server) classAttendances(ctx context.Context, group int64, from, to time.Time) ([]ClassAttendance, error) {
	if group == 0 {
		return []ClassAttendance{}, nil
	}
	rows, err := s.store.db.QueryContext(ctx, `SELECT id, name, starts_at, ends_at FROM attendance_session
		WHERE group_id = ? AND starts_at <= ? AND ends_at >= ? ORDER BY starts_at`, group, ts(to), ts(from))
	if err != nil {
		return nil, err
	}
	out := []ClassAttendance{}
	for rows.Next() {
		var a ClassAttendance
		var start, end string
		if err := rows.Scan(&a.ID, &a.Name, &start, &end); err != nil {
			rows.Close()
			return nil, err
		}
		a.StartsAt, _ = time.Parse(time.RFC3339Nano, start)
		a.EndsAt, _ = time.Parse(time.RFC3339Nano, end)
		out = append(out, a)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range out {
		c, err := s.store.db.QueryContext(ctx, `SELECT state, count(*) FROM attendance_mark WHERE session_id = ? AND state != '' GROUP BY state`, out[i].ID)
		if err != nil {
			return nil, err
		}
		out[i].Counts = map[string]int{}
		for c.Next() {
			var st string
			var n int
			if c.Scan(&st, &n) == nil {
				out[i].Counts[st] = n
			}
		}
		c.Close()
	}
	return out, nil
}

func (s *server) adminPresentationRoutes(mux *http.ServeMux) {
	type nowOut struct {
		Presentation
		Broadcast  any               `json:"broadcast"` // the live one with its students, or null
		Polls      []Poll            `json:"polls"`     // open first, then the newest
		Attendance []ClassAttendance `json:"attendance"`
	}
	mux.HandleFunc("GET /api/class/now", func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		l, err := s.store.presentations(ctx, `ORDER BY p.started_at DESC LIMIT 200`)
		if err != nil {
			storeErr(w, err)
			return
		}
		live := map[int64]Broadcast{}
		if s.slides != nil {
			for _, b := range s.slides.live() {
				live[b.PresentationID] = b
			}
		}
		out := []nowOut{}
		now := time.Now()
		for _, p := range l {
			if !p.Live {
				continue
			}
			o := nowOut{Presentation: p}
			if b, ok := live[p.ID]; ok {
				students, err := s.slideStudents(ctx, &b)
				if err != nil {
					storeErr(w, err)
					return
				}
				o.Broadcast = struct {
					Broadcast
					Students []SlideStudent `json:"students"`
				}{b, students}
			}
			if o.Polls, err = s.store.polls(ctx, `WHERE p.presentation_id = ? ORDER BY p.closed_at = '' DESC, p.id DESC`, p.ID); err != nil {
				storeErr(w, err)
				return
			}
			if o.Attendance, err = s.classAttendances(ctx, p.GroupID, now, now); err != nil {
				storeErr(w, err)
				return
			}
			out = append(out, o)
		}
		writeJSON(w, map[string]any{"live": out, "enabled": s.deckToken != ""})
	})
	type pastOut struct {
		Presentation
		Broadcasts []Broadcast       `json:"broadcasts"`
		Polls      []Poll            `json:"polls"`
		Attendance []ClassAttendance `json:"attendance"`
	}
	mux.HandleFunc("GET /api/presentations", func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		l, err := s.store.presentations(ctx, `ORDER BY p.started_at DESC, p.id DESC LIMIT ?`, presentationRecent)
		if err != nil {
			storeErr(w, err)
			return
		}
		out := make([]pastOut, 0, len(l))
		for _, p := range l {
			o := pastOut{Presentation: p}
			if o.Broadcasts, err = scanBroadcasts(s.store.db.QueryContext(ctx, `SELECT `+broadcastCols+` FROM slide_broadcast
				WHERE presentation_id = ? AND started_at != '' ORDER BY started_at`, p.ID)); err != nil {
				storeErr(w, err)
				return
			}
			if o.Broadcasts == nil {
				o.Broadcasts = []Broadcast{}
			}
			if o.Polls, err = s.store.polls(ctx, `WHERE p.presentation_id = ? ORDER BY p.id`, p.ID); err != nil {
				storeErr(w, err)
				return
			}
			end := p.Last
			if p.Live {
				end = time.Now()
			}
			if o.Attendance, err = s.classAttendances(ctx, p.GroupID, p.Started, end); err != nil {
				storeErr(w, err)
				return
			}
			out = append(out, o)
		}
		writeJSON(w, map[string]any{"presentations": out, "enabled": s.deckToken != ""})
	})
	mux.HandleFunc("DELETE /api/presentations/{id}", func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		id := pathID(r)
		err := func() error {
			if live, err := s.store.presentationLive(ctx, id); err != nil || live {
				return errors.Join(err, map[bool]error{true: errPresentationLive}[live])
			}
			tx, err := s.store.db.BeginTx(ctx, nil)
			if err != nil {
				return err
			}
			defer tx.Rollback()
			for _, q := range []string{`DELETE FROM poll WHERE presentation_id = ?`, `DELETE FROM slide_broadcast WHERE presentation_id = ?`,
				`DELETE FROM presentation WHERE id = ?`} {
				if _, err := tx.ExecContext(ctx, q, id); err != nil {
					return err
				}
			}
			return tx.Commit()
		}()
		switch {
		case errors.Is(err, errPresentationLive):
			http.Error(w, "stop its broadcast and close its polls first", http.StatusConflict)
		case err != nil:
			storeErr(w, err)
		default:
			w.WriteHeader(http.StatusNoContent)
		}
	})
}
