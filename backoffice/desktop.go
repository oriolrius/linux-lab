// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

// Desktop sessions: the console page paints itself (the whole page, every
// window) on a hidden canvas once a second and sends it as a WebRTC video
// to the Kurento Media Server (kurento.go). KMS records it to WebM files and
// gives it to the backoffice viewers.
//
// Student side (presence listener, through the console's oauth2-proxy):
//   - GET /api/student/desktop/ws?tab=<tab>: the signalling WebSocket of one
//     publisher. One pipeline per connection: WebRtcEndpoint (the page) ->
//     RecorderEndpoint (WEBM_VIDEO_ONLY, file in KURENTO_RECORDINGS) and ->
//     one WebRtcEndpoint per viewer.
//   - A session is recorded in clips of at most DESKTOP_CLIP_MAX (6 h): at
//     that age a new recorder starts (the two overlap a moment, no gap) and
//     the old one stops. Each clip that ends goes to the clip queue (clips.go):
//     remuxed, uploaded to object storage, and its local file deleted.
//
// Admin side (UI listener): GET /api/desktops/{id}/watch (a viewer's
// signalling WebSocket), GET /api/desktops/{id}/clip/{clip}.webm (a clip,
// from object storage, or the local file while it waits to go there).
//
// Signalling messages (JSON text): server -> client {type:"config",
// iceServers, id, title}, {type:"answer", sdp}, {type:"candidate", candidate},
// {type:"ended"}, {type:"error", error}; client -> server {type:"offer", sdp},
// {type:"candidate", candidate}.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
)

const maxDesktopsPerTab = 20

// Desktops is the desktop recording service.
type Desktops struct {
	kms      *Kurento
	turnURL  string   // TURN REST endpoint (Kurento stack), "" for none
	kmsDir   string   // recordings directory as KMS sees it (file URI base)
	dir      string   // the same directory here
	finalDir string   // remuxed files waiting for the upload (and the clips kept here without object storage)
	origins  []string // allowed Origin hosts of the signalling WebSockets
	clipMax  time.Duration
	started  time.Time  // of this process: an older pipeline of ours is a restart's leftover (kurento_admin.go)
	objects  *ClipStore // nil: clips stay in finalDir

	mu       sync.Mutex
	live     map[int64]*deskLive
	queue    chan int64
	inflight map[int64]bool
}

type deskLive struct {
	pipeline string
	pub      string
	viewers  map[*websocket.Conn]string // viewer connection -> its endpoint
	ended    chan struct{}
}

func (d *Desktops) iceServers(ctx context.Context) []any {
	if d.turnURL == "" {
		return []any{}
	}
	tok, err := d.kms.bearer(ctx)
	if err != nil {
		return []any{}
	}
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, d.turnURL, nil)
	req.Header.Set("Authorization", "Bearer "+tok)
	resp, err := d.kms.http.Do(req)
	if err != nil {
		return []any{}
	}
	defer resp.Body.Close()
	var out struct {
		IceServers []any `json:"iceServers"`
	}
	if resp.StatusCode != 200 || json.NewDecoder(io.LimitReader(resp.Body, 16<<10)).Decode(&out) != nil || out.IceServers == nil {
		return []any{}
	}
	return out.IceServers
}

type sigMsg struct {
	Type       string        `json:"type"`
	SDP        string        `json:"sdp,omitempty"`
	Candidate  *IceCandidate `json:"candidate,omitempty"`
	IceServers []any         `json:"iceServers,omitempty"`
	ID         int64         `json:"id,omitempty"`
	Title      string        `json:"title,omitempty"`
	Error      string        `json:"error,omitempty"`
}

func send(c *websocket.Conn, m sigMsg) error {
	b, _ := json.Marshal(m)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return c.Write(ctx, websocket.MessageText, b)
}

func recv(ctx context.Context, c *websocket.Conn) (sigMsg, error) {
	var m sigMsg
	_, b, err := c.Read(ctx)
	if err != nil {
		return m, err
	}
	err = json.Unmarshal(b, &m)
	return m, err
}

// webrtc makes a WebRtcEndpoint in a pipeline whose candidates go to c.
func (d *Desktops) webrtc(ctx context.Context, pipeline string, c *websocket.Conn) (string, error) {
	ep, err := d.kms.Create(ctx, "WebRtcEndpoint", map[string]any{"mediaPipeline": pipeline})
	if err != nil {
		return "", err
	}
	d.kms.On(ep, func(typ string, data json.RawMessage) {
		if typ != "IceCandidateFound" {
			return
		}
		var ev struct {
			Candidate IceCandidate `json:"candidate"`
		}
		if json.Unmarshal(data, &ev) == nil {
			_ = send(c, sigMsg{Type: "candidate", Candidate: &ev.Candidate})
		}
	})
	if err := d.kms.Subscribe(ctx, ep, "IceCandidateFound"); err != nil {
		return "", err
	}
	return ep, nil
}

// negotiate answers the peer's offer on an endpoint, then passes its candidates
// until the connection ends.
func (d *Desktops) negotiate(ctx context.Context, c *websocket.Conn, ep, offer string) error {
	ans, err := d.kms.Invoke(ctx, ep, "processOffer", map[string]any{"offer": offer})
	if err != nil {
		return err
	}
	var sdp string
	if err := json.Unmarshal(ans, &sdp); err != nil {
		return err
	}
	if err := send(c, sigMsg{Type: "answer", SDP: sdp}); err != nil {
		return err
	}
	_, err = d.kms.Invoke(ctx, ep, "gatherCandidates", nil)
	return err
}

func (d *Desktops) candidates(ctx context.Context, c *websocket.Conn, ep string) error {
	for {
		m, err := recv(ctx, c)
		if err != nil {
			return err
		}
		if m.Type == "candidate" && m.Candidate != nil && m.Candidate.Candidate != "" {
			cctx, cancel := context.WithTimeout(ctx, 10*time.Second)
			if err := d.kms.AddIceCandidate(cctx, ep, *m.Candidate); err != nil {
				log.Printf("desktop candidate: %v", err)
			}
			cancel()
		}
	}
}

func (d *Desktops) accept(w http.ResponseWriter, r *http.Request) (*websocket.Conn, error) {
	c, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: d.origins})
	if err != nil {
		return nil, err
	}
	c.SetReadLimit(256 << 10)
	return c, nil
}

func deskTitle(email, practice string, id int64, at time.Time) string {
	if practice == "" {
		practice = "no-practice"
	}
	return fmt.Sprintf("%s · %s · desktop %d · %s", email, practice, id, at.UTC().Format("2006-01-02T15:04:05Z"))
}

var fileUnsafe = regexp.MustCompile(`[^a-z0-9.@+-]+`)

func cleanName(s string) string {
	return strings.Trim(fileUnsafe.ReplaceAllString(strings.ToLower(s), "-"), "-.")
}

// deskFile names a clip: "<email>_<practice>_<session id>_<clip>_<clip start, UTC>.webm".
func deskFile(email, practice string, id int64, seq int, at time.Time) string {
	if practice == "" {
		practice = "no-practice"
	}
	return fmt.Sprintf("%s_%s_%d_%d_%s.webm", cleanName(email), cleanName(practice), id, seq, at.UTC().Format("20060102T150405Z"))
}

// clipKey is a clip's object key: "desktops/<email>/<practice>/<deskFile>".
func clipKey(email, practice string, id int64, seq int, at time.Time) string {
	p := practice
	if p == "" {
		p = "no-practice"
	}
	return fmt.Sprintf("desktops/%s/%s/%s", cleanName(email), cleanName(p), deskFile(email, practice, id, seq, at))
}

func (s *server) studentDesktopRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/student/desktop/ws", func(w http.ResponseWriter, r *http.Request) {
		email := strings.ToLower(r.Header.Get("X-Forwarded-Email"))
		tab := r.URL.Query().Get("tab")
		if email == "" {
			http.Error(w, "no user", http.StatusUnauthorized)
			return
		}
		if s.desk == nil {
			http.Error(w, "desktop recording is off", http.StatusNotFound)
			return
		}
		if !tabIDRe.MatchString(tab) {
			http.Error(w, "bad tab", http.StatusBadRequest)
			return
		}
		if prev, err := s.store.DesktopsOfTab(r.Context(), tab, email); err == nil && len(prev) >= maxDesktopsPerTab {
			http.Error(w, "too many sessions", http.StatusTooManyRequests)
			return
		}
		c, err := s.desk.accept(w, r)
		if err != nil {
			return
		}
		defer c.CloseNow()
		_, name := s.nameOf(r.Context(), email)
		practice, _ := s.store.PracticeOfTab(r.Context(), tab, email)
		now := time.Now()
		ds := &DesktopSession{Email: email, Name: name, Tab: tab, Practice: practice, IP: clientIP(r), UserAgent: r.UserAgent(),
			Created: now, Status: "live"}
		if err := s.store.AddDesktop(r.Context(), ds); err != nil {
			log.Printf("store desktop: %v", err)
			_ = send(c, sigMsg{Type: "error", Error: "store failed"})
			return
		}
		ds.Title = deskTitle(email, practice, ds.ID, now)
		_ = s.store.SetDesktopTitle(r.Context(), ds.ID, practice, ds.Title)
		if err := s.desk.publish(r.Context(), c, s, ds); err != nil && !closedErr(err) {
			log.Printf("desktop %d: %v", ds.ID, err)
			_ = send(c, sigMsg{Type: "error", Error: "media server failed"})
		}
	})
}

func closedErr(err error) bool {
	var ce websocket.CloseError
	return errors.As(err, &ce) || errors.Is(err, context.Canceled) || errors.Is(err, io.EOF) ||
		websocket.CloseStatus(err) != -1 || strings.Contains(err.Error(), "use of closed")
}

// publish runs one publisher connection: pipeline, recording in clips, viewers.
func (d *Desktops) publish(ctx context.Context, c *websocket.Conn, s *server, ds *DesktopSession) error {
	if err := send(c, sigMsg{Type: "config", IceServers: d.iceServers(ctx), ID: ds.ID, Title: ds.Title}); err != nil {
		return err
	}
	octx, cancel := context.WithTimeout(ctx, 30*time.Second)
	m, err := recv(octx, c)
	cancel()
	if err != nil || m.Type != "offer" || m.SDP == "" {
		// Nothing was sent (a page that went away at once): no session to keep.
		_ = s.store.DeleteDesktop(context.Background(), ds.ID)
		if err == nil {
			err = errors.New("bad offer")
		}
		return err
	}
	kctx, kcancel := context.WithTimeout(ctx, 30*time.Second)
	defer kcancel()
	pipeline, err := d.kms.Create(kctx, "MediaPipeline", nil)
	if err != nil {
		_ = s.store.DesktopDone(context.Background(), ds.ID, "failed", "", 0, 0, trunc(err.Error(), 200))
		return err
	}
	live := &deskLive{pipeline: pipeline, viewers: map[*websocket.Conn]string{}, ended: make(chan struct{})}

	// The current clip and its recorder; the rotation and the end take recMu.
	var recMu sync.Mutex
	var rec string
	var clip *DesktopClip
	closed := false
	startClip := func(cctx context.Context, seq int) (string, *DesktopClip, error) {
		cl := &DesktopClip{SessionID: ds.ID, Seq: seq, Raw: fmt.Sprintf("desktop-%d-%d.webm", ds.ID, seq), Started: time.Now()}
		if err := s.store.AddClip(cctx, cl); err != nil {
			return "", nil, err
		}
		r, err := d.kms.Create(cctx, "RecorderEndpoint", map[string]any{"mediaPipeline": pipeline,
			"uri": d.kmsDir + "/" + cl.Raw, "mediaProfile": "WEBM_VIDEO_ONLY", "stopOnEndOfStream": false})
		if err == nil {
			_, err = d.kms.Invoke(cctx, live.pub, "connect", map[string]any{"sink": r})
		}
		if err == nil {
			_, err = d.kms.Invoke(cctx, r, "record", nil)
		}
		if err != nil {
			_ = s.store.ClipFailed(context.Background(), cl.ID, trunc(err.Error(), 200))
			return "", nil, err
		}
		// A new file starts at a key frame; at 1 fps the next one may be far away.
		_, _ = d.kms.Invoke(cctx, live.pub, "requestKeyframe", nil)
		return r, cl, nil
	}
	stopClip := func(r string, cl *DesktopClip) {
		bg, cancel := context.WithTimeout(context.Background(), 60*time.Second)
		defer cancel()
		if _, err := d.kms.Invoke(bg, r, "stopAndWait", nil); err != nil {
			log.Printf("desktop %d clip %d stop: %v", ds.ID, cl.Seq, err)
		}
		_ = d.kms.Release(bg, r)
		_ = s.store.ClipEnded(bg, cl.ID, time.Now())
		d.enqueue(cl.ID)
	}

	defer func() {
		d.mu.Lock()
		delete(d.live, ds.ID)
		viewers := live.viewers
		live.viewers = map[*websocket.Conn]string{}
		d.mu.Unlock()
		close(live.ended)
		for v := range viewers {
			_ = send(v, sigMsg{Type: "ended"})
			_ = v.Close(websocket.StatusNormalClosure, "ended")
		}
		_ = s.store.DesktopEnded(context.Background(), ds.ID, time.Now())
		_ = s.store.DesktopStatus(context.Background(), ds.ID, "ended")
		recMu.Lock()
		closed = true
		r, cl := rec, clip
		recMu.Unlock()
		if r != "" {
			stopClip(r, cl)
		}
		bg, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		if err := d.kms.Release(bg, pipeline); err != nil {
			log.Printf("desktop %d release: %v", ds.ID, err)
		}
		if live.pub != "" {
			d.kms.On(live.pub, nil)
		}
	}()

	pub, err := d.webrtc(kctx, pipeline, c)
	if err != nil {
		return err
	}
	live.pub = pub
	r, cl, err := startClip(kctx, 1)
	if err != nil {
		return err
	}
	recMu.Lock()
	rec, clip = r, cl
	recMu.Unlock()
	if err := d.negotiate(kctx, c, pub, m.SDP); err != nil {
		return err
	}
	d.mu.Lock()
	d.live[ds.ID] = live
	d.mu.Unlock()
	_ = s.store.DesktopConnected(context.Background(), ds.ID, time.Now())
	log.Printf("desktop %d for %s: recording clip 1", ds.ID, ds.Email)

	// Rotation: a new clip every clipMax.
	go func() {
		t := time.NewTicker(d.clipMax)
		defer t.Stop()
		for {
			select {
			case <-live.ended:
				return
			case <-t.C:
			}
			recMu.Lock()
			if closed {
				recMu.Unlock()
				return
			}
			seq := clip.Seq + 1
			rctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			nr, ncl, err := startClip(rctx, seq)
			cancel()
			if err != nil {
				recMu.Unlock()
				log.Printf("desktop %d clip %d: %v (the current clip goes on)", ds.ID, seq, err)
				continue
			}
			or, ocl := rec, clip
			rec, clip = nr, ncl
			recMu.Unlock()
			log.Printf("desktop %d: clip %d started, clip %d ends", ds.ID, seq, ocl.Seq)
			stopClip(or, ocl)
		}
	}()
	return d.candidates(ctx, c, pub)
}

// watch runs one viewer connection of a live desktop session.
func (d *Desktops) watch(ctx context.Context, c *websocket.Conn, id int64) error {
	d.mu.Lock()
	live := d.live[id]
	d.mu.Unlock()
	if live == nil {
		_ = send(c, sigMsg{Type: "ended"})
		return nil
	}
	if err := send(c, sigMsg{Type: "config", IceServers: d.iceServers(ctx), ID: id}); err != nil {
		return err
	}
	octx, cancel := context.WithTimeout(ctx, 30*time.Second)
	m, err := recv(octx, c)
	cancel()
	if err != nil {
		return err
	}
	if m.Type != "offer" || m.SDP == "" {
		return errors.New("bad offer")
	}
	kctx, kcancel := context.WithTimeout(ctx, 30*time.Second)
	defer kcancel()
	ep, err := d.webrtc(kctx, live.pipeline, c)
	if err != nil {
		return err
	}
	d.mu.Lock()
	if d.live[id] != live {
		d.mu.Unlock()
		_ = d.kms.Release(context.Background(), ep)
		_ = send(c, sigMsg{Type: "ended"})
		return nil
	}
	live.viewers[c] = ep
	d.mu.Unlock()
	defer func() {
		d.mu.Lock()
		_, mine := live.viewers[c]
		delete(live.viewers, c)
		d.mu.Unlock()
		if mine {
			bg, cancel := context.WithTimeout(context.Background(), 15*time.Second)
			_ = d.kms.Release(bg, ep)
			cancel()
		}
	}()
	if _, err := d.kms.Invoke(kctx, live.pub, "connect", map[string]any{"sink": ep}); err != nil {
		return err
	}
	if err := d.negotiate(kctx, c, ep, m.SDP); err != nil {
		return err
	}
	// A new viewer needs a key frame; at 1 fps the next one may be far away.
	_, _ = d.kms.Invoke(kctx, live.pub, "requestKeyframe", nil)
	go func() {
		select {
		case <-live.ended:
			_ = c.Close(websocket.StatusNormalClosure, "ended")
		case <-ctx.Done():
		}
	}()
	return d.candidates(ctx, c, ep)
}

func (d *Desktops) viewers(id int64) (bool, int) {
	d.mu.Lock()
	defer d.mu.Unlock()
	l := d.live[id]
	if l == nil {
		return false, 0
	}
	return true, len(l.viewers)
}

// retitleDesktops puts the practice chosen in a page load into its desktop sessions.
func (s *server) retitleDesktops(email, tab, practice string) {
	if s.desk == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	l, err := s.store.DesktopsOfTab(ctx, tab, email)
	if err != nil {
		return
	}
	for _, d := range l {
		if d.Practice != practice {
			_ = s.store.SetDesktopTitle(ctx, d.ID, practice, deskTitle(email, practice, d.ID, d.Created))
		}
	}
}

// DesktopView is a desktop session with its live state and its clips.
type DesktopView struct {
	DesktopSession
	Live    bool       `json:"live"`
	Viewers int        `json:"viewers"`
	Clips   []ClipView `json:"clips"`
}

// ClipView is a clip with the URL that plays it, when it can be played.
type ClipView struct {
	DesktopClip
	Video string `json:"video,omitempty"`
}

func (s *server) desktopViews(ctx context.Context, l []DesktopSession) []DesktopView {
	ids := make([]int64, len(l))
	for i, d := range l {
		ids[i] = d.ID
	}
	clips, err := s.store.ClipsOf(ctx, ids)
	if err != nil {
		log.Printf("desktop clips: %v", err)
	}
	out := make([]DesktopView, 0, len(l))
	for _, d := range l {
		v := DesktopView{DesktopSession: d, Clips: []ClipView{}}
		if s.desk != nil {
			v.Live, v.Viewers = s.desk.viewers(d.ID)
		}
		v.Duration, v.Bytes = 0, 0
		for _, c := range clips[d.ID] {
			cv := ClipView{DesktopClip: c}
			if c.Status == "stored" || (c.Status != "recording" && c.Raw != "") {
				cv.Video = fmt.Sprintf("/api/desktops/%d/clip/%d.webm", d.ID, c.ID)
			}
			v.Duration += c.Duration
			v.Bytes += c.Bytes
			v.Clips = append(v.Clips, cv)
		}
		if !v.Live && len(v.Clips) == 0 && d.Status != "failed" {
			continue // a page that went away before its first frame was recorded
		}
		out = append(out, v)
	}
	return out
}

func (s *server) liveDesktops(ctx context.Context) []DesktopView {
	if s.desk == nil {
		return []DesktopView{}
	}
	s.desk.mu.Lock()
	ids := make([]int64, 0, len(s.desk.live))
	for id := range s.desk.live {
		ids = append(ids, id)
	}
	s.desk.mu.Unlock()
	var l []DesktopSession
	for _, id := range ids {
		if d, err := s.store.Desktop(ctx, id); err == nil && d != nil {
			l = append(l, *d)
		}
	}
	return s.desktopViews(ctx, l)
}

func (s *server) adminDesktopRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/desktops/{id}/watch", func(w http.ResponseWriter, r *http.Request) {
		id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
		if s.desk == nil {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		c, err := s.desk.accept(w, r)
		if err != nil {
			return
		}
		defer c.CloseNow()
		if err := s.desk.watch(r.Context(), c, id); err != nil && !closedErr(err) {
			log.Printf("desktop %d viewer: %v", id, err)
			_ = send(c, sigMsg{Type: "error", Error: "media server failed"})
		}
	})

	mux.HandleFunc("GET /api/desktops/{id}/clip/{file}", func(w http.ResponseWriter, r *http.Request) {
		id, err1 := strconv.ParseInt(r.PathValue("id"), 10, 64)
		cid, err2 := strconv.ParseInt(strings.TrimSuffix(r.PathValue("file"), ".webm"), 10, 64)
		if err1 != nil || err2 != nil || s.desk == nil {
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		s.desk.serveClip(w, r, s, id, cid)
	})
}

// recoverDesktops ends the sessions a restart cut and queues their clips. KMS keeps
// their pipelines (and the recorders write on): the first sample releases them
// (kurento_admin.go), before the clips are queued.
func (s *server) recoverDesktops() {
	ctx := context.Background()
	now := time.Now()
	if s.kmsMon != nil {
		sctx, cancel := context.WithTimeout(ctx, 60*time.Second)
		s.desk.sample(sctx, s.store, s.kmsMon)
		cancel()
	}
	_ = s.store.EndLiveDesktops(ctx, now)
	_ = s.store.ResetClips(ctx, now)
	s.desk.sweep(s)
}
