// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

// The list of students and their groups, for the polls (polls.go): a deck sends its
// polls to one group. A group is a set of emails; a student can be in several.
//
// The students are the ones the backoffice knows (their activity, Keycloak's users) and
// the ones that the instructor adds here by email, before their first visit. A student
// added here gets no account: the login is the identity provider's.
//
//   - GET /api/groups: {"groups": [...], "students": [...]}
//   - POST /api/groups {name, students?}: a group, with its students in the same step (an import)
//   - PUT /api/groups/{id} {name}, DELETE /api/groups/{id}
//   - POST /api/groups/{id}/members {students: [{email, name}]}: adds them, and puts the
//     ones that nobody knows in the list
//   - POST /api/groups/{id}/move {emails, to, copy}: to another group; copy keeps them here too
//   - POST /api/groups/{id}/remove {emails}, DELETE /api/groups/{id}/members/{email}
//   - PUT /api/roster/{email} {email, name}: the name that the backoffice shows; the email of a
//     student added here only (the login gives the others' email)
//   - DELETE /api/roster/{email}: takes a student out of the list and the groups
//
// A name given here wins over the one of the login.
package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/mail"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	groupNameMax    = 80
	groupMembersMax = 2000 // students in one request
)

// Group is a set of students.
type Group struct {
	ID      int64    `json:"id"`
	Name    string   `json:"name"`
	Members []string `json:"members"`
}

// RosterStudent is a student that the instructor can put in a group.
type RosterStudent struct {
	Email  string `json:"email"`
	Name   string `json:"name"`
	Online bool   `json:"online"`
	// Added: known only from this list (no activity, no account), so it can be deleted from it.
	Added bool `json:"added"`
}

type newStudent struct {
	Email string `json:"email"`
	Name  string `json:"name"`
}

var (
	errGroupName = errors.New("a group with this name exists")
	errNoGroup   = errors.New("no such group")
)

func (s *Store) Groups(ctx context.Context) ([]Group, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT g.id, g.name, coalesce(m.email, '') FROM student_group g
		LEFT JOIN student_group_member m ON m.group_id = g.id ORDER BY g.name COLLATE NOCASE, g.id, m.email`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Group{}
	for rows.Next() {
		var id int64
		var name, email string
		if err := rows.Scan(&id, &name, &email); err != nil {
			return nil, err
		}
		if len(out) == 0 || out[len(out)-1].ID != id {
			out = append(out, Group{ID: id, Name: name, Members: []string{}})
		}
		if email != "" {
			g := &out[len(out)-1]
			g.Members = append(g.Members, email)
		}
	}
	return out, rows.Err()
}

func uniqueName(err error) error {
	if err != nil && strings.Contains(err.Error(), "UNIQUE constraint failed: student_group.name") {
		return errGroupName
	}
	return err
}

// AddGroup makes a group with these students, all or nothing.
func (s *Store) AddGroup(ctx context.Context, name string, l []newStudent) (int64, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()
	r, err := tx.ExecContext(ctx, `INSERT INTO student_group (name, created_at) VALUES (?, ?)`, name, ts(time.Now()))
	if err != nil {
		return 0, uniqueName(err)
	}
	id, err := r.LastInsertId()
	if err != nil {
		return 0, err
	}
	if err := addMembers(ctx, tx, id, l); err != nil {
		return 0, err
	}
	return id, tx.Commit()
}

func (s *Store) RenameGroup(ctx context.Context, id int64, name string) error {
	return oneRow(s.db.ExecContext(ctx, `UPDATE student_group SET name = ? WHERE id = ?`, name, id))
}

func (s *Store) DeleteGroup(ctx context.Context, id int64) error {
	return oneRow(s.db.ExecContext(ctx, `DELETE FROM student_group WHERE id = ?`, id))
}

func oneRow(r sql.Result, err error) error {
	if err != nil {
		return uniqueName(err)
	}
	if n, err := r.RowsAffected(); err != nil || n == 0 {
		return errors.Join(err, errNoGroup)
	}
	return nil
}

// AddMembers puts students in a group, and in the list (a name given here wins over an empty one).
func (s *Store) AddMembers(ctx context.Context, group int64, l []newStudent) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := groupExists(ctx, tx, group); err != nil {
		return err
	}
	if err := addMembers(ctx, tx, group, l); err != nil {
		return err
	}
	return tx.Commit()
}

func groupExists(ctx context.Context, tx *sql.Tx, id int64) error {
	var one int
	err := tx.QueryRowContext(ctx, `SELECT 1 FROM student_group WHERE id = ?`, id).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return errNoGroup
	}
	return err
}

func addMembers(ctx context.Context, tx *sql.Tx, group int64, l []newStudent) error {
	for _, n := range l {
		if _, err := tx.ExecContext(ctx, `INSERT INTO student_roster (email, name, added_at) VALUES (?, ?, ?)
			ON CONFLICT(email) DO UPDATE SET name = CASE WHEN excluded.name = '' THEN name ELSE excluded.name END`,
			n.Email, n.Name, ts(time.Now())); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO student_group_member (group_id, email) VALUES (?, ?)`,
			group, n.Email); err != nil {
			return err
		}
	}
	return nil
}

// MoveMembers puts students of one group in another; with copy they stay in the first too.
func (s *Store) MoveMembers(ctx context.Context, from, to int64, emails []string, copy bool) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, g := range []int64{from, to} {
		if err := groupExists(ctx, tx, g); err != nil {
			return err
		}
	}
	for _, e := range emails {
		if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO student_group_member (group_id, email) VALUES (?, ?)`, to, e); err != nil {
			return err
		}
		if copy || from == to {
			continue
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM student_group_member WHERE group_id = ? AND email = ?`, from, e); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *Store) RemoveMembers(ctx context.Context, group int64, emails []string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, e := range emails {
		if _, err := tx.ExecContext(ctx, `DELETE FROM student_group_member WHERE group_id = ? AND email = ?`, group, e); err != nil {
			return err
		}
	}
	return tx.Commit()
}

var errStudentEmail = errors.New("a student with this email exists")

// EditStudent sets a student's name and, when to is not old, the email in the list and the groups.
func (s *Store) EditStudent(ctx context.Context, old, to, name string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `INSERT INTO student_roster (email, name, added_at) VALUES (?, ?, ?)
		ON CONFLICT(email) DO UPDATE SET name = excluded.name`, old, name, ts(time.Now())); err != nil {
		return err
	}
	if to != old {
		if _, err := tx.ExecContext(ctx, `UPDATE student_roster SET email = ? WHERE email = ?`, to, old); err != nil {
			if strings.Contains(err.Error(), "UNIQUE") {
				return errStudentEmail
			}
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT OR IGNORE INTO student_group_member (group_id, email)
			SELECT group_id, ? FROM student_group_member WHERE email = ?`, to, old); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM student_group_member WHERE email = ?`, old); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *Store) RemoveMember(ctx context.Context, group int64, email string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM student_group_member WHERE group_id = ? AND email = ?`, group, strings.ToLower(email))
	return err
}

// DeleteFromRoster takes a student out of the list and of every group.
func (s *Store) DeleteFromRoster(ctx context.Context, email string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	email = strings.ToLower(email)
	for _, q := range []string{`DELETE FROM student_group_member WHERE email = ?`, `DELETE FROM student_roster WHERE email = ?`} {
		if _, err := tx.ExecContext(ctx, q, email); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *Store) roster(ctx context.Context) (map[string]string, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT email, name FROM student_roster`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var e, n string
		if err := rows.Scan(&e, &n); err != nil {
			return nil, err
		}
		out[e] = n
	}
	return out, rows.Err()
}

// rosterStudents is every student that can be in a group, by name.
func (s *server) rosterStudents(ctx context.Context) ([]RosterStudent, error) {
	by := map[string]*RosterStudent{}
	put := func(email, name string, added bool) {
		email = strings.ToLower(email)
		if email == "" {
			return
		}
		x := by[email]
		if x != nil && added && name != "" {
			x.Name = name
			return
		}
		if x == nil {
			x = &RosterStudent{Email: email, Added: added}
			by[email] = x
		}
		if name != "" {
			x.Name = name
		}
		x.Added = x.Added && added
	}
	known, err := s.store.Students(ctx)
	if err != nil {
		return nil, err
	}
	for _, k := range known {
		put(k.Email, k.Name, false)
	}
	s.kcMu.Lock()
	users := s.kcData.Users
	s.kcMu.Unlock()
	for _, u := range users {
		put(u.Email, strings.TrimSpace(u.FirstName+" "+u.LastName), false)
	}
	added, err := s.store.roster(ctx)
	if err != nil {
		return nil, err
	}
	for e, n := range added { // last: the instructor's name wins
		put(e, n, true)
	}
	live, _, _ := s.presence.Snapshot(time.Now())
	for _, u := range live {
		put(u.Email, "", false)
		by[u.Email].Online = true
	}
	out := make([]RosterStudent, 0, len(by))
	for _, x := range by {
		out = append(out, *x)
	}
	label := func(x RosterStudent) string {
		if x.Name != "" {
			return strings.ToLower(x.Name)
		}
		return x.Email
	}
	sort.Slice(out, func(i, j int) bool {
		if a, b := label(out[i]), label(out[j]); a != b {
			return a < b
		}
		return out[i].Email < out[j].Email
	})
	return out, nil
}

// cleanStudents checks the emails of a request; the error names the first bad one.
func cleanStudents(l []newStudent) (out []newStudent, err error) {
	for _, n := range l {
		e := strings.ToLower(strings.TrimSpace(n.Email))
		a, err := mail.ParseAddress(e)
		// "|" separates the email from the tab in the pages' keys (control.go).
		if err != nil || a.Address != e || len(e) > 254 || strings.ContainsAny(e, "|\"") {
			return nil, fmt.Errorf("not an email address: %q", trunc(n.Email, 100))
		}
		out = append(out, newStudent{Email: e, Name: trunc(strings.TrimSpace(n.Name), 200)})
	}
	return out, nil
}

// pushPolls gives the students whose page is open the open polls and the live slides of their groups now.
func (s *server) pushPolls(ctx context.Context, l []newStudent) {
	pages := s.ctl.connected()
	for _, n := range l {
		for _, p := range pages[n.Email] {
			s.pushOpenPolls(ctx, n.Email, p)
			s.pushSlides(ctx, n.Email, p)
		}
	}
}

func pathID(r *http.Request) int64 {
	id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
	return id
}

// storeErr answers a failed change of a group.
func storeErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, errGroupName), errors.Is(err, errStudentEmail):
		http.Error(w, err.Error(), http.StatusConflict)
	case errors.Is(err, errNoGroup):
		http.Error(w, err.Error(), http.StatusNotFound)
	default:
		http.Error(w, err.Error(), http.StatusInternalServerError)
	}
}

func (s *server) adminGroupRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/groups", func(w http.ResponseWriter, r *http.Request) {
		groups, err := s.store.Groups(r.Context())
		if err != nil {
			storeErr(w, err)
			return
		}
		students, err := s.rosterStudents(r.Context())
		if err != nil {
			storeErr(w, err)
			return
		}
		writeJSON(w, map[string]any{"groups": groups, "students": students})
	})
	name := func(w http.ResponseWriter, r *http.Request) string {
		var in struct {
			Name string `json:"name"`
		}
		err := json.NewDecoder(io.LimitReader(r.Body, 2048)).Decode(&in)
		in.Name = strings.Join(strings.Fields(in.Name), " ")
		if err != nil || in.Name == "" || len(in.Name) > groupNameMax {
			http.Error(w, "bad group name", http.StatusBadRequest)
			return ""
		}
		return in.Name
	}
	mux.HandleFunc("POST /api/groups", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Name     string       `json:"name"`
			Students []newStudent `json:"students"`
		}
		err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&in)
		in.Name = strings.Join(strings.Fields(in.Name), " ")
		if err != nil || in.Name == "" || len(in.Name) > groupNameMax || len(in.Students) > groupMembersMax {
			http.Error(w, "bad group name", http.StatusBadRequest)
			return
		}
		l, err := cleanStudents(in.Students)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		id, err := s.store.AddGroup(r.Context(), in.Name, l)
		if err != nil {
			storeErr(w, err)
			return
		}
		s.pushPolls(r.Context(), l)
		members := []string{}
		for _, n := range l {
			members = append(members, n.Email)
		}
		writeJSON(w, Group{ID: id, Name: in.Name, Members: members})
	})
	mux.HandleFunc("PUT /api/groups/{id}", func(w http.ResponseWriter, r *http.Request) {
		n := name(w, r)
		if n == "" {
			return
		}
		if err := s.store.RenameGroup(r.Context(), pathID(r), n); err != nil {
			storeErr(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("DELETE /api/groups/{id}", func(w http.ResponseWriter, r *http.Request) {
		open, err := s.store.OpenPolls(r.Context())
		if err != nil {
			storeErr(w, err)
			return
		}
		for _, p := range open { // nobody could answer them after this
			if p.GroupID == pathID(r) {
				if err := s.closePoll(r.Context(), p.ID); err != nil {
					storeErr(w, err)
					return
				}
			}
		}
		if err := s.store.DeleteGroup(r.Context(), pathID(r)); err != nil {
			storeErr(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("POST /api/groups/{id}/members", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Students []newStudent `json:"students"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&in); err != nil || len(in.Students) == 0 || len(in.Students) > groupMembersMax {
			http.Error(w, "bad body", http.StatusBadRequest)
			return
		}
		l, err := cleanStudents(in.Students)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		if err := s.store.AddMembers(r.Context(), pathID(r), l); err != nil {
			storeErr(w, err)
			return
		}
		s.pushPolls(r.Context(), l)
		w.WriteHeader(http.StatusNoContent)
	})
	emails := func(w http.ResponseWriter, r *http.Request, in any, l *[]string) bool {
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(in); err != nil || len(*l) == 0 || len(*l) > groupMembersMax {
			http.Error(w, "bad body", http.StatusBadRequest)
			return false
		}
		for i, e := range *l {
			(*l)[i] = strings.ToLower(strings.TrimSpace(e))
		}
		return true
	}
	mux.HandleFunc("POST /api/groups/{id}/move", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Emails []string `json:"emails"`
			To     int64    `json:"to"`
			Copy   bool     `json:"copy"`
		}
		if !emails(w, r, &in, &in.Emails) {
			return
		}
		if err := s.store.MoveMembers(r.Context(), pathID(r), in.To, in.Emails, in.Copy); err != nil {
			storeErr(w, err)
			return
		}
		l := make([]newStudent, len(in.Emails))
		for i, e := range in.Emails {
			l[i].Email = e
		}
		s.pushPolls(r.Context(), l)
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("POST /api/groups/{id}/remove", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Emails []string `json:"emails"`
		}
		if !emails(w, r, &in, &in.Emails) {
			return
		}
		if err := s.store.RemoveMembers(r.Context(), pathID(r), in.Emails); err != nil {
			storeErr(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("PUT /api/roster/{email}", func(w http.ResponseWriter, r *http.Request) {
		var in newStudent
		if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&in); err != nil {
			http.Error(w, "bad body", http.StatusBadRequest)
			return
		}
		l, err := cleanStudents([]newStudent{{Email: r.PathValue("email")}, in})
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		old, to := l[0].Email, l[1].Email
		if to != old {
			all, err := s.rosterStudents(r.Context())
			if err != nil {
				storeErr(w, err)
				return
			}
			for _, x := range all {
				switch {
				case x.Email == old && !x.Added:
					http.Error(w, "this student has used the lab: the login gives the email", http.StatusConflict)
					return
				case x.Email == to:
					http.Error(w, errStudentEmail.Error(), http.StatusConflict)
					return
				}
			}
		}
		if err := s.store.EditStudent(r.Context(), old, to, l[1].Name); err != nil {
			storeErr(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("DELETE /api/groups/{id}/members/{email}", func(w http.ResponseWriter, r *http.Request) {
		if err := s.store.RemoveMember(r.Context(), pathID(r), r.PathValue("email")); err != nil {
			storeErr(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("DELETE /api/roster/{email}", func(w http.ResponseWriter, r *http.Request) {
		if err := s.store.DeleteFromRoster(r.Context(), r.PathValue("email")); err != nil {
			storeErr(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
}
