// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"math"
	"time"
)

// migrateAWS adds the tables of the AWS part: the last scan of each account, the
// cost history of each lease (one row each time ISB reports a new total), and
// the instructor's actions (reviews, credentials, console links).
func (s *Store) migrateAWS() error {
	_, err := s.db.Exec(`CREATE TABLE IF NOT EXISTS aws_scan (
		account TEXT PRIMARY KEY,
		at TEXT NOT NULL,
		data TEXT NOT NULL
	);
	CREATE TABLE IF NOT EXISTS aws_lease_cost (
		lease_uuid TEXT NOT NULL,
		email TEXT NOT NULL,
		account TEXT NOT NULL DEFAULT '',
		cost REAL NOT NULL,
		at TEXT NOT NULL
	);
	CREATE INDEX IF NOT EXISTS aws_lease_cost_lease ON aws_lease_cost(lease_uuid, at);
	CREATE TABLE IF NOT EXISTS aws_audit (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		at TEXT NOT NULL,
		who TEXT NOT NULL,
		action TEXT NOT NULL,
		target TEXT NOT NULL,
		detail TEXT NOT NULL DEFAULT ''
	);`)
	return err
}

func (s *Store) PutAWSScan(ctx context.Context, a *AccountScan) error {
	b, err := json.Marshal(a)
	if err != nil {
		return err
	}
	_, err = s.db.ExecContext(ctx, `INSERT INTO aws_scan(account, at, data) VALUES(?,?,?)
		ON CONFLICT(account) DO UPDATE SET at=excluded.at, data=excluded.data`, a.Account, ts(a.At), string(b))
	return err
}

func (s *Store) AWSScan(ctx context.Context, account string) (*AccountScan, error) {
	var data string
	err := s.db.QueryRowContext(ctx, `SELECT data FROM aws_scan WHERE account=?`, account).Scan(&data)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var a AccountScan
	return &a, json.Unmarshal([]byte(data), &a)
}

// NoteLeaseCost adds a row when the lease's total changed since the last row.
func (s *Store) NoteLeaseCost(ctx context.Context, l *ISBLease, at time.Time) error {
	var last float64
	err := s.db.QueryRowContext(ctx, `SELECT cost FROM aws_lease_cost WHERE lease_uuid=? ORDER BY at DESC LIMIT 1`, l.UUID).Scan(&last)
	if err == nil && math.Abs(last-l.TotalCostAccrued) < 0.0005 {
		return nil
	}
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	_, err = s.db.ExecContext(ctx, `INSERT INTO aws_lease_cost(lease_uuid, email, account, cost, at) VALUES(?,?,?,?,?)`,
		l.UUID, l.UserEmail, l.AccountID, l.TotalCostAccrued, ts(at))
	return err
}

type CostPoint struct {
	At   time.Time `json:"at"`
	Cost float64   `json:"cost"`
}

func (s *Store) LeaseCosts(ctx context.Context, uuid string) ([]CostPoint, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT cost, at FROM aws_lease_cost WHERE lease_uuid=? ORDER BY at`, uuid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []CostPoint
	for rows.Next() {
		var p CostPoint
		var at string
		if err := rows.Scan(&p.Cost, &at); err != nil {
			return nil, err
		}
		if t := pts(at); t != nil {
			p.At = *t
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

type AuditRow struct {
	At     time.Time `json:"at"`
	Who    string    `json:"who"`
	Action string    `json:"action"`
	Target string    `json:"target"`
	Detail string    `json:"detail"`
}

func (s *Store) Audit(ctx context.Context, who, action, target, detail string) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO aws_audit(at, who, action, target, detail) VALUES(?,?,?,?,?)`,
		ts(time.Now()), who, action, target, detail)
	return err
}

func (s *Store) AuditOf(ctx context.Context, target string, limit int) ([]AuditRow, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT at, who, action, target, detail FROM aws_audit WHERE target=? ORDER BY id DESC LIMIT ?`, target, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []AuditRow
	for rows.Next() {
		var r AuditRow
		var at string
		if err := rows.Scan(&at, &r.Who, &r.Action, &r.Target, &r.Detail); err != nil {
			return nil, err
		}
		if t := pts(at); t != nil {
			r.At = *t
		}
		out = append(out, r)
	}
	return out, rows.Err()
}
