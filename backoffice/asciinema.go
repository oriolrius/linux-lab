// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib"
)

// Asciinema is the backoffice's side of the asciinema server: each student
// gets an account there (found by email, else created) and a CLI install id
// (a row in `clis`), with which the backoffice opens one live stream per
// terminal through the server's API, as the asciinema CLI would. The
// account and the install id are made in the server's database (it has no
// API for them); everything about streams goes through the API.
type Asciinema struct {
	db      *sql.DB      // the server's PostgreSQL (role with SELECT/INSERT on users and clis)
	api     string       // the server, internal URL (ASCIINEMA_API, http://<host>:4000)
	public  string       // its public URL, for links (ASCIINEMA_URL)
	http    *http.Client // API calls
	mu      sync.Mutex   // EnsureAccount: one at a time
	nameMax int
}

// Account is a student's asciinema account and the install id the backoffice uses for it.
type Account struct {
	Email     string    `json:"email"`
	UserID    int64     `json:"userId"`
	Username  string    `json:"username"`
	InstallID string    `json:"-"`
	Created   bool      `json:"created"` // made by the backoffice (else it was there)
	At        time.Time `json:"at"`
}

// NewStream is what the server answers when a stream is created.
type NewStream struct {
	ID          int64  `json:"id"`
	URL         string `json:"url"`
	ProducerURL string `json:"ws_producer_url"`
	RunToken    string `json:"run_token"`
	Title       string `json:"title"`
}

// PublicToken is the last part of the stream's URL (/s/<token>).
func (s NewStream) PublicToken() string {
	return s.URL[strings.LastIndex(s.URL, "/")+1:]
}

// ProducerToken is the last part of the producer URL (/ws/S/<token>).
func (s NewStream) ProducerToken() string {
	u := s.ProducerURL
	if i := strings.IndexByte(u, '?'); i >= 0 {
		u = u[:i]
	}
	return u[strings.LastIndex(u, "/")+1:]
}

// StreamState is the server's view of a stream.
type StreamState struct {
	ID       int64      `json:"id"`
	Live     bool       `json:"live"`
	Viewers  int        `json:"viewers"`
	Activity *time.Time `json:"lastActivity,omitempty"`
}

// Recording is an asciicast the server made from a stream run.
type Recording struct {
	ID       int64     `json:"id"`
	StreamID int64     `json:"streamId"`
	Token    string    `json:"-"`
	Duration float64   `json:"duration"`
	Cols     int       `json:"cols"`
	Rows     int       `json:"rows"`
	At       time.Time `json:"at"`
}

func OpenAsciinema(dsn, api, public string) (*Asciinema, error) {
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(4)
	db.SetConnMaxIdleTime(5 * time.Minute)
	return &Asciinema{db: db, api: strings.TrimRight(api, "/"), public: strings.TrimRight(public, "/"),
		http: &http.Client{Timeout: 15 * time.Second}, nameMax: 30}, nil
}

var nonName = regexp.MustCompile(`[^a-z0-9]+`)

// usernameFor makes an asciinema username from an email's local part: [a-z0-9-], no leading or trailing dash.
func usernameFor(email string, max int) string {
	local := strings.ToLower(email)
	if i := strings.IndexByte(local, '@'); i >= 0 {
		local = local[:i]
	}
	u := strings.Trim(nonName.ReplaceAllString(local, "-"), "-")
	if len(u) > max {
		u = strings.Trim(u[:max], "-")
	}
	if u == "" {
		u = "student"
	}
	return u
}

func uuid4() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

// EnsureAccount gives the student's account and an install id: the cached
// one when its CLI row is still valid, else the user found by email (or a new
// one) and a new install id for it.
func (a *Asciinema) EnsureAccount(ctx context.Context, st *Store, email, name string) (*Account, error) {
	email = strings.ToLower(strings.TrimSpace(email))
	a.mu.Lock()
	defer a.mu.Unlock()
	if acc, err := st.Account(ctx, email); err != nil {
		return nil, err
	} else if acc != nil {
		var ok bool
		err := a.db.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM clis c JOIN users u ON u.id = c.user_id
			WHERE c.token = $1 AND c.revoked_at IS NULL AND u.id = $2 AND lower(u.email) = $3)`, acc.InstallID, acc.UserID, email).Scan(&ok)
		if err != nil {
			return nil, err
		}
		if ok {
			return acc, nil
		}
	}
	tx, err := a.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	acc := &Account{Email: email, At: time.Now()}
	var username sql.NullString
	err = tx.QueryRowContext(ctx, `SELECT id, username FROM users WHERE lower(email) = $1`, email).Scan(&acc.UserID, &username)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		base := usernameFor(email, a.nameMax)
		for i := 0; ; i++ {
			u := base
			if i > 0 {
				u = fmt.Sprintf("%s-%d", base, i+1)
			}
			var taken bool
			if err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM users WHERE lower(username) = $1)`, u).Scan(&taken); err != nil {
				return nil, err
			}
			if !taken {
				acc.Username = u
				break
			}
			if i > 100 {
				return nil, fmt.Errorf("no free username for %s", email)
			}
		}
		err = tx.QueryRowContext(ctx, `INSERT INTO users (email, name, username, inserted_at, updated_at)
			VALUES ($1, NULLIF($2, ''), $3, now() at time zone 'utc', now() at time zone 'utc') RETURNING id`,
			email, name, acc.Username).Scan(&acc.UserID)
		if err != nil {
			return nil, fmt.Errorf("create user: %w", err)
		}
		acc.Created = true
	case err != nil:
		return nil, err
	default:
		acc.Username = username.String
	}
	acc.InstallID = uuid4()
	if _, err := tx.ExecContext(ctx, `INSERT INTO clis (user_id, token, inserted_at, updated_at)
		VALUES ($1, $2, now() at time zone 'utc', now() at time zone 'utc')`, acc.UserID, acc.InstallID); err != nil {
		return nil, fmt.Errorf("create cli: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	if err := st.PutAccount(ctx, acc); err != nil {
		return nil, err
	}
	return acc, nil
}

func (a *Asciinema) call(ctx context.Context, method, path, installID string, body, out any) error {
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, a.api+path, rd)
	if err != nil {
		return err
	}
	req.SetBasicAuth("", installID)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "linux-lab-backoffice")
	resp, err := a.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<16))
	if resp.StatusCode/100 != 2 {
		return fmt.Errorf("asciinema %s %s: HTTP %d %s", method, path, resp.StatusCode, trunc(string(b), 200))
	}
	if out != nil {
		return json.Unmarshal(b, out)
	}
	return nil
}

// CreateStream opens a live stream run for the account.
func (a *Asciinema) CreateStream(ctx context.Context, installID, title string, cols, rows int) (*NewStream, error) {
	var s NewStream
	body := map[string]any{"live": true, "title": title, "term_type": "xterm-256color", "shell": "/bin/sh",
		"visibility": "unlisted"}
	if err := a.call(ctx, http.MethodPost, "/api/v1/streams", installID, body, &s); err != nil {
		return nil, err
	}
	if s.ProducerURL == "" || s.RunToken == "" {
		return nil, fmt.Errorf("asciinema: stream %d without a producer url or run token", s.ID)
	}
	return &s, nil
}

// SetTitle renames a stream.
func (a *Asciinema) SetTitle(ctx context.Context, installID string, id int64, title string) error {
	return a.call(ctx, http.MethodPatch, fmt.Sprintf("/api/v1/streams/%d", id), installID, map[string]any{"title": title}, nil)
}

// States reads the server's live flags and viewer counts of streams.
func (a *Asciinema) States(ctx context.Context, ids []int64) (map[int64]StreamState, error) {
	out := map[int64]StreamState{}
	if len(ids) == 0 {
		return out, nil
	}
	rows, err := a.db.QueryContext(ctx, `SELECT id, live, coalesce(current_viewer_count, 0), last_activity_at
		FROM streams WHERE id = ANY($1)`, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var s StreamState
		var at sql.NullTime
		if err := rows.Scan(&s.ID, &s.Live, &s.Viewers, &at); err != nil {
			return nil, err
		}
		if at.Valid {
			t := at.Time
			s.Activity = &t
		}
		out[s.ID] = s
	}
	return out, rows.Err()
}

// Recordings lists the asciicasts made from the streams, oldest first.
func (a *Asciinema) Recordings(ctx context.Context, ids []int64) ([]Recording, error) {
	out := []Recording{}
	if len(ids) == 0 {
		return out, nil
	}
	rows, err := a.db.QueryContext(ctx, `SELECT id, stream_id, secret_token, duration, term_cols, term_rows, inserted_at
		FROM asciicasts WHERE stream_id = ANY($1) AND archived_at IS NULL ORDER BY id`, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var r Recording
		if err := rows.Scan(&r.ID, &r.StreamID, &r.Token, &r.Duration, &r.Cols, &r.Rows, &r.At); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// RecordingToken gives the secret token of a recording made from one of the backoffice's streams.
func (a *Asciinema) RecordingToken(ctx context.Context, id int64) (token string, streamID int64, err error) {
	err = a.db.QueryRowContext(ctx, `SELECT secret_token, coalesce(stream_id, 0) FROM asciicasts WHERE id = $1`, id).Scan(&token, &streamID)
	return
}

// producerURL is where the page's stream goes: the server's producer endpoint, internal.
func (a *Asciinema) producerURL(producerToken, runToken string) *url.URL {
	u, _ := url.Parse(a.api + "/ws/S/" + url.PathEscape(producerToken))
	u.RawQuery = url.Values{"run_token": {runToken}}.Encode()
	return u
}

// consumerURL is where a viewer's stream comes from.
func (a *Asciinema) consumerURL(publicToken string) *url.URL {
	u, _ := url.Parse(a.api + "/ws/s/" + url.PathEscape(publicToken))
	return u
}

// Title names a stream: student email, practice, stream id and start time (UTC).
func streamTitle(email, practice string, id int64, at time.Time) string {
	if practice == "" {
		practice = "no-practice"
	}
	return fmt.Sprintf("%s · %s · %d · %s", email, practice, id, at.UTC().Format("2006-01-02T15:04:05Z"))
}
