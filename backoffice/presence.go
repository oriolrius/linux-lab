// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

import (
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// Tab is one open console page (one browser tab), known from its heartbeats.
type Tab struct {
	ID        string    `json:"id"`
	Email     string    `json:"email"`
	User      string    `json:"user"`
	IP        string    `json:"ip"`
	UserAgent string    `json:"userAgent"`
	Visible   bool      `json:"visible"`
	FirstSeen time.Time `json:"firstSeen"`
	LastSeen  time.Time `json:"lastSeen"`
}

// LiveUser groups the open tabs of one email.
type LiveUser struct {
	Email     string    `json:"email"`
	Tabs      int       `json:"tabs"`
	Visible   int       `json:"visibleTabs"`
	IPs       []string  `json:"ips"`
	UserAgent string    `json:"userAgent"`
	Since     time.Time `json:"since"`
	LastSeen  time.Time `json:"lastSeen"`
}

// Seen is the last activity of one email since the service started.
type Seen struct {
	Email    string    `json:"email"`
	LastSeen time.Time `json:"lastSeen"`
	Online   bool      `json:"online"`
}

var tabIDRe = regexp.MustCompile(`^[A-Za-z0-9_-]{8,64}$`)

const (
	maxTabsPerEmail = 20
	maxTabs         = 5000
)

// Presence keeps the open tabs in memory. A tab is online while its last heartbeat
// is younger than ttl; "bye" removes it at once.
type Presence struct {
	mu   sync.Mutex
	ttl  time.Duration
	tabs map[string]*Tab // by tab id
	seen map[string]time.Time
}

func NewPresence(ttl time.Duration) *Presence {
	return &Presence{ttl: ttl, tabs: map[string]*Tab{}, seen: map[string]time.Time{}}
}

// Beat records a heartbeat. It returns false when the input is refused.
func (p *Presence) Beat(id, email, user, ip, ua string, visible bool, now time.Time) bool {
	if !tabIDRe.MatchString(id) || email == "" {
		return false
	}
	email = strings.ToLower(email)
	p.mu.Lock()
	defer p.mu.Unlock()
	p.pruneLocked(now)
	t, ok := p.tabs[id]
	if ok && t.Email != email { // a tab id belongs to the email that made it
		return false
	}
	if !ok {
		if len(p.tabs) >= maxTabs || p.countLocked(email) >= maxTabsPerEmail {
			return false
		}
		t = &Tab{ID: id, Email: email, FirstSeen: now}
		p.tabs[id] = t
	}
	t.User, t.IP, t.UserAgent, t.Visible, t.LastSeen = user, ip, trunc(ua, 300), visible, now
	p.seen[email] = now
	return true
}

// Bye removes a tab (page closed).
func (p *Presence) Bye(id, email string, now time.Time) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if t, ok := p.tabs[id]; ok && t.Email == strings.ToLower(email) {
		delete(p.tabs, id)
		p.seen[t.Email] = now
	}
}

// Snapshot returns the online users (most recent first) and every email seen.
func (p *Presence) Snapshot(now time.Time) (live []LiveUser, tabs int, seen []Seen) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.pruneLocked(now)
	by := map[string]*LiveUser{}
	for _, t := range p.tabs {
		u := by[t.Email]
		if u == nil {
			u = &LiveUser{Email: t.Email, Since: t.FirstSeen}
			by[t.Email] = u
		}
		u.Tabs++
		if t.Visible {
			u.Visible++
		}
		if !contains(u.IPs, t.IP) && t.IP != "" {
			u.IPs = append(u.IPs, t.IP)
		}
		if t.FirstSeen.Before(u.Since) {
			u.Since = t.FirstSeen
		}
		if t.LastSeen.After(u.LastSeen) {
			u.LastSeen, u.UserAgent = t.LastSeen, t.UserAgent
		}
	}
	for _, u := range by {
		live = append(live, *u)
	}
	sort.Slice(live, func(i, j int) bool { return live[i].Since.Before(live[j].Since) })
	for e, ts := range p.seen {
		_, on := by[e]
		seen = append(seen, Seen{Email: e, LastSeen: ts, Online: on})
	}
	sort.Slice(seen, func(i, j int) bool { return seen[i].LastSeen.After(seen[j].LastSeen) })
	return live, len(p.tabs), seen
}

func (p *Presence) pruneLocked(now time.Time) {
	for id, t := range p.tabs {
		if now.Sub(t.LastSeen) > p.ttl {
			delete(p.tabs, id)
		}
	}
}

func (p *Presence) countLocked(email string) (n int) {
	for _, t := range p.tabs {
		if t.Email == email {
			n++
		}
	}
	return n
}

func contains(s []string, v string) bool {
	for _, x := range s {
		if x == v {
			return true
		}
	}
	return false
}

func trunc(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}
