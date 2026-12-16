// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

// Attendance: the instructor makes an attendance session for a group (or every student),
// with its name, its start, the end of "present", the end of "late" and its end. From its
// start to its end, the welcome form of each student of the group (web/src/welcome.ts) has
// the session's name as its only workshop and takes a photo with the camera: the first
// submit marks the student's attendance, with the state of that time (present, late, or
// absent after the late window). A later visit shows the mark and takes no photo. After the
// end, the form is the usual one again. The instructor changes any student's state by hand,
// and while the session is on can ask a student (or every student with a mark) for a new
// photo: the old photo is deleted at once, the page shows the form again, and the new photo
// keeps the mark as it is.
//
// The student's page calls (presence listener, the login proxy's X-Forwarded-Email):
//   - GET /api/student/me has "attendance": {id, name, endsAt, mark} while a session is on;
//     mark.retake: the instructor asks for a new photo
//   - POST /api/student/attendance/{id}?tab=: the photo (image/jpeg or image/png, the body),
//     or an empty body with ?nophoto=1 when the camera failed. Marks once (a later photo
//     only answers a request for a new one); the answer is the mark. It is also the
//     student's workshop choice (the session's name).
//
// The page gets {type: "attendance"} on its control WebSocket (control.go) when a session of
// its student starts while the page is open, when it connects during one, or when the
// instructor asks for a new photo, and shows the form again.
//
// The backoffice UI (instructor):
//
//   - GET /api/attendance: {sessions, groups}
//
//   - POST /api/attendance, PUT /api/attendance/{id} {name, group, startsAt, presentUntil,
//     lateUntil, endsAt}; DELETE /api/attendance/{id} (with its marks and photos)
//
//   - GET /api/attendance/{id}: the session and its list of students
//
//   - GET /api/attendance/{id}/csv
//
//   - PUT /api/attendance/{id}/marks/{email} {state}: present, late, absent or excused
//
//   - POST /api/attendance/{id}/marks {emails, state}: the same for several students
//
//   - GET /api/attendance/{id}/photos/{email}
//
//   - POST /api/attendance/{id}/verify {emails}: the instructor confirmed these students'
//     identity (no emails: every student with a photo); their photos are deleted
//
//   - POST /api/attendance/{id}/retake {emails}: ask these students (no emails: every
//     student with a mark of their own) for a new photo; only while the session is on
//
// The photos stay in the backoffice's database (attendance_photo), never in a public place,
// and only until the instructor confirms that each student is who the student says: the
// confirmation deletes the photo, and a photo that nobody confirmed is deleted when it is
// ATTENDANCE_PHOTO_TTL old (default 48h, from the time of the photo). The mark stays, with who confirmed it.
package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"log"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	attendanceNameMax  = 80
	attendancePhotoMax = 4 << 20 // bytes
	attendancePixMax   = 4096    // width or height
	attendanceSpanMax  = 24 * time.Hour
	attendanceTick     = 10 * time.Second
	attendancePhotoTTL = 48 * time.Hour // default of ATTENDANCE_PHOTO_TTL
)

// Why a photo is gone (Mark.PhotoGone).
const (
	photoVerified = "verified" // the instructor confirmed the student's identity
	photoExpired  = "expired"  // ATTENDANCE_PHOTO_TTL passed
)

// The states of a mark. The instructor sets excused only.
const (
	statePresent = "present"
	stateLate    = "late"
	stateAbsent  = "absent"
	stateExcused = "excused"
)

var (
	errNoSession     = errors.New("no such attendance session")
	errSessionClosed = errors.New("the attendance session is not on")
	errNotInSession  = errors.New("the student is not in the session's group")
	errOverlap       = errors.New("another attendance session of this group is on at that time")
)

// Attendance is one attendance session.
type Attendance struct {
	ID           int64     `json:"id"`
	Name         string    `json:"name"`
	GroupID      int64     `json:"groupId"`
	Group        string    `json:"group"`
	StartsAt     time.Time `json:"startsAt"`
	PresentUntil time.Time `json:"presentUntil"`
	LateUntil    time.Time `json:"lateUntil"`
	EndsAt       time.Time `json:"endsAt"`
	// Counts by state of the marks (the list only); the students without a mark are not in it.
	Counts map[string]int `json:"counts,omitempty"`
}

func (a *Attendance) on(t time.Time) bool { return !t.Before(a.StartsAt) && t.Before(a.EndsAt) }

// stateAt is the state of a student who comes at t.
func (a *Attendance) stateAt(t time.Time) string {
	switch {
	case t.Before(a.PresentUntil):
		return statePresent
	case t.Before(a.LateUntil):
		return stateLate
	}
	return stateAbsent
}

// Mark is a student's attendance in one session.
type Mark struct {
	Email string `json:"email"`
	Name  string `json:"name"`
	// State: present, late, absent or excused; empty: no mark yet.
	State string `json:"state"`
	// Marked: when the student sent the form (zero: never).
	Marked time.Time `json:"marked"`
	Photo  bool      `json:"photo"`
	// ChangedBy and Changed: the instructor's last change.
	ChangedBy string    `json:"changedBy,omitempty"`
	Changed   time.Time `json:"changed"`
	// VerifiedBy and Verified: the instructor who confirmed the student's identity.
	VerifiedBy string    `json:"verifiedBy,omitempty"`
	Verified   time.Time `json:"verified"`
	// PhotoGone: verified or expired when the photo was deleted; empty otherwise.
	PhotoGone string `json:"photoGone,omitempty"`
	// RetakeBy and Retake: the instructor asked for a new photo, which has not come yet.
	RetakeBy string    `json:"retakeBy,omitempty"`
	Retake   time.Time `json:"retake"`
}

// retake says whether the instructor waits for a new photo.
func (m *Mark) retake() bool { return !m.Retake.IsZero() }

// studentJSON is the mark as the student's page sees it.
func (m *Mark) studentJSON() map[string]any {
	return map[string]any{"state": m.State, "marked": m.Marked, "photo": m.Photo, "changed": m.ChangedBy != "", "retake": m.retake()}
}

func (s *Store) migrateAttendance() error {
	_, err := s.db.Exec(`CREATE TABLE IF NOT EXISTS attendance_session (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		name TEXT NOT NULL,
		group_id INTEGER NOT NULL,
		group_name TEXT NOT NULL,
		starts_at TEXT NOT NULL,
		present_until TEXT NOT NULL,
		late_until TEXT NOT NULL,
		ends_at TEXT NOT NULL,
		created_at TEXT NOT NULL
	);
	CREATE INDEX IF NOT EXISTS attendance_session_time ON attendance_session(starts_at, ends_at);
	CREATE TABLE IF NOT EXISTS attendance_mark (
		session_id INTEGER NOT NULL REFERENCES attendance_session(id) ON DELETE CASCADE,
		email TEXT NOT NULL,
		name TEXT NOT NULL DEFAULT '',
		state TEXT NOT NULL,
		marked_at TEXT NOT NULL DEFAULT '',
		changed_by TEXT NOT NULL DEFAULT '',
		changed_at TEXT NOT NULL DEFAULT '',
		verified_by TEXT NOT NULL DEFAULT '',
		verified_at TEXT NOT NULL DEFAULT '',
		photo_gone TEXT NOT NULL DEFAULT '',
		PRIMARY KEY (session_id, email)
	);
	CREATE TABLE IF NOT EXISTS attendance_photo (
		session_id INTEGER NOT NULL,
		email TEXT NOT NULL,
		type TEXT NOT NULL,
		data BLOB NOT NULL,
		PRIMARY KEY (session_id, email),
		FOREIGN KEY (session_id, email) REFERENCES attendance_mark(session_id, email) ON DELETE CASCADE
	);`)
	if err != nil {
		return err
	}
	for _, c := range []struct{ table, col string }{
		{"attendance_mark", "retake_by"}, {"attendance_mark", "retake_at"}, {"attendance_photo", "taken_at"},
	} {
		if err := s.addColumn(c.table, c.col, `TEXT NOT NULL DEFAULT ''`); err != nil {
			return err
		}
	}
	return nil
}

// addColumn adds the column to the table when the table has none of that name.
func (s *Store) addColumn(table, col, def string) error {
	var n int
	if err := s.db.QueryRow(`SELECT count(*) FROM pragma_table_info(?) WHERE name = ?`, table, col).Scan(&n); err != nil || n > 0 {
		return err
	}
	_, err := s.db.Exec(`ALTER TABLE ` + table + ` ADD COLUMN ` + col + ` ` + def)
	return err
}

func parseTS(v string) time.Time {
	t, _ := time.Parse(time.RFC3339Nano, v)
	return t
}

const attendanceCols = `id, name, group_id, group_name, starts_at, present_until, late_until, ends_at`

func (s *Store) attendances(ctx context.Context, where string, args ...any) ([]Attendance, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+attendanceCols+` FROM attendance_session `+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Attendance{}
	for rows.Next() {
		var a Attendance
		var st, pu, lu, en string
		if err := rows.Scan(&a.ID, &a.Name, &a.GroupID, &a.Group, &st, &pu, &lu, &en); err != nil {
			return nil, err
		}
		a.StartsAt, a.PresentUntil, a.LateUntil, a.EndsAt = parseTS(st), parseTS(pu), parseTS(lu), parseTS(en)
		out = append(out, a)
	}
	return out, rows.Err()
}

func (s *Store) Attendance(ctx context.Context, id int64) (*Attendance, error) {
	l, err := s.attendances(ctx, `WHERE id = ?`, id)
	if err != nil {
		return nil, err
	}
	if len(l) == 0 {
		return nil, errNoSession
	}
	return &l[0], nil
}

// OnAttendances are the sessions that are on at t, the newest start first.
func (s *Store) OnAttendances(ctx context.Context, t time.Time) ([]Attendance, error) {
	return s.attendances(ctx, `WHERE starts_at <= ? AND ends_at > ? ORDER BY starts_at DESC, id DESC`, ts(t), ts(t))
}

// saveAttendance adds the session (id 0) or changes it, and refuses one that is on at the
// same time as another session of the same students.
func (s *Store) saveAttendance(ctx context.Context, a *Attendance) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var other string
	err = tx.QueryRowContext(ctx, `SELECT name FROM attendance_session WHERE id != ? AND (group_id = ? OR group_id = 0 OR ? = 0)
		AND starts_at < ? AND ends_at > ? LIMIT 1`, a.ID, a.GroupID, a.GroupID, ts(a.EndsAt), ts(a.StartsAt)).Scan(&other)
	if err == nil {
		return fmt.Errorf("%w (%s)", errOverlap, other)
	} else if !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if a.ID == 0 {
		r, err := tx.ExecContext(ctx, `INSERT INTO attendance_session (name, group_id, group_name, starts_at, present_until,
			late_until, ends_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, a.Name, a.GroupID, a.Group, ts(a.StartsAt),
			ts(a.PresentUntil), ts(a.LateUntil), ts(a.EndsAt), ts(time.Now()))
		if err != nil {
			return err
		}
		if a.ID, err = r.LastInsertId(); err != nil {
			return err
		}
	} else {
		r, err := tx.ExecContext(ctx, `UPDATE attendance_session SET name = ?, group_id = ?, group_name = ?, starts_at = ?,
			present_until = ?, late_until = ?, ends_at = ? WHERE id = ?`, a.Name, a.GroupID, a.Group, ts(a.StartsAt),
			ts(a.PresentUntil), ts(a.LateUntil), ts(a.EndsAt), a.ID)
		if err != nil {
			return err
		}
		if n, _ := r.RowsAffected(); n == 0 {
			return errNoSession
		}
	}
	return tx.Commit()
}

func (s *Store) DeleteAttendance(ctx context.Context, id int64) error {
	r, err := s.db.ExecContext(ctx, `DELETE FROM attendance_session WHERE id = ?`, id)
	if err != nil {
		return err
	}
	if n, _ := r.RowsAffected(); n == 0 {
		return errNoSession
	}
	return nil
}

func (s *Store) marks(ctx context.Context, session int64, email string) ([]Mark, error) {
	q := `SELECT m.email, m.name, m.state, m.marked_at, m.changed_by, m.changed_at, m.verified_by, m.verified_at, m.photo_gone,
		m.retake_by, m.retake_at, p.email IS NOT NULL
		FROM attendance_mark m LEFT JOIN attendance_photo p ON p.session_id = m.session_id AND p.email = m.email
		WHERE m.session_id = ?`
	args := []any{session}
	if email != "" {
		q += ` AND m.email = ?`
		args = append(args, email)
	}
	rows, err := s.db.QueryContext(ctx, q+` ORDER BY m.email`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Mark{}
	for rows.Next() {
		var m Mark
		var marked, changed, verified, retake string
		if err := rows.Scan(&m.Email, &m.Name, &m.State, &marked, &m.ChangedBy, &changed, &m.VerifiedBy, &verified, &m.PhotoGone,
			&m.RetakeBy, &retake, &m.Photo); err != nil {
			return nil, err
		}
		m.Marked, m.Changed, m.Verified, m.Retake = parseTS(marked), parseTS(changed), parseTS(verified), parseTS(retake)
		out = append(out, m)
	}
	return out, rows.Err()
}

// MarkOf is the student's mark in the session, or nil.
func (s *Store) MarkOf(ctx context.Context, session int64, email string) (*Mark, error) {
	l, err := s.marks(ctx, session, strings.ToLower(email))
	if err != nil || len(l) == 0 {
		return nil, err
	}
	return &l[0], nil
}

// MarkAttendance marks the student once: an existing mark (the student's or the
// instructor's) stays as it is and comes back. A photo for a mark with a request for a new
// photo takes the old photo's place and ends the request.
func (s *Store) MarkAttendance(ctx context.Context, a *Attendance, email, name string, at time.Time, photoType string, photo []byte) (*Mark, error) {
	email = strings.ToLower(email)
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	r, err := tx.ExecContext(ctx, `INSERT INTO attendance_mark (session_id, email, name, state, marked_at) VALUES (?, ?, ?, ?, ?)
		ON CONFLICT (session_id, email) DO NOTHING`, a.ID, email, name, a.stateAt(at), ts(at))
	if err != nil {
		return nil, err
	}
	if len(photo) > 0 {
		put := false
		if n, _ := r.RowsAffected(); n == 1 {
			put = true
		} else {
			u, err := tx.ExecContext(ctx, `UPDATE attendance_mark SET retake_by = '', retake_at = '', photo_gone = ''
				WHERE session_id = ? AND email = ? AND retake_at != ''`, a.ID, email)
			if err != nil {
				return nil, err
			}
			k, _ := u.RowsAffected()
			put = k == 1
		}
		if put {
			if _, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO attendance_photo (session_id, email, type, data, taken_at)
				VALUES (?, ?, ?, ?, ?)`, a.ID, email, photoType, photo, ts(at)); err != nil {
				return nil, err
			}
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.MarkOf(ctx, a.ID, email)
}

// SetMarks is the instructor's change of the state of these students (email: name).
func (s *Store) SetMarks(ctx context.Context, session int64, students map[string]string, state, by string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	now := ts(time.Now())
	for email, name := range students {
		if _, err := tx.ExecContext(ctx, `INSERT INTO attendance_mark (session_id, email, name, state, changed_by, changed_at)
			VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (session_id, email) DO UPDATE SET state = excluded.state,
			changed_by = excluded.changed_by, changed_at = excluded.changed_at`, session, strings.ToLower(email), name, state, by, now); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// AskRetake asks these students (none: every student of the session with a mark of their
// own) for a new photo and deletes their photo now; it gives the students it asked. A
// student who never sent the form is not asked: the first form takes a photo anyway.
func (s *Store) AskRetake(ctx context.Context, session int64, emails []string, by string) ([]string, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if len(emails) == 0 {
		rows, err := tx.QueryContext(ctx, `SELECT email FROM attendance_mark WHERE session_id = ? AND marked_at != ''`, session)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var e string
			if err := rows.Scan(&e); err != nil {
				rows.Close()
				return nil, err
			}
			emails = append(emails, e)
		}
		rows.Close()
	}
	now := ts(time.Now())
	asked := []string{}
	for _, e := range emails {
		e = strings.ToLower(e)
		r, err := tx.ExecContext(ctx, `UPDATE attendance_mark SET retake_by = ?, retake_at = ?, verified_by = '', verified_at = '',
			photo_gone = '' WHERE session_id = ? AND email = ? AND marked_at != ''`, by, now, session, e)
		if err != nil {
			return nil, err
		}
		if k, _ := r.RowsAffected(); k == 0 {
			continue
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM attendance_photo WHERE session_id = ? AND email = ?`, session, e); err != nil {
			return nil, err
		}
		asked = append(asked, e)
	}
	return asked, tx.Commit()
}

// VerifyPhotos records that the instructor confirmed the identity of these students (none:
// every student of the session with a photo) and deletes their photos; it gives how many.
func (s *Store) VerifyPhotos(ctx context.Context, session int64, emails []string, by string) (int, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	if len(emails) == 0 {
		rows, err := tx.QueryContext(ctx, `SELECT email FROM attendance_photo WHERE session_id = ?`, session)
		if err != nil {
			return 0, err
		}
		for rows.Next() {
			var e string
			if err := rows.Scan(&e); err != nil {
				rows.Close()
				return 0, err
			}
			emails = append(emails, e)
		}
		rows.Close()
	}
	now := ts(time.Now())
	n := 0
	for _, e := range emails {
		r, err := tx.ExecContext(ctx, `UPDATE attendance_mark SET verified_by = ?, verified_at = ?,
			photo_gone = CASE WHEN EXISTS (SELECT 1 FROM attendance_photo p WHERE p.session_id = ? AND p.email = ?) THEN ? ELSE photo_gone END
			WHERE session_id = ? AND email = ?`, by, now, session, strings.ToLower(e), photoVerified, session, strings.ToLower(e))
		if err != nil {
			return 0, err
		}
		if k, _ := r.RowsAffected(); k == 0 {
			continue
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM attendance_photo WHERE session_id = ? AND email = ?`, session, strings.ToLower(e)); err != nil {
			return 0, err
		}
		n++
	}
	return n, tx.Commit()
}

// ExpirePhotos deletes the photos taken before the time; it gives how many.
func (s *Store) ExpirePhotos(ctx context.Context, before time.Time) (int, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	const old = `SELECT p.session_id, p.email FROM attendance_photo p JOIN attendance_mark m
		ON m.session_id = p.session_id AND m.email = p.email
		WHERE (CASE WHEN p.taken_at != '' THEN p.taken_at ELSE m.marked_at END) < ?`
	if _, err := tx.ExecContext(ctx, `UPDATE attendance_mark SET photo_gone = ? WHERE (session_id, email) IN (`+old+`)`,
		photoExpired, ts(before)); err != nil {
		return 0, err
	}
	r, err := tx.ExecContext(ctx, `DELETE FROM attendance_photo WHERE (session_id, email) IN (`+old+`)`, ts(before))
	if err != nil {
		return 0, err
	}
	n, _ := r.RowsAffected()
	return int(n), tx.Commit()
}

func (s *Store) Photo(ctx context.Context, session int64, email string) (string, []byte, error) {
	var typ string
	var data []byte
	err := s.db.QueryRowContext(ctx, `SELECT type, data FROM attendance_photo WHERE session_id = ? AND email = ?`,
		session, strings.ToLower(email)).Scan(&typ, &data)
	return typ, data, err
}

func (s *Store) attendanceCounts(ctx context.Context) (map[int64]map[string]int, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT session_id, state, count(*) FROM attendance_mark GROUP BY session_id, state`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int64]map[string]int{}
	for rows.Next() {
		var id int64
		var state string
		var n int
		if err := rows.Scan(&id, &state, &n); err != nil {
			return nil, err
		}
		if out[id] == nil {
			out[id] = map[string]int{}
		}
		out[id][state] = n
	}
	return out, rows.Err()
}

// groupFilter says who is in group id (0: every student).
func (s *server) groupFilter(ctx context.Context, id int64) (func(email string) bool, error) {
	return s.forStudents(ctx, &Poll{GroupID: id})
}

// attendanceFor is the session that is on now for the student, or nil.
func (s *server) attendanceFor(ctx context.Context, email string, now time.Time) (*Attendance, error) {
	on, err := s.store.OnAttendances(ctx, now)
	if err != nil || len(on) == 0 {
		return nil, err
	}
	email = strings.ToLower(email)
	for i := range on {
		in, err := s.groupFilter(ctx, on[i].GroupID)
		if err != nil {
			return nil, err
		}
		if in(email) {
			return &on[i], nil
		}
	}
	return nil, nil
}

// studentAttendance is what /api/student/me says about the session that is on.
func (s *server) studentAttendance(ctx context.Context, email string) (map[string]any, error) {
	a, err := s.attendanceFor(ctx, email, time.Now())
	if err != nil || a == nil {
		return nil, err
	}
	m, err := s.store.MarkOf(ctx, a.ID, email)
	if err != nil {
		return nil, err
	}
	out := map[string]any{"id": a.ID, "name": a.Name, "endsAt": a.EndsAt, "mark": nil, "photoHours": int(s.photoTTL().Hours())}
	if m != nil {
		out["mark"] = m.studentJSON()
	}
	return out, nil
}

func (s *server) photoTTL() time.Duration {
	if s.attPhotoTTL > 0 {
		return s.attPhotoTTL
	}
	return attendancePhotoTTL
}

// readPhoto checks the photo and gives its type.
func readPhoto(r *http.Request) (string, []byte, error) {
	data, err := io.ReadAll(io.LimitReader(r.Body, attendancePhotoMax+1))
	if err != nil {
		return "", nil, err
	}
	if len(data) > attendancePhotoMax {
		return "", nil, errors.New("the photo is too big")
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return "", nil, errors.New("the photo is not a JPEG or PNG image")
	}
	if cfg.Width < 16 || cfg.Height < 16 || cfg.Width > attendancePixMax || cfg.Height > attendancePixMax {
		return "", nil, errors.New("the photo has a bad size")
	}
	return "image/" + format, data, nil
}

func (s *server) studentAttendanceRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/student/attendance/{id}", func(w http.ResponseWriter, r *http.Request) {
		email := strings.ToLower(r.Header.Get("X-Forwarded-Email"))
		if email == "" {
			http.Error(w, "no user", http.StatusUnauthorized)
			return
		}
		now := time.Now()
		a, err := s.attendanceFor(r.Context(), email, now)
		if err != nil {
			storeErr(w, err)
			return
		}
		if a == nil || a.ID != pathID(r) {
			http.Error(w, errSessionClosed.Error(), http.StatusConflict)
			return
		}
		var typ string
		var photo []byte
		if r.URL.Query().Get("nophoto") != "1" {
			if typ, photo, err = readPhoto(r); err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
		}
		_, name := s.nameOf(r.Context(), email)
		m, err := s.store.MarkAttendance(r.Context(), a, email, name, now, typ, photo)
		if err != nil {
			storeErr(w, err)
			return
		}
		log.Printf("attendance: %s in %q: %s (photo %t)", email, a.Name, m.State, m.Photo)
		tab := r.URL.Query().Get("tab")
		if !tabIDRe.MatchString(tab) {
			tab = ""
		}
		c := Choice{Email: email, Name: name, Practice: a.Name, Tab: tab, IP: clientIP(r), UserAgent: r.UserAgent(), At: now}
		if err := s.store.Add(r.Context(), c); err != nil {
			log.Printf("store: %v", err)
		} else if tab != "" {
			go s.retitleTab(email, tab, a.Name)
			go s.retitleDesktops(email, tab, a.Name)
		}
		writeJSON(w, m.studentJSON())
	})
}

// practiceAllowed says whether the student may choose this workshop now: the session's
// name while one is on, else one of the workshops.
func (s *server) practiceAllowed(ctx context.Context, email, practice string) (bool, error) {
	a, err := s.attendanceFor(ctx, email, time.Now())
	if err != nil {
		return false, err
	}
	if a != nil {
		return practice == a.Name, nil
	}
	return contains(s.practices, practice), nil
}

type attendanceIn struct {
	Name         string    `json:"name"`
	Group        int64     `json:"group"`
	StartsAt     time.Time `json:"startsAt"`
	PresentUntil time.Time `json:"presentUntil"`
	LateUntil    time.Time `json:"lateUntil"`
	EndsAt       time.Time `json:"endsAt"`
}

// badInput is a field the instructor must change.
type badInput struct{ msg string }

func (b badInput) Error() string { return b.msg }

func (s *server) attendanceFrom(ctx context.Context, in *attendanceIn) (*Attendance, error) {
	in.Name = strings.TrimSpace(in.Name)
	switch {
	case in.Name == "" || len([]rune(in.Name)) > attendanceNameMax:
		return nil, badInput{fmt.Sprintf("the name must have 1 to %d characters", attendanceNameMax)}
	case in.StartsAt.IsZero() || in.EndsAt.IsZero() || in.PresentUntil.IsZero() || in.LateUntil.IsZero():
		return nil, badInput{"give the four times"}
	case !in.StartsAt.Before(in.PresentUntil) || in.LateUntil.Before(in.PresentUntil) || in.EndsAt.Before(in.LateUntil):
		return nil, badInput{"the times must be in order: start, end of present, end of late, end"}
	case in.EndsAt.Sub(in.StartsAt) > attendanceSpanMax:
		return nil, badInput{"a session lasts at most 24 hours"}
	}
	a := &Attendance{Name: in.Name, GroupID: in.Group, Group: "All students", StartsAt: in.StartsAt.UTC(),
		PresentUntil: in.PresentUntil.UTC(), LateUntil: in.LateUntil.UTC(), EndsAt: in.EndsAt.UTC()}
	if in.Group != 0 {
		groups, err := s.store.Groups(ctx)
		if err != nil {
			return nil, err
		}
		a.Group = ""
		for _, g := range groups {
			if g.ID == in.Group {
				a.Group = g.Name
			}
		}
		if a.Group == "" {
			return nil, errNoGroup
		}
	}
	return a, nil
}

// attendanceList is the session's students: the group's members and anyone with a mark.
func (s *server) attendanceList(ctx context.Context, a *Attendance, now time.Time) ([]Mark, error) {
	marks, err := s.store.marks(ctx, a.ID, "")
	if err != nil {
		return nil, err
	}
	students, err := s.rosterStudents(ctx)
	if err != nil {
		return nil, err
	}
	in, err := s.groupFilter(ctx, a.GroupID)
	if err != nil {
		return nil, err
	}
	names := map[string]string{}
	by := map[string]Mark{}
	for _, st := range students {
		names[st.Email] = st.Name
		if in(st.Email) {
			by[st.Email] = Mark{Email: st.Email, Name: st.Name}
		}
	}
	if a.GroupID != 0 {
		groups, err := s.store.Groups(ctx)
		if err != nil {
			return nil, err
		}
		for _, g := range groups {
			if g.ID == a.GroupID {
				for _, e := range g.Members {
					if _, ok := by[e]; !ok {
						by[e] = Mark{Email: e, Name: names[e]}
					}
				}
			}
		}
	}
	for _, m := range marks {
		if n := names[m.Email]; n != "" {
			m.Name = n
		}
		by[m.Email] = m
	}
	out := make([]Mark, 0, len(by))
	for _, m := range by {
		if m.State == "" && !now.Before(a.LateUntil) {
			m.State = stateAbsent // never came: absent once the late window is over
		}
		out = append(out, m)
	}
	sort.Slice(out, func(i, j int) bool {
		ni, nj := strings.ToLower(out[i].Name), strings.ToLower(out[j].Name)
		if ni == "" {
			ni = out[i].Email
		}
		if nj == "" {
			nj = out[j].Email
		}
		return ni < nj
	})
	return out, nil
}

func attendanceErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, errNoSession):
		http.Error(w, err.Error(), http.StatusNotFound)
	case errors.Is(err, errOverlap):
		http.Error(w, err.Error(), http.StatusConflict)
	default:
		storeErr(w, err)
	}
}

func (s *server) adminAttendanceRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/attendance", func(w http.ResponseWriter, r *http.Request) {
		l, err := s.store.attendances(r.Context(), `ORDER BY starts_at DESC, id DESC LIMIT 500`)
		if err == nil {
			var counts map[int64]map[string]int
			if counts, err = s.store.attendanceCounts(r.Context()); err == nil {
				for i := range l {
					l[i].Counts = counts[l[i].ID]
					if l[i].Counts == nil {
						l[i].Counts = map[string]int{}
					}
				}
			}
		}
		var groups []Group
		if err == nil {
			groups, err = s.store.Groups(r.Context())
		}
		if err != nil {
			storeErr(w, err)
			return
		}
		type groupRef struct {
			ID      int64  `json:"id"`
			Name    string `json:"name"`
			Members int    `json:"members"`
		}
		refs := make([]groupRef, 0, len(groups))
		for _, g := range groups {
			refs = append(refs, groupRef{g.ID, g.Name, len(g.Members)})
		}
		writeJSON(w, map[string]any{"sessions": l, "groups": refs, "now": time.Now()})
	})
	save := func(id int64) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			var in attendanceIn
			if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&in); err != nil {
				http.Error(w, "bad body", http.StatusBadRequest)
				return
			}
			a, err := s.attendanceFrom(r.Context(), &in)
			var bad badInput
			if errors.As(err, &bad) {
				http.Error(w, bad.Error(), http.StatusBadRequest)
				return
			} else if err != nil {
				storeErr(w, err)
				return
			}
			if id == -1 {
				a.ID = pathID(r)
			}
			if err := s.store.saveAttendance(r.Context(), a); err != nil {
				attendanceErr(w, err)
				return
			}
			log.Printf("attendance: %s saved session %d %q", r.Header.Get("X-Forwarded-Preferred-Username"), a.ID, a.Name)
			s.att.forget(a.ID) // a changed start reaches the pages again
			writeJSON(w, a)
		}
	}
	mux.HandleFunc("POST /api/attendance", save(0))
	mux.HandleFunc("PUT /api/attendance/{id}", save(-1))
	mux.HandleFunc("DELETE /api/attendance/{id}", func(w http.ResponseWriter, r *http.Request) {
		if err := s.store.DeleteAttendance(r.Context(), pathID(r)); err != nil {
			attendanceErr(w, err)
			return
		}
		s.att.forget(pathID(r))
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("GET /api/attendance/{id}", func(w http.ResponseWriter, r *http.Request) {
		a, err := s.store.Attendance(r.Context(), pathID(r))
		if err != nil {
			attendanceErr(w, err)
			return
		}
		now := time.Now()
		l, err := s.attendanceList(r.Context(), a, now)
		if err != nil {
			storeErr(w, err)
			return
		}
		writeJSON(w, map[string]any{"session": a, "students": l, "now": now, "photoHours": int(s.photoTTL().Hours())})
	})
	mux.HandleFunc("GET /api/attendance/{id}/csv", func(w http.ResponseWriter, r *http.Request) {
		a, err := s.store.Attendance(r.Context(), pathID(r))
		if err != nil {
			attendanceErr(w, err)
			return
		}
		l, err := s.attendanceList(r.Context(), a, time.Now())
		if err != nil {
			storeErr(w, err)
			return
		}
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="attendance-%d.csv"`, a.ID))
		cw := csv.NewWriter(w)
		_ = cw.Write([]string{"session", "email", "name", "state", "marked", "photo", "changed by", "changed"})
		tm := func(t time.Time) string {
			if t.IsZero() {
				return ""
			}
			return t.UTC().Format(time.RFC3339)
		}
		for _, m := range l {
			photo := "no"
			if m.Photo {
				photo = "yes"
			}
			_ = cw.Write([]string{a.Name, m.Email, csvSafe(m.Name), m.State, tm(m.Marked), photo, m.ChangedBy, tm(m.Changed)})
		}
		cw.Flush()
	})
	mux.HandleFunc("PUT /api/attendance/{id}/marks/{email}", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			State string `json:"state"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 1024)).Decode(&in); err != nil ||
			!contains([]string{statePresent, stateLate, stateAbsent, stateExcused}, in.State) {
			http.Error(w, "bad state", http.StatusBadRequest)
			return
		}
		a, err := s.store.Attendance(r.Context(), pathID(r))
		if err != nil {
			attendanceErr(w, err)
			return
		}
		email := strings.ToLower(r.PathValue("email"))
		if !strings.Contains(email, "@") {
			http.Error(w, "bad email", http.StatusBadRequest)
			return
		}
		by := r.Header.Get("X-Forwarded-Preferred-Username")
		_, name := s.nameOf(r.Context(), email)
		if err := s.store.SetMarks(r.Context(), a.ID, map[string]string{email: name}, in.State, by); err != nil {
			storeErr(w, err)
			return
		}
		log.Printf("attendance: %s set %s to %s in session %d", by, email, in.State, a.ID)
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("POST /api/attendance/{id}/marks", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Emails []string `json:"emails"`
			State  string   `json:"state"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 256<<10)).Decode(&in); err != nil ||
			!contains([]string{statePresent, stateLate, stateAbsent, stateExcused}, in.State) || len(in.Emails) == 0 {
			http.Error(w, "give the emails and a state", http.StatusBadRequest)
			return
		}
		a, err := s.store.Attendance(r.Context(), pathID(r))
		if err != nil {
			attendanceErr(w, err)
			return
		}
		students := map[string]string{}
		for _, e := range in.Emails {
			e = strings.ToLower(strings.TrimSpace(e))
			if !strings.Contains(e, "@") {
				http.Error(w, "bad email", http.StatusBadRequest)
				return
			}
			_, students[e] = s.nameOf(r.Context(), e)
		}
		by := r.Header.Get("X-Forwarded-Preferred-Username")
		if err := s.store.SetMarks(r.Context(), a.ID, students, in.State, by); err != nil {
			storeErr(w, err)
			return
		}
		log.Printf("attendance: %s set %d students to %s in session %d", by, len(students), in.State, a.ID)
		writeJSON(w, map[string]int{"changed": len(students)})
	})
	mux.HandleFunc("POST /api/attendance/{id}/retake", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Emails []string `json:"emails"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 256<<10)).Decode(&in); err != nil && !errors.Is(err, io.EOF) {
			http.Error(w, "bad body", http.StatusBadRequest)
			return
		}
		a, err := s.store.Attendance(r.Context(), pathID(r))
		if err != nil {
			attendanceErr(w, err)
			return
		}
		if !a.on(time.Now()) {
			http.Error(w, errSessionClosed.Error(), http.StatusConflict)
			return
		}
		by := r.Header.Get("X-Forwarded-Preferred-Username")
		asked, err := s.store.AskRetake(r.Context(), a.ID, in.Emails, by)
		if err != nil {
			storeErr(w, err)
			return
		}
		log.Printf("attendance: %s asked %d students for a new photo in session %d", by, len(asked), a.ID)
		s.noticeAgain(r.Context(), a.ID, asked)
		writeJSON(w, map[string]int{"asked": len(asked)})
	})
	mux.HandleFunc("POST /api/attendance/{id}/verify", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Emails []string `json:"emails"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 256<<10)).Decode(&in); err != nil && !errors.Is(err, io.EOF) {
			http.Error(w, "bad body", http.StatusBadRequest)
			return
		}
		a, err := s.store.Attendance(r.Context(), pathID(r))
		if err != nil {
			attendanceErr(w, err)
			return
		}
		by := r.Header.Get("X-Forwarded-Preferred-Username")
		n, err := s.store.VerifyPhotos(r.Context(), a.ID, in.Emails, by)
		if err != nil {
			storeErr(w, err)
			return
		}
		log.Printf("attendance: %s confirmed %d students in session %d; their photos are deleted", by, n, a.ID)
		writeJSON(w, map[string]int{"verified": n})
	})
	mux.HandleFunc("GET /api/attendance/{id}/photos/{email}", func(w http.ResponseWriter, r *http.Request) {
		typ, data, err := s.store.Photo(r.Context(), pathID(r), r.PathValue("email"))
		if errors.Is(err, sql.ErrNoRows) {
			http.Error(w, "no photo", http.StatusNotFound)
			return
		} else if err != nil {
			storeErr(w, err)
			return
		}
		w.Header().Set("Content-Type", typ)
		w.Header().Set("Cache-Control", "private, no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		_, _ = w.Write(data)
	})
}

// csvSafe keeps a spreadsheet from reading a name as a formula.
func csvSafe(v string) string {
	if v != "" && strings.ContainsRune("=+-@\t\r", rune(v[0])) {
		return "'" + v
	}
	return v
}

// attNotices remembers which pages got {type: "attendance"} for a session.
type attNotices struct {
	mu   sync.Mutex
	sent map[int64]map[*ctlPage]bool
}

func (n *attNotices) first(id int64, p *ctlPage) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.sent == nil {
		n.sent = map[int64]map[*ctlPage]bool{}
	}
	if n.sent[id] == nil {
		n.sent[id] = map[*ctlPage]bool{}
	}
	if n.sent[id][p] {
		return false
	}
	n.sent[id][p] = true
	return true
}

// unsend lets these pages get the session's notice again.
func (n *attNotices) unsend(id int64, pages []*ctlPage) {
	n.mu.Lock()
	defer n.mu.Unlock()
	for _, p := range pages {
		delete(n.sent[id], p)
	}
}

func (n *attNotices) forget(id int64) {
	n.mu.Lock()
	defer n.mu.Unlock()
	delete(n.sent, id)
}

// keep drops the sessions that are not on any more.
func (n *attNotices) keep(on map[int64]bool) {
	n.mu.Lock()
	defer n.mu.Unlock()
	for id := range n.sent {
		if !on[id] {
			delete(n.sent, id)
		}
	}
}

// noticeAgain tells the open pages of these students again (a request for a new photo).
func (s *server) noticeAgain(ctx context.Context, id int64, emails []string) {
	all := s.ctl.connected()
	pages := map[string][]*ctlPage{}
	for _, e := range emails {
		if l := all[e]; len(l) > 0 {
			pages[e] = l
			s.att.unsend(id, l)
		}
	}
	if len(pages) > 0 {
		s.notifyAttendance(ctx, pages)
	}
}

// notifyAttendance tells the open pages of the students without a mark (or with a request
// for a new photo) that a session is on, once for each page.
func (s *server) notifyAttendance(ctx context.Context, only map[string][]*ctlPage) {
	on, err := s.store.OnAttendances(ctx, time.Now())
	if err != nil {
		log.Printf("attendance: %v", err)
		return
	}
	live := map[int64]bool{}
	pages := only
	if pages == nil {
		pages = s.ctl.connected()
	}
	done := map[string]bool{} // a student gets the newest session only
	for i := range on {
		a := &on[i]
		live[a.ID] = true
		in, err := s.groupFilter(ctx, a.GroupID)
		if err != nil {
			log.Printf("attendance: %v", err)
			continue
		}
		for email, l := range pages {
			if done[email] || !in(email) {
				continue
			}
			done[email] = true
			if m, err := s.store.MarkOf(ctx, a.ID, email); err != nil || (m != nil && !m.retake()) {
				continue
			}
			for _, p := range l {
				if s.att.first(a.ID, p) {
					go p.send(ctlMsg{Type: "attendance"})
				}
			}
		}
	}
	if only == nil {
		s.att.keep(live)
	}
}

func (s *server) watchAttendance(ctx context.Context) {
	t := time.NewTicker(attendanceTick)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			s.notifyAttendance(ctx, nil)
			if n, err := s.store.ExpirePhotos(ctx, time.Now().Add(-s.photoTTL())); err != nil {
				log.Printf("attendance: %v", err)
			} else if n > 0 {
				log.Printf("attendance: deleted %d photos older than %s", n, s.photoTTL())
			}
		}
	}
}
