// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

// Store keeps the students' answers to the welcome form (one row per answer).
type Store struct{ db *sql.DB }

// Choice is one answer of the welcome form.
type Choice struct {
	ID        int64     `json:"id"`
	Email     string    `json:"email"`
	Name      string    `json:"name"`
	Practice  string    `json:"practice"`
	Tab       string    `json:"tab"`
	IP        string    `json:"ip"`
	UserAgent string    `json:"userAgent"`
	At        time.Time `json:"at"`
}

func OpenStore(path string) (*Store, error) {
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)&_pragma=secure_delete(1)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	_, err = db.Exec(`CREATE TABLE IF NOT EXISTS practice_choice (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		email TEXT NOT NULL,
		name TEXT NOT NULL DEFAULT '',
		practice TEXT NOT NULL,
		tab TEXT NOT NULL DEFAULT '',
		ip TEXT NOT NULL DEFAULT '',
		user_agent TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL
	);
	CREATE INDEX IF NOT EXISTS practice_choice_email ON practice_choice(email, id);
	CREATE INDEX IF NOT EXISTS practice_choice_tab ON practice_choice(tab, id);
	CREATE TABLE IF NOT EXISTS asciinema_account (
		email TEXT PRIMARY KEY,
		user_id INTEGER NOT NULL,
		username TEXT NOT NULL,
		install_id TEXT NOT NULL,
		created INTEGER NOT NULL DEFAULT 0,
		at TEXT NOT NULL
	);
	CREATE TABLE IF NOT EXISTS terminal_stream (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		email TEXT NOT NULL,
		name TEXT NOT NULL DEFAULT '',
		tab TEXT NOT NULL,
		term INTEGER NOT NULL,
		term_name TEXT NOT NULL DEFAULT '',
		practice TEXT NOT NULL DEFAULT '',
		stream_id INTEGER NOT NULL,
		public_token TEXT NOT NULL,
		producer_token TEXT NOT NULL,
		run_token TEXT NOT NULL,
		title TEXT NOT NULL,
		ip TEXT NOT NULL DEFAULT '',
		user_agent TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL,
		connected_at TEXT NOT NULL DEFAULT '',
		ended_at TEXT NOT NULL DEFAULT '',
		connections INTEGER NOT NULL DEFAULT 0
	);
	CREATE INDEX IF NOT EXISTS terminal_stream_email ON terminal_stream(email, id);
	CREATE INDEX IF NOT EXISTS terminal_stream_tab ON terminal_stream(tab);
	CREATE TABLE IF NOT EXISTS tailnet_key (
		key_id TEXT PRIMARY KEY,
		email TEXT NOT NULL,
		hostname TEXT NOT NULL,
		created_at TEXT NOT NULL
	);
	CREATE TABLE IF NOT EXISTS tailnet_node (
		email TEXT PRIMARY KEY,
		state TEXT NOT NULL,
		updated_at TEXT NOT NULL
	);
	CREATE TABLE IF NOT EXISTS litellm_key (
		token TEXT PRIMARY KEY,
		email TEXT NOT NULL,
		key TEXT NOT NULL DEFAULT '',
		alias TEXT NOT NULL,
		created_at TEXT NOT NULL,
		revoked_at TEXT NOT NULL DEFAULT ''
	);
	CREATE INDEX IF NOT EXISTS litellm_key_email ON litellm_key(email);`)
	if err != nil {
		db.Close()
		return nil, err
	}
	st := &Store{db: db}
	err = st.migrateDesktops()
	if err == nil {
		err = st.migrateClips()
	}
	if err == nil {
		err = st.migratePolls()
	}
	if err == nil {
		err = st.migrateAttendance()
	}
	if err == nil {
		err = st.migrateSlides()
	}
	if err == nil {
		err = st.migratePresentations() // after the polls and the slides: it adds a column to both
	}
	if err != nil {
		db.Close()
		return nil, err
	}
	return st, nil
}

func (s *Store) Add(ctx context.Context, c Choice) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO practice_choice (email, name, practice, tab, ip, user_agent, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)`, strings.ToLower(c.Email), c.Name, c.Practice, c.Tab, c.IP, trunc(c.UserAgent, 300),
		c.At.UTC().Format(time.RFC3339Nano))
	return err
}

func (s *Store) scan(rows *sql.Rows, err error) ([]Choice, error) {
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Choice{}
	for rows.Next() {
		var c Choice
		var at string
		if err := rows.Scan(&c.ID, &c.Email, &c.Name, &c.Practice, &c.Tab, &c.IP, &c.UserAgent, &at); err != nil {
			return nil, err
		}
		c.At, _ = time.Parse(time.RFC3339Nano, at)
		out = append(out, c)
	}
	return out, rows.Err()
}

const choiceCols = `id, email, name, practice, tab, ip, user_agent, created_at`

// Recent returns the newest answers first.
func (s *Store) Recent(ctx context.Context, limit int) ([]Choice, error) {
	return s.scan(s.db.QueryContext(ctx, `SELECT `+choiceCols+` FROM practice_choice ORDER BY id DESC LIMIT ?`, limit))
}

// Latest returns each student's newest answer.
func (s *Store) Latest(ctx context.Context) ([]Choice, error) {
	return s.scan(s.db.QueryContext(ctx, `SELECT `+choiceCols+` FROM practice_choice
		WHERE id IN (SELECT MAX(id) FROM practice_choice GROUP BY email) ORDER BY id DESC`))
}

// LastFor returns the student's newest answer, or nil.
func (s *Store) LastFor(ctx context.Context, email string) (*Choice, error) {
	cs, err := s.scan(s.db.QueryContext(ctx, `SELECT `+choiceCols+` FROM practice_choice WHERE email = ? ORDER BY id DESC LIMIT 1`,
		strings.ToLower(email)))
	if err != nil || len(cs) == 0 {
		return nil, err
	}
	return &cs[0], nil
}

func ts(t time.Time) string { return t.UTC().Format(time.RFC3339Nano) }

func pts(s string) *time.Time {
	if s == "" {
		return nil
	}
	t, err := time.Parse(time.RFC3339Nano, s)
	if err != nil {
		return nil
	}
	return &t
}

// Account gives the cached asciinema account of a student, or nil.
func (s *Store) Account(ctx context.Context, email string) (*Account, error) {
	var a Account
	var at string
	err := s.db.QueryRowContext(ctx, `SELECT email, user_id, username, install_id, created, at FROM asciinema_account WHERE email = ?`,
		strings.ToLower(email)).Scan(&a.Email, &a.UserID, &a.Username, &a.InstallID, &a.Created, &at)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	a.At, _ = time.Parse(time.RFC3339Nano, at)
	return &a, nil
}

func (s *Store) PutAccount(ctx context.Context, a *Account) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO asciinema_account (email, user_id, username, install_id, created, at)
		VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET user_id = excluded.user_id, username = excluded.username,
		install_id = excluded.install_id, created = asciinema_account.created OR excluded.created, at = excluded.at`,
		strings.ToLower(a.Email), a.UserID, a.Username, a.InstallID, a.Created, ts(a.At))
	return err
}

// Accounts lists the cached accounts by email.
func (s *Store) Accounts(ctx context.Context) (map[string]Account, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT email, user_id, username, created, at FROM asciinema_account`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]Account{}
	for rows.Next() {
		var a Account
		var at string
		if err := rows.Scan(&a.Email, &a.UserID, &a.Username, &a.Created, &at); err != nil {
			return nil, err
		}
		a.At, _ = time.Parse(time.RFC3339Nano, at)
		out[a.Email] = a
	}
	return out, rows.Err()
}

// TermStream is one terminal of one page load, streamed to asciinema.
type TermStream struct {
	ID            int64      `json:"id"`
	Email         string     `json:"email"`
	Name          string     `json:"name"`
	Tab           string     `json:"tab"`
	Term          int        `json:"term"`
	TermName      string     `json:"termName"`
	Practice      string     `json:"practice"`
	StreamID      int64      `json:"streamId"`
	PublicToken   string     `json:"-"`
	ProducerToken string     `json:"-"`
	RunToken      string     `json:"-"`
	Title         string     `json:"title"`
	IP            string     `json:"ip"`
	UserAgent     string     `json:"userAgent"`
	Created       time.Time  `json:"created"`
	Connected     *time.Time `json:"connected,omitempty"`
	Ended         *time.Time `json:"ended,omitempty"`
	Connections   int        `json:"connections"`
	Streaming     bool       `json:"streaming"` // the page's producer connection is open now
}

func (s *Store) AddStream(ctx context.Context, t *TermStream) error {
	r, err := s.db.ExecContext(ctx, `INSERT INTO terminal_stream (email, name, tab, term, term_name, practice, stream_id,
		public_token, producer_token, run_token, title, ip, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		strings.ToLower(t.Email), t.Name, t.Tab, t.Term, t.TermName, t.Practice, t.StreamID, t.PublicToken, t.ProducerToken,
		t.RunToken, t.Title, t.IP, trunc(t.UserAgent, 300), ts(t.Created))
	if err != nil {
		return err
	}
	t.ID, err = r.LastInsertId()
	return err
}

const streamCols = `id, email, name, tab, term, term_name, practice, stream_id, public_token, producer_token, run_token,
	title, ip, user_agent, created_at, connected_at, ended_at, connections`

func (s *Store) streams(ctx context.Context, where string, args ...any) ([]TermStream, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+streamCols+` FROM terminal_stream `+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []TermStream{}
	for rows.Next() {
		var t TermStream
		var created, connected, ended string
		if err := rows.Scan(&t.ID, &t.Email, &t.Name, &t.Tab, &t.Term, &t.TermName, &t.Practice, &t.StreamID, &t.PublicToken,
			&t.ProducerToken, &t.RunToken, &t.Title, &t.IP, &t.UserAgent, &created, &connected, &ended, &t.Connections); err != nil {
			return nil, err
		}
		if c := pts(created); c != nil {
			t.Created = *c
		}
		t.Connected, t.Ended = pts(connected), pts(ended)
		out = append(out, t)
	}
	return out, rows.Err()
}

func (s *Store) Stream(ctx context.Context, id int64) (*TermStream, error) {
	l, err := s.streams(ctx, `WHERE id = ?`, id)
	if err != nil || len(l) == 0 {
		return nil, err
	}
	return &l[0], nil
}

func (s *Store) StreamsOf(ctx context.Context, email string) ([]TermStream, error) {
	return s.streams(ctx, `WHERE email = ? ORDER BY id DESC`, strings.ToLower(email))
}

func (s *Store) StreamsOfTab(ctx context.Context, tab, email string) ([]TermStream, error) {
	return s.streams(ctx, `WHERE tab = ? AND email = ? ORDER BY id`, tab, strings.ToLower(email))
}

// OpenStreams are the streams whose producer connection has not ended (or ended in the last `since`).
func (s *Store) RecentStreams(ctx context.Context, since time.Time) ([]TermStream, error) {
	return s.streams(ctx, `WHERE ended_at = '' OR ended_at >= ? ORDER BY id DESC`, ts(since))
}

func (s *Store) StreamConnected(ctx context.Context, id int64, at time.Time) error {
	_, err := s.db.ExecContext(ctx, `UPDATE terminal_stream SET connected_at = CASE WHEN connected_at = '' THEN ? ELSE connected_at END,
		ended_at = '', connections = connections + 1 WHERE id = ?`, ts(at), id)
	return err
}

func (s *Store) StreamEnded(ctx context.Context, id int64, at time.Time) error {
	_, err := s.db.ExecContext(ctx, `UPDATE terminal_stream SET ended_at = ? WHERE id = ?`, ts(at), id)
	return err
}

func (s *Store) SetStreamPractice(ctx context.Context, id int64, practice, title string) error {
	_, err := s.db.ExecContext(ctx, `UPDATE terminal_stream SET practice = ?, title = ? WHERE id = ?`, practice, title, id)
	return err
}

// PracticeOfTab gives the practice chosen in a page load, or "".
func (s *Store) PracticeOfTab(ctx context.Context, tab, email string) (string, error) {
	var p string
	err := s.db.QueryRowContext(ctx, `SELECT practice FROM practice_choice WHERE tab = ? AND email = ? ORDER BY id DESC LIMIT 1`,
		tab, strings.ToLower(email)).Scan(&p)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return p, err
}

// ChoicesOf lists a student's answers, newest first.
func (s *Store) ChoicesOf(ctx context.Context, email string) ([]Choice, error) {
	return s.scan(s.db.QueryContext(ctx, `SELECT `+choiceCols+` FROM practice_choice WHERE email = ? ORDER BY id DESC`,
		strings.ToLower(email)))
}

// Students lists every email the backoffice knows (answers or streams) with counts.
type StudentRow struct {
	Email    string     `json:"email"`
	Name     string     `json:"name"`
	Practice string     `json:"practice"`
	Streams  int        `json:"streams"`
	Desktops int        `json:"desktops"`
	Answers  int        `json:"answers"`
	Last     *time.Time `json:"last,omitempty"`
}

func (s *Store) Students(ctx context.Context) ([]StudentRow, error) {
	rows, err := s.db.QueryContext(ctx, `
		WITH e AS (
			SELECT email, name, created_at AS at, 1 AS st, 0 AS an, 0 AS dk FROM terminal_stream
			UNION ALL SELECT email, name, created_at, 0, 1, 0 FROM practice_choice
			UNION ALL SELECT email, name, created_at, 0, 0, 1 FROM desktop_session)
		SELECT e.email, max(e.name), sum(e.st), sum(e.an), sum(e.dk), max(e.at),
			coalesce((SELECT practice FROM practice_choice p WHERE p.email = e.email ORDER BY id DESC LIMIT 1), '')
		FROM e GROUP BY e.email ORDER BY max(e.at) DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []StudentRow{}
	for rows.Next() {
		var r StudentRow
		var last string
		if err := rows.Scan(&r.Email, &r.Name, &r.Streams, &r.Answers, &r.Desktops, &last, &r.Practice); err != nil {
			return nil, err
		}
		r.Last = pts(last)
		out = append(out, r)
	}
	return out, rows.Err()
}

// DesktopSession is one publisher connection of a console page: its screen,
// once a second, through Kurento, recorded to a WebM file (desktop.go).
type DesktopSession struct {
	ID        int64      `json:"id"`
	Email     string     `json:"email"`
	Name      string     `json:"name"`
	Tab       string     `json:"tab"`
	Practice  string     `json:"practice"`
	Title     string     `json:"title"`
	IP        string     `json:"ip"`
	UserAgent string     `json:"userAgent"`
	Created   time.Time  `json:"created"`
	Connected *time.Time `json:"connected,omitempty"`
	Ended     *time.Time `json:"ended,omitempty"`
	Raw       string     `json:"-"`
	File      string     `json:"file,omitempty"`
	Bytes     int64      `json:"bytes"`
	Duration  float64    `json:"duration"`
	Status    string     `json:"status"` // live, processing, ready, empty, failed
	Error     string     `json:"error,omitempty"`
}

func (s *Store) migrateDesktops() error {
	_, err := s.db.Exec(`CREATE TABLE IF NOT EXISTS desktop_session (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		email TEXT NOT NULL,
		name TEXT NOT NULL DEFAULT '',
		tab TEXT NOT NULL,
		practice TEXT NOT NULL DEFAULT '',
		title TEXT NOT NULL DEFAULT '',
		ip TEXT NOT NULL DEFAULT '',
		user_agent TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL,
		connected_at TEXT NOT NULL DEFAULT '',
		ended_at TEXT NOT NULL DEFAULT '',
		raw TEXT NOT NULL DEFAULT '',
		file TEXT NOT NULL DEFAULT '',
		bytes INTEGER NOT NULL DEFAULT 0,
		duration REAL NOT NULL DEFAULT 0,
		status TEXT NOT NULL DEFAULT 'live',
		error TEXT NOT NULL DEFAULT ''
	);
	CREATE INDEX IF NOT EXISTS desktop_session_email ON desktop_session(email, id);
	CREATE INDEX IF NOT EXISTS desktop_session_tab ON desktop_session(tab);`)
	return err
}

func (s *Store) AddDesktop(ctx context.Context, d *DesktopSession) error {
	r, err := s.db.ExecContext(ctx, `INSERT INTO desktop_session (email, name, tab, practice, title, ip, user_agent, created_at, status)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, strings.ToLower(d.Email), d.Name, d.Tab, d.Practice, d.Title, d.IP,
		trunc(d.UserAgent, 300), ts(d.Created), d.Status)
	if err != nil {
		return err
	}
	d.ID, err = r.LastInsertId()
	return err
}

const desktopCols = `id, email, name, tab, practice, title, ip, user_agent, created_at, connected_at, ended_at, raw, file,
	bytes, duration, status, error`

func (s *Store) desktops(ctx context.Context, where string, args ...any) ([]DesktopSession, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+desktopCols+` FROM desktop_session `+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []DesktopSession{}
	for rows.Next() {
		var d DesktopSession
		var created, connected, ended string
		if err := rows.Scan(&d.ID, &d.Email, &d.Name, &d.Tab, &d.Practice, &d.Title, &d.IP, &d.UserAgent, &created, &connected,
			&ended, &d.Raw, &d.File, &d.Bytes, &d.Duration, &d.Status, &d.Error); err != nil {
			return nil, err
		}
		if c := pts(created); c != nil {
			d.Created = *c
		}
		d.Connected, d.Ended = pts(connected), pts(ended)
		out = append(out, d)
	}
	return out, rows.Err()
}

func (s *Store) Desktop(ctx context.Context, id int64) (*DesktopSession, error) {
	l, err := s.desktops(ctx, `WHERE id = ?`, id)
	if err != nil || len(l) == 0 {
		return nil, err
	}
	return &l[0], nil
}

func (s *Store) DesktopsOf(ctx context.Context, email string) ([]DesktopSession, error) {
	return s.desktops(ctx, `WHERE email = ? ORDER BY id DESC`, strings.ToLower(email))
}

func (s *Store) DesktopsOfTab(ctx context.Context, tab, email string) ([]DesktopSession, error) {
	return s.desktops(ctx, `WHERE tab = ? AND email = ? ORDER BY id`, tab, strings.ToLower(email))
}

// UnfinishedDesktops are the sessions a restart cut (live or processing).
func (s *Store) UnfinishedDesktops(ctx context.Context) ([]DesktopSession, error) {
	return s.desktops(ctx, `WHERE status IN ('live', 'processing') ORDER BY id`)
}

func (s *Store) SetDesktopTitle(ctx context.Context, id int64, practice, title string) error {
	_, err := s.db.ExecContext(ctx, `UPDATE desktop_session SET practice = ?, title = ? WHERE id = ?`, practice, title, id)
	return err
}

func (s *Store) SetDesktopRaw(ctx context.Context, id int64, raw string) error {
	_, err := s.db.ExecContext(ctx, `UPDATE desktop_session SET raw = ? WHERE id = ?`, raw, id)
	return err
}

func (s *Store) DesktopConnected(ctx context.Context, id int64, at time.Time) error {
	_, err := s.db.ExecContext(ctx, `UPDATE desktop_session SET connected_at = ? WHERE id = ?`, ts(at), id)
	return err
}

func (s *Store) DesktopEnded(ctx context.Context, id int64, at time.Time) error {
	_, err := s.db.ExecContext(ctx, `UPDATE desktop_session SET ended_at = ? WHERE id = ? AND ended_at = ''`, ts(at), id)
	return err
}

func (s *Store) DesktopStatus(ctx context.Context, id int64, status string) error {
	_, err := s.db.ExecContext(ctx, `UPDATE desktop_session SET status = ? WHERE id = ?`, status, id)
	return err
}

func (s *Store) DesktopDone(ctx context.Context, id int64, status, file string, bytes int64, dur float64, msg string) error {
	_, err := s.db.ExecContext(ctx, `UPDATE desktop_session SET status = ?, file = ?, bytes = ?, duration = ?, error = ?,
		ended_at = CASE WHEN ended_at = '' THEN ? ELSE ended_at END WHERE id = ?`, status, file, bytes, dur, msg, ts(time.Now()), id)
	return err
}

func (s *Store) DeleteDesktop(ctx context.Context, id int64) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM desktop_session WHERE id = ?`, id)
	return err
}

// AddTailnetKey records which student a headscale pre-auth key (by its id) was made for.
func (s *Store) AddTailnetKey(ctx context.Context, id, email, host string, at time.Time) error {
	_, err := s.db.ExecContext(ctx, `INSERT OR REPLACE INTO tailnet_key (key_id, email, hostname, created_at) VALUES (?, ?, ?, ?)`, id, email, host, ts(at))
	return err
}

// TailnetState gives the student's node identity (the page's Tailscale ControlState, JSON), or "".
func (s *Store) TailnetState(ctx context.Context, email string) (string, error) {
	var st string
	err := s.db.QueryRowContext(ctx, `SELECT state FROM tailnet_node WHERE email = ?`, email).Scan(&st)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return st, err
}

// SetTailnetState keeps the student's node identity; "" forgets it.
func (s *Store) SetTailnetState(ctx context.Context, email, state string, at time.Time) error {
	if state == "" {
		_, err := s.db.ExecContext(ctx, `DELETE FROM tailnet_node WHERE email = ?`, email)
		return err
	}
	_, err := s.db.ExecContext(ctx, `INSERT INTO tailnet_node (email, state, updated_at) VALUES (?, ?, ?)
		ON CONFLICT(email) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`, email, state, ts(at))
	return err
}

// LLMKey is a student's LiteLLM key (codewhale.go). Key is empty once it is revoked.
type LLMKey struct {
	Email   string
	Key     string
	Token   string // LiteLLM's hash of the key
	Alias   string
	Created time.Time
	Revoked time.Time
}

// SetLLMKey records the student's new key.
func (s *Store) SetLLMKey(ctx context.Context, k LLMKey) error {
	_, err := s.db.ExecContext(ctx, `INSERT OR REPLACE INTO litellm_key (token, email, key, alias, created_at) VALUES (?, ?, ?, ?, ?)`,
		k.Token, k.Email, k.Key, k.Alias, ts(k.Created))
	return err
}

// RevokeLLMKey marks the student's current key revoked and forgets the key (its hash stays).
func (s *Store) RevokeLLMKey(ctx context.Context, email string, at time.Time) error {
	_, err := s.db.ExecContext(ctx, `UPDATE litellm_key SET key = '', revoked_at = ? WHERE email = ? AND revoked_at = ''`, ts(at), email)
	return err
}

func (s *Store) llmKeys(ctx context.Context, where string, args ...any) ([]LLMKey, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT token, email, key, alias, created_at, revoked_at FROM litellm_key `+where+` ORDER BY created_at`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []LLMKey
	for rows.Next() {
		var k LLMKey
		var c, r string
		if err := rows.Scan(&k.Token, &k.Email, &k.Key, &k.Alias, &c, &r); err != nil {
			return out, err
		}
		k.Created, _ = time.Parse(time.RFC3339Nano, c)
		k.Revoked, _ = time.Parse(time.RFC3339Nano, r)
		out = append(out, k)
	}
	return out, rows.Err()
}

// LLMKey gives the student's current key, or nil.
func (s *Store) LLMKey(ctx context.Context, email string) (*LLMKey, error) {
	ks, err := s.llmKeys(ctx, `WHERE email = ? AND revoked_at = ''`, email)
	if err != nil || len(ks) == 0 {
		return nil, err
	}
	return &ks[len(ks)-1], nil
}

// LLMKeys gives every key, revoked ones too (their usage stays the student's).
func (s *Store) LLMKeys(ctx context.Context) ([]LLMKey, error) { return s.llmKeys(ctx, "") }

// ClipTotal is the stored desktop clips of one student.
type ClipTotal struct {
	Email    string  `json:"email"`
	Sessions int     `json:"sessions"`
	Clips    int     `json:"clips"`
	Bytes    int64   `json:"bytes"`
	Seconds  float64 `json:"seconds"`
	Last     string  `json:"last,omitempty"` // when the newest clip started
}

// ClipTotals gives the stored clips by student (all, or one email), the largest first.
func (s *Store) ClipTotals(ctx context.Context, email string) ([]ClipTotal, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT d.email, COUNT(DISTINCT d.id), COUNT(*), COALESCE(SUM(c.bytes), 0), COALESCE(SUM(c.duration), 0), MAX(c.started_at)
		FROM desktop_clip c JOIN desktop_session d ON d.id = c.session_id
		WHERE c.status = 'stored' AND (? = '' OR d.email = ?) GROUP BY d.email ORDER BY 4 DESC, d.email`, email, email)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ClipTotal{}
	for rows.Next() {
		var v ClipTotal
		if err := rows.Scan(&v.Email, &v.Sessions, &v.Clips, &v.Bytes, &v.Seconds, &v.Last); err != nil {
			return out, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// TailnetStudent is what the backoffice keeps of a student's tailnet use.
type TailnetStudent struct {
	Email   string `json:"email"`
	Host    string `json:"host"`              // the node's host name (tailnetHost)
	Keys    int    `json:"keys"`              // pre-auth keys made for the student
	LastKey string `json:"lastKey,omitempty"` // when the last one was made
	SavedAt string `json:"savedAt,omitempty"` // when the kept node identity last changed; "": none kept
}

// TailnetStudents gives every student with a pre-auth key or a kept node identity, by email.
func (s *Store) TailnetStudents(ctx context.Context) ([]TailnetStudent, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT e.email, COALESCE(k.n, 0), COALESCE(k.last, ''), COALESCE(n.updated_at, '')
		FROM (SELECT email FROM tailnet_key UNION SELECT email FROM tailnet_node) e
		LEFT JOIN (SELECT email, COUNT(*) n, MAX(created_at) last FROM tailnet_key GROUP BY email) k ON k.email = e.email
		LEFT JOIN tailnet_node n ON n.email = e.email
		ORDER BY e.email`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []TailnetStudent{}
	for rows.Next() {
		var v TailnetStudent
		if err := rows.Scan(&v.Email, &v.Keys, &v.LastKey, &v.SavedAt); err != nil {
			return out, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// TailnetOwners maps headscale pre-auth key ids to the students they were made for.
func (s *Store) TailnetOwners(ctx context.Context) (map[string]string, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT key_id, email FROM tailnet_key`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var id, email string
		if err := rows.Scan(&id, &email); err != nil {
			return out, err
		}
		out[id] = email
	}
	return out, rows.Err()
}

// DesktopClip is one recording file of a desktop session: a session is cut
// into clips of at most DESKTOP_CLIP_MAX (6 h), each moved to object storage
// when it ends (desktop.go).
type DesktopClip struct {
	ID        int64      `json:"id"`
	SessionID int64      `json:"sessionId"`
	Seq       int        `json:"seq"`
	Raw       string     `json:"-"` // local file, relative to DESKTOP_DIR, until it is stored
	Started   time.Time  `json:"started"`
	Ended     *time.Time `json:"ended,omitempty"`
	Status    string     `json:"status"` // recording, pending, processing, stored, failed, empty
	Key       string     `json:"key,omitempty"`
	Bytes     int64      `json:"bytes"`
	Duration  float64    `json:"duration"`
	Attempts  int        `json:"attempts"`
	Error     string     `json:"error,omitempty"`
}

func (s *Store) migrateClips() error {
	_, err := s.db.Exec(`CREATE TABLE IF NOT EXISTS desktop_clip (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		session_id INTEGER NOT NULL,
		seq INTEGER NOT NULL,
		raw TEXT NOT NULL DEFAULT '',
		started_at TEXT NOT NULL,
		ended_at TEXT NOT NULL DEFAULT '',
		status TEXT NOT NULL DEFAULT 'recording',
		object_key TEXT NOT NULL DEFAULT '',
		bytes INTEGER NOT NULL DEFAULT 0,
		duration REAL NOT NULL DEFAULT 0,
		attempts INTEGER NOT NULL DEFAULT 0,
		error TEXT NOT NULL DEFAULT ''
	);
	CREATE INDEX IF NOT EXISTS desktop_clip_session ON desktop_clip(session_id, seq);
	CREATE INDEX IF NOT EXISTS desktop_clip_status ON desktop_clip(status);`)
	if err != nil {
		return err
	}
	// Sessions recorded before clips existed: their one file becomes clip 1.
	_, err = s.db.Exec(`INSERT INTO desktop_clip (session_id, seq, raw, started_at, ended_at, status)
		SELECT d.id, 1, CASE WHEN d.file != '' THEN d.file ELSE d.raw END, CASE WHEN d.connected_at != '' THEN d.connected_at ELSE d.created_at END,
			CASE WHEN d.status = 'live' THEN '' WHEN d.ended_at != '' THEN d.ended_at ELSE d.created_at END,
			CASE WHEN d.status = 'live' THEN 'recording' ELSE 'pending' END
		FROM desktop_session d
		WHERE d.status IN ('ready', 'processing', 'live') AND NOT EXISTS (SELECT 1 FROM desktop_clip c WHERE c.session_id = d.id)`)
	if err != nil {
		return err
	}
	_, err = s.db.Exec(`UPDATE desktop_session SET status = 'ended' WHERE status IN ('ready', 'processing')`)
	return err
}

func (s *Store) AddClip(ctx context.Context, c *DesktopClip) error {
	r, err := s.db.ExecContext(ctx, `INSERT INTO desktop_clip (session_id, seq, raw, started_at, status) VALUES (?, ?, ?, ?, 'recording')`,
		c.SessionID, c.Seq, c.Raw, ts(c.Started))
	if err != nil {
		return err
	}
	c.ID, err = r.LastInsertId()
	c.Status = "recording"
	return err
}

const clipCols = `id, session_id, seq, raw, started_at, ended_at, status, object_key, bytes, duration, attempts, error`

func (s *Store) clips(ctx context.Context, where string, args ...any) ([]DesktopClip, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+clipCols+` FROM desktop_clip `+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []DesktopClip{}
	for rows.Next() {
		var c DesktopClip
		var started, ended string
		if err := rows.Scan(&c.ID, &c.SessionID, &c.Seq, &c.Raw, &started, &ended, &c.Status, &c.Key, &c.Bytes, &c.Duration,
			&c.Attempts, &c.Error); err != nil {
			return nil, err
		}
		if t := pts(started); t != nil {
			c.Started = *t
		}
		c.Ended = pts(ended)
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *Store) Clip(ctx context.Context, id int64) (*DesktopClip, error) {
	l, err := s.clips(ctx, `WHERE id = ?`, id)
	if err != nil || len(l) == 0 {
		return nil, err
	}
	return &l[0], nil
}

// ClipsOf gives the clips of some sessions, by session id, in order.
func (s *Store) ClipsOf(ctx context.Context, ids []int64) (map[int64][]DesktopClip, error) {
	out := map[int64][]DesktopClip{}
	if len(ids) == 0 {
		return out, nil
	}
	q := strings.Repeat("?,", len(ids))
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	l, err := s.clips(ctx, `WHERE session_id IN (`+q[:len(q)-1]+`) AND status != 'empty' ORDER BY session_id, seq`, args...)
	if err != nil {
		return nil, err
	}
	for _, c := range l {
		out[c.SessionID] = append(out[c.SessionID], c)
	}
	return out, nil
}

// ClipsToStore are the clips that ended and are not in object storage yet.
func (s *Store) ClipsToStore(ctx context.Context, maxAttempts int) ([]DesktopClip, error) {
	return s.clips(ctx, `WHERE status IN ('pending', 'failed') AND attempts < ? ORDER BY id`, maxAttempts)
}

// ClipEnded: the recorder of a clip stopped; it waits to be stored.
func (s *Store) ClipEnded(ctx context.Context, id int64, at time.Time) error {
	_, err := s.db.ExecContext(ctx, `UPDATE desktop_clip SET status = 'pending',
		ended_at = CASE WHEN ended_at = '' THEN ? ELSE ended_at END WHERE id = ? AND status = 'recording'`, ts(at), id)
	return err
}

// ResetClips puts the clips a restart cut (recording, processing) back in the queue.
func (s *Store) ResetClips(ctx context.Context, at time.Time) error {
	_, err := s.db.ExecContext(ctx, `UPDATE desktop_clip SET status = 'pending',
		ended_at = CASE WHEN ended_at = '' THEN ? ELSE ended_at END WHERE status IN ('recording', 'processing')`, ts(at))
	return err
}

func (s *Store) ClipStatus(ctx context.Context, id int64, status string) error {
	_, err := s.db.ExecContext(ctx, `UPDATE desktop_clip SET status = ? WHERE id = ?`, status, id)
	return err
}

func (s *Store) ClipFailed(ctx context.Context, id int64, msg string) error {
	_, err := s.db.ExecContext(ctx, `UPDATE desktop_clip SET status = 'failed', attempts = attempts + 1, error = ? WHERE id = ?`, msg, id)
	return err
}

func (s *Store) ClipStored(ctx context.Context, id int64, key string, bytes int64, dur float64) error {
	_, err := s.db.ExecContext(ctx, `UPDATE desktop_clip SET status = 'stored', object_key = ?, bytes = ?, duration = ?, raw = '',
		error = '' WHERE id = ?`, key, bytes, dur, id)
	return err
}

func (s *Store) ClipEmpty(ctx context.Context, id int64) error {
	_, err := s.db.ExecContext(ctx, `UPDATE desktop_clip SET status = 'empty', raw = '' WHERE id = ?`, id)
	return err
}

// EndLiveDesktops marks the sessions a restart cut as ended.
func (s *Store) EndLiveDesktops(ctx context.Context, at time.Time) error {
	_, err := s.db.ExecContext(ctx, `UPDATE desktop_session SET status = 'ended',
		ended_at = CASE WHEN ended_at = '' THEN ? ELSE ended_at END WHERE status = 'live'`, ts(at))
	return err
}
