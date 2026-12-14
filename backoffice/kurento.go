// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

// Kurento is a client of the Kurento Media Server's JSON-RPC API (one
// WebSocket, kept open and opened again when it drops). The server is
// behind an oauth2-proxy: the client sends a bearer token from the
// client-credentials grant of a Keycloak client (kurento-app). Media objects
// belong to the JSON-RPC session (sessionId), which survives a reconnect;
// KMS releases the objects of a session with no connection after its garbage
// collector period.
type Kurento struct {
	url      string // KURENTO_URL, wss://<host>/kurento
	tokenURL string // KURENTO_TOKEN_URL: the Keycloak token endpoint
	clientID string
	secret   string
	http     *http.Client

	mu       sync.Mutex
	conn     *websocket.Conn
	session  string
	next     int64
	pending  map[int64]chan rpcReply
	handlers map[string]func(typ string, data json.RawMessage)
	token    string
	tokenExp time.Time
	dialing  chan struct{} // closed when a dial in progress ends
}

type rpcReply struct {
	Result json.RawMessage
	Err    error
}

type rpcMsg struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      *int64          `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	Params  json.RawMessage `json:"params,omitempty"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   *struct {
		Code    int             `json:"code"`
		Message string          `json:"message"`
		Data    json.RawMessage `json:"data,omitempty"`
	} `json:"error,omitempty"`
}

func NewKurento(wsURL, tokenURL, clientID, secret string) *Kurento {
	return &Kurento{url: wsURL, tokenURL: tokenURL, clientID: clientID, secret: secret,
		http: &http.Client{Timeout: 15 * time.Second}, pending: map[int64]chan rpcReply{},
		handlers: map[string]func(string, json.RawMessage){}}
}

func (k *Kurento) bearer(ctx context.Context) (string, error) {
	k.mu.Lock()
	if k.token != "" && time.Until(k.tokenExp) > 30*time.Second {
		t := k.token
		k.mu.Unlock()
		return t, nil
	}
	k.mu.Unlock()
	form := url.Values{"grant_type": {"client_credentials"}, "client_id": {k.clientID}, "client_secret": {k.secret}}
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, k.tokenURL, strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := k.http.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return "", fmt.Errorf("kurento token: HTTP %d", resp.StatusCode)
	}
	var t struct {
		AccessToken string `json:"access_token"`
		ExpiresIn   int    `json:"expires_in"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&t); err != nil {
		return "", err
	}
	k.mu.Lock()
	k.token, k.tokenExp = t.AccessToken, time.Now().Add(time.Duration(t.ExpiresIn)*time.Second)
	k.mu.Unlock()
	return t.AccessToken, nil
}

// connection gives the open WebSocket, dialing it when there is none.
func (k *Kurento) connection(ctx context.Context) (*websocket.Conn, error) {
	for {
		k.mu.Lock()
		if k.conn != nil {
			c := k.conn
			k.mu.Unlock()
			return c, nil
		}
		if k.dialing != nil {
			wait := k.dialing
			k.mu.Unlock()
			select {
			case <-wait:
				continue
			case <-ctx.Done():
				return nil, ctx.Err()
			}
		}
		done := make(chan struct{})
		k.dialing = done
		k.mu.Unlock()

		c, err := k.dial(ctx)
		k.mu.Lock()
		k.dialing = nil
		if err == nil {
			k.conn = c
		}
		k.mu.Unlock()
		close(done)
		if err != nil {
			return nil, err
		}
		go k.read(c)
		go k.keepalive(c)
		return c, nil
	}
}

func (k *Kurento) dial(ctx context.Context) (*websocket.Conn, error) {
	tok, err := k.bearer(ctx)
	if err != nil {
		return nil, err
	}
	dctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	c, _, err := websocket.Dial(dctx, k.url, &websocket.DialOptions{HTTPHeader: http.Header{"Authorization": {"Bearer " + tok}}})
	if err != nil {
		return nil, fmt.Errorf("kurento dial: %w", err)
	}
	c.SetReadLimit(4 << 20)
	log.Printf("kurento: connected")
	return c, nil
}

func (k *Kurento) drop(c *websocket.Conn, why error) {
	k.mu.Lock()
	if k.conn != c {
		k.mu.Unlock()
		return
	}
	k.conn = nil
	pend := k.pending
	k.pending = map[int64]chan rpcReply{}
	k.mu.Unlock()
	_ = c.Close(websocket.StatusNormalClosure, "")
	for _, ch := range pend {
		ch <- rpcReply{Err: fmt.Errorf("kurento connection lost: %w", why)}
	}
	log.Printf("kurento: connection lost: %v", why)
}

func (k *Kurento) read(c *websocket.Conn) {
	for {
		_, b, err := c.Read(context.Background())
		if err != nil {
			k.drop(c, err)
			return
		}
		var m rpcMsg
		if json.Unmarshal(b, &m) != nil {
			continue
		}
		if m.Method == "onEvent" {
			var ev struct {
				Value struct {
					Object string          `json:"object"`
					Type   string          `json:"type"`
					Data   json.RawMessage `json:"data"`
				} `json:"value"`
			}
			if json.Unmarshal(m.Params, &ev) == nil {
				k.mu.Lock()
				h := k.handlers[ev.Value.Object]
				k.mu.Unlock()
				if h != nil {
					go h(ev.Value.Type, ev.Value.Data)
				}
			}
			continue
		}
		if m.ID == nil {
			continue
		}
		k.mu.Lock()
		ch := k.pending[*m.ID]
		delete(k.pending, *m.ID)
		k.mu.Unlock()
		if ch == nil {
			continue
		}
		if m.Error != nil {
			ch <- rpcReply{Err: fmt.Errorf("kurento: %s (%d) %s", m.Error.Message, m.Error.Code, trunc(string(m.Error.Data), 300))}
			continue
		}
		var r struct {
			SessionID string `json:"sessionId"`
		}
		if json.Unmarshal(m.Result, &r) == nil && r.SessionID != "" {
			k.mu.Lock()
			k.session = r.SessionID
			k.mu.Unlock()
		}
		ch <- rpcReply{Result: m.Result}
	}
}

func (k *Kurento) keepalive(c *websocket.Conn) {
	t := time.NewTicker(20 * time.Second)
	defer t.Stop()
	for range t.C {
		k.mu.Lock()
		alive := k.conn == c
		k.mu.Unlock()
		if !alive {
			return
		}
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		_, err := k.call(ctx, "ping", map[string]any{"interval": 60000})
		cancel()
		if err != nil {
			log.Printf("kurento ping: %v", err)
		}
	}
}

// call sends one request and waits for its reply.
func (k *Kurento) call(ctx context.Context, method string, params map[string]any) (json.RawMessage, error) {
	c, err := k.connection(ctx)
	if err != nil {
		return nil, err
	}
	ch := make(chan rpcReply, 1)
	k.mu.Lock()
	k.next++
	id := k.next
	if k.session != "" {
		params["sessionId"] = k.session
	}
	k.pending[id] = ch
	k.mu.Unlock()
	p, _ := json.Marshal(params)
	msg, _ := json.Marshal(rpcMsg{JSONRPC: "2.0", ID: &id, Method: method, Params: p})
	if err := c.Write(ctx, websocket.MessageText, msg); err != nil {
		k.mu.Lock()
		delete(k.pending, id)
		k.mu.Unlock()
		k.drop(c, err)
		return nil, err
	}
	select {
	case r := <-ch:
		return r.Result, r.Err
	case <-ctx.Done():
		k.mu.Lock()
		delete(k.pending, id)
		k.mu.Unlock()
		return nil, ctx.Err()
	}
}

func value[T any](raw json.RawMessage, err error) (T, error) {
	var v struct {
		Value T `json:"value"`
	}
	if err != nil {
		return v.Value, err
	}
	err = json.Unmarshal(raw, &v)
	return v.Value, err
}

// Create makes a media object and gives its id.
func (k *Kurento) Create(ctx context.Context, typ string, params map[string]any) (string, error) {
	if params == nil {
		params = map[string]any{}
	}
	return value[string](k.call(ctx, "create", map[string]any{"type": typ, "constructorParams": params, "properties": map[string]any{}}))
}

// Invoke runs an operation of an object.
func (k *Kurento) Invoke(ctx context.Context, obj, op string, params map[string]any) (json.RawMessage, error) {
	if params == nil {
		params = map[string]any{}
	}
	raw, err := k.call(ctx, "invoke", map[string]any{"object": obj, "operation": op, "operationParams": params})
	if err != nil {
		return nil, err
	}
	var v struct {
		Value json.RawMessage `json:"value"`
	}
	_ = json.Unmarshal(raw, &v)
	return v.Value, nil
}

// Subscribe asks for events of a type from an object; they go to the object's handler (On).
func (k *Kurento) Subscribe(ctx context.Context, obj, typ string) error {
	_, err := k.call(ctx, "subscribe", map[string]any{"object": obj, "type": typ})
	return err
}

// On sets the event handler of an object (nil removes it).
func (k *Kurento) On(obj string, h func(typ string, data json.RawMessage)) {
	k.mu.Lock()
	defer k.mu.Unlock()
	if h == nil {
		delete(k.handlers, obj)
	} else {
		k.handlers[obj] = h
	}
}

// Release frees an object (a pipeline frees everything in it).
func (k *Kurento) Release(ctx context.Context, obj string) error {
	k.On(obj, nil)
	_, err := k.call(ctx, "release", map[string]any{"object": obj})
	return err
}

// IceCandidate is a WebRTC ICE candidate as the browser and KMS give it.
type IceCandidate struct {
	Candidate     string `json:"candidate"`
	SdpMid        string `json:"sdpMid"`
	SdpMLineIndex int    `json:"sdpMLineIndex"`
}

// AddIceCandidate gives a browser candidate to a WebRtcEndpoint.
func (k *Kurento) AddIceCandidate(ctx context.Context, ep string, c IceCandidate) error {
	_, err := k.Invoke(ctx, ep, "addIceCandidate", map[string]any{"candidate": map[string]any{
		"__module__": "kurento", "__type__": "IceCandidate",
		"candidate": c.Candidate, "sdpMid": c.SdpMid, "sdpMLineIndex": c.SdpMLineIndex}})
	return err
}

// errClosed: the signalling connection went away.
var errClosed = errors.New("closed")
