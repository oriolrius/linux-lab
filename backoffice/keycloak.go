// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

// Keycloak reads the console realm with a service account (client credentials).
// It needs realm-management roles view-users and view-clients.
type Keycloak struct {
	base, realm, clientID, secret, consoleClient string
	domains                                      []string
	http                                         *http.Client

	mu        sync.Mutex
	token     string
	tokenExp  time.Time
	consoleID string
}

type KCSession struct {
	Username   string    `json:"username"`
	UserID     string    `json:"userId"`
	IP         string    `json:"ip"`
	Start      time.Time `json:"start"`
	LastAccess time.Time `json:"lastAccess"`
}

type KCUser struct {
	Username  string    `json:"username"`
	Email     string    `json:"email"`
	FirstName string    `json:"firstName"`
	LastName  string    `json:"lastName"`
	Created   time.Time `json:"created"`
	Enabled   bool      `json:"enabled"`
}

type KCData struct {
	Sessions []KCSession `json:"sessions"`
	Users    []KCUser    `json:"users"`
	Error    string      `json:"error,omitempty"`
	At       time.Time   `json:"at"`
}

func (k *Keycloak) getToken(ctx context.Context) (string, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.token != "" && time.Until(k.tokenExp) > 30*time.Second {
		return k.token, nil
	}
	form := url.Values{"grant_type": {"client_credentials"}, "client_id": {k.clientID}, "client_secret": {k.secret}}
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost,
		k.base+"/realms/"+url.PathEscape(k.realm)+"/protocol/openid-connect/token", strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := k.http.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", fmt.Errorf("token: HTTP %d", resp.StatusCode)
	}
	var t struct {
		AccessToken string `json:"access_token"`
		ExpiresIn   int    `json:"expires_in"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&t); err != nil {
		return "", err
	}
	k.token, k.tokenExp = t.AccessToken, time.Now().Add(time.Duration(t.ExpiresIn)*time.Second)
	return k.token, nil
}

func (k *Keycloak) get(ctx context.Context, path string, out any) error {
	tok, err := k.getToken(ctx)
	if err != nil {
		return err
	}
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, k.base+"/admin/realms/"+url.PathEscape(k.realm)+path, nil)
	req.Header.Set("Authorization", "Bearer "+tok)
	resp, err := k.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("GET %s: HTTP %d", path, resp.StatusCode)
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

// Fetch reads the active sessions of the console client and the users of the
// allowed email domains (no domains: all the realm's users).
func (k *Keycloak) Fetch(ctx context.Context) KCData {
	d := KCData{At: time.Now()}
	if err := k.fetch(ctx, &d); err != nil {
		d.Error = err.Error()
	}
	return d
}

func (k *Keycloak) fetch(ctx context.Context, d *KCData) error {
	k.mu.Lock()
	cid := k.consoleID
	k.mu.Unlock()
	if cid == "" {
		var cl []struct {
			ID string `json:"id"`
		}
		if err := k.get(ctx, "/clients?clientId="+url.QueryEscape(k.consoleClient), &cl); err != nil {
			return err
		}
		if len(cl) == 0 {
			return fmt.Errorf("client %s not found", k.consoleClient)
		}
		cid = cl[0].ID
		k.mu.Lock()
		k.consoleID = cid
		k.mu.Unlock()
	}
	var ss []struct {
		Username   string `json:"username"`
		UserID     string `json:"userId"`
		IPAddress  string `json:"ipAddress"`
		Start      int64  `json:"start"`
		LastAccess int64  `json:"lastAccess"`
	}
	if err := k.get(ctx, "/clients/"+cid+"/user-sessions?max=1000", &ss); err != nil {
		return err
	}
	for _, s := range ss {
		d.Sessions = append(d.Sessions, KCSession{Username: s.Username, UserID: s.UserID, IP: s.IPAddress,
			Start: time.UnixMilli(s.Start), LastAccess: time.UnixMilli(s.LastAccess)})
	}
	// No email domains: every user of the realm (a realm of the lab only).
	domains := k.domains
	if len(domains) == 0 {
		domains = []string{""}
	}
	for _, dom := range domains {
		var us []struct {
			Username, Email, FirstName, LastName string
			CreatedTimestamp                     int64
			Enabled                              bool
		}
		q := "/users?max=5000&briefRepresentation=true"
		if dom != "" {
			q += "&email=" + url.QueryEscape("@"+dom)
		}
		if err := k.get(ctx, q, &us); err != nil {
			return err
		}
		for _, u := range us {
			if dom != "" && !strings.HasSuffix(strings.ToLower(u.Email), "@"+dom) {
				continue // the email search is a substring match
			}
			d.Users = append(d.Users, KCUser{Username: u.Username, Email: u.Email, FirstName: u.FirstName,
				LastName: u.LastName, Created: time.UnixMilli(u.CreatedTimestamp), Enabled: u.Enabled})
		}
	}
	return nil
}

// UserByEmail looks one user up by exact email (nil when there is none).
func (k *Keycloak) UserByEmail(ctx context.Context, email string) (*KCUser, error) {
	var us []struct {
		Username  string `json:"username"`
		Email     string `json:"email"`
		FirstName string `json:"firstName"`
		LastName  string `json:"lastName"`
		Enabled   bool   `json:"enabled"`
	}
	if err := k.get(ctx, "/users?exact=true&email="+url.QueryEscape(email), &us); err != nil {
		return nil, err
	}
	for _, u := range us {
		if strings.EqualFold(u.Email, email) {
			return &KCUser{Username: u.Username, Email: u.Email, FirstName: u.FirstName, LastName: u.LastName, Enabled: u.Enabled}, nil
		}
	}
	return nil, nil
}
