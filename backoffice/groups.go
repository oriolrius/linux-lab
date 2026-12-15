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
//   - POST /api/groups {name}, PUT /api/groups/{id} {name}, DELETE /api/groups/{id}
//   - POST /api/groups/{id}/members {students: [{email, name}]}: adds them, and puts the
//     ones that nobody knows in the list
//   - DELETE /api/groups/{id}/members/{email}
//   - DELETE /api/roster/{email}: takes a student added here out of the list and the groups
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

func (s *Store) AddGroup(ctx context.Context, name string) (int64, error) {
	r, err := s.db.ExecContext(ctx, `INSERT INTO student_group (name, created_at) VALUES (?, ?)`, name, ts(time.Now()))
	if err != nil {
		return 0, uniqueName(err)
	}
	return r.LastInsertId()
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
	var one int
	if err := tx.QueryRowContext(ctx, `SELECT 1 FROM student_group WHERE id = ?`, group).Scan(&one); errors.Is(err, sql.ErrNoRows) {
		return errNoGroup
	} else if err != nil {
		return err
	}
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
		if x == nil {
			x = &RosterStudent{Email: email, Added: added}
			by[email] = x
		}
		if name != "" {
			x.Name = name
		}
		x.Added = x.Added && added
	}
	added, err := s.store.roster(ctx)
	if err != nil {
		return nil, err
	}
	for e, n := range added {
		put(e, n, true)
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

func pathID(r *http.Request) int64 {
	id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
	return id
}

// storeErr answers a failed change of a group.
func storeErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, errGroupName):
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
		n := name(w, r)
		if n == "" {
			return
		}
		id, err := s.store.AddGroup(r.Context(), n)
		if err != nil {
			storeErr(w, err)
			return
		}
		writeJSON(w, Group{ID: id, Name: n, Members: []string{}})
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
		// A new member whose page is open gets the group's open poll now.
		pages := s.ctl.connected()
		for _, n := range l {
			for _, p := range pages[n.Email] {
				s.pushOpenPolls(r.Context(), n.Email, p)
			}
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
