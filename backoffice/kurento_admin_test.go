// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// fakeKMS answers the ServerManager calls of the sampler: one pipeline of a live desktop
// session, one stale pipeline (a desktop file, no session here) and one of another application.
func fakeKMS(t *testing.T, bytesIn *int64, calls *[]string) *httptest.Server {
	answers := map[string]string{
		"manager_ServerManager getInfo":                                 `{"version":"7.3.0","modules":[{"name":"core","version":"7.3.0"}]}`,
		"manager_ServerManager getUsedMemory":                           `2048`,
		"manager_ServerManager getUsedCpu":                              `12.5`,
		"manager_ServerManager getSessions":                             `["","a","b"]`,
		"manager_ServerManager getPipelines":                            `["p1_kurento.MediaPipeline","p2_kurento.MediaPipeline","p3_kurento.MediaPipeline"]`,
		"p1_kurento.MediaPipeline getChildren":                          `["p1_kurento.MediaPipeline/pub_kurento.WebRtcEndpoint","p1_kurento.MediaPipeline/rec_kurento.RecorderEndpoint","p1_kurento.MediaPipeline/view_kurento.WebRtcEndpoint"]`,
		"p2_kurento.MediaPipeline getChildren":                          `["p2_kurento.MediaPipeline/rec_kurento.RecorderEndpoint"]`,
		"p3_kurento.MediaPipeline getChildren":                          `["p3_kurento.MediaPipeline/x_kurento.WebRtcEndpoint"]`,
		"p1_kurento.MediaPipeline/rec_kurento.RecorderEndpoint getUri":  `"file:///recordings/desktop-7-1.webm"`,
		"p2_kurento.MediaPipeline/rec_kurento.RecorderEndpoint getUri":  `"file:///recordings/desktop-3-2.webm"`,
		"p1_kurento.MediaPipeline/view_kurento.WebRtcEndpoint getStats": `{"s":{"type":"outboundrtp","bytesSent":500,"packetsSent":5,"roundTripTime":0.02}}`,
	}
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/token" {
			w.Write([]byte(`{"access_token":"t","expires_in":300}`))
			return
		}
		c, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer c.CloseNow()
		for {
			_, b, err := c.Read(context.Background())
			if err != nil {
				return
			}
			var m struct {
				ID     int64  `json:"id"`
				Method string `json:"method"`
				Params struct {
					Object, Operation string
				} `json:"params"`
			}
			json.Unmarshal(b, &m)
			val := "null"
			if m.Method == "release" || m.Params.Operation == "stopAndWait" {
				*calls = append(*calls, m.Method+" "+m.Params.Operation+" "+m.Params.Object)
			}
			key := m.Params.Object + " " + m.Params.Operation
			switch {
			case answers[key] != "":
				val = answers[key]
			case m.Params.Operation == "getCreationTime":
				val = "1796921126"
			case m.Params.Operation == "getMediaState", m.Params.Operation == "getConnectionState":
				val = `"CONNECTED"`
			case m.Params.Operation == "getState":
				val = `"START"`
			case strings.HasSuffix(key, "pub_kurento.WebRtcEndpoint getStats"):
				val = `{"s":{"type":"inboundrtp","bytesReceived":` + jsonInt(*bytesIn) + `,"packetsReceived":10,"packetsLost":2,"jitter":0.04,"remb":2000000}}`
			}
			c.Write(context.Background(), websocket.MessageText, []byte(`{"jsonrpc":"2.0","id":`+jsonInt(m.ID)+`,"result":{"value":`+val+`,"sessionId":"s"}}`))
		}
	}))
}

func jsonInt(n int64) string { b, _ := json.Marshal(n); return string(b) }

func TestKurentoSample(t *testing.T) {
	bytesIn := int64(1000)
	var calls []string
	kms := fakeKMS(t, &bytesIn, &calls)
	defer kms.Close()
	st, err := OpenStore(filepath.Join(t.TempDir(), "db"))
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	ds := &DesktopSession{Email: "ana@campus.example", Tab: "tab", Practice: "p1", Title: "Desk", Created: time.Now(), Status: "live"}
	if err := st.AddDesktop(ctx, ds); err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	os.MkdirAll(dir+"/final", 0o755)
	os.WriteFile(dir+"/a.webm", make([]byte, 100), 0o644)
	os.WriteFile(dir+"/final/b.webm", make([]byte, 50), 0o644)
	viewer := &websocket.Conn{}
	d := &Desktops{kms: NewKurento("ws"+strings.TrimPrefix(kms.URL, "http")+"/kurento", kms.URL+"/token", "id", "secret"), kmsDir: "file:///recordings", dir: dir,
		live: map[int64]*deskLive{ds.ID: {pipeline: "p1_kurento.MediaPipeline", pub: "p1_kurento.MediaPipeline/pub_kurento.WebRtcEndpoint",
			viewers: map[*websocket.Conn]string{viewer: "p1_kurento.MediaPipeline/view_kurento.WebRtcEndpoint"}}}}
	s := &server{store: st, desk: d, kmsMon: &kmsMonitor{prev: map[string]kmsCount{}}, kmsEvery: 15 * time.Second, presence: NewPresence(time.Minute)}

	v := d.sample(ctx, st, s.kmsMon)
	if !v.Up || v.Version != "7.3.0" || v.Memory != 2048*1024 || v.CPU != 12.5 || v.Sessions != 2 || len(v.Pipelines) != 3 {
		t.Fatalf("sample: %+v", v)
	}
	p := v.Pipelines[0]
	if p.Owner != "desktop" || p.Desktop != ds.ID || p.Email != "ana@campus.example" || p.Viewers != 1 || len(p.Endpoints) != 3 || p.Created == nil {
		t.Fatalf("desktop pipeline: %+v", p)
	}
	roles := map[string]KmsEndpoint{}
	for _, e := range p.Endpoints {
		roles[e.Role] = e
	}
	if e := roles["publisher"]; e.BytesIn != 1000 || e.PacketsLost != 2 || e.Jitter != 0.04 || e.Media != "CONNECTED" || e.BitrateIn != 0 {
		t.Fatalf("publisher: %+v", e)
	}
	if e := roles["viewer"]; e.BytesOut != 500 || e.RTT != 0.02 {
		t.Fatalf("viewer: %+v", e)
	}
	if e := roles["recorder"]; e.URI != "file:///recordings/desktop-7-1.webm" || e.State != "START" {
		t.Fatalf("recorder: %+v", e)
	}
	if p := v.Pipelines[1]; p.Owner != "stale" || p.Desktop != 3 || p.Email != "" {
		t.Fatalf("stale pipeline: %+v", p)
	}
	if p := v.Pipelines[2]; p.Owner != "other" || p.Desktop != 0 || p.Endpoints[0].Role != "" {
		t.Fatalf("other pipeline: %+v", p)
	}
	if r := v.Recordings; r.Files != 2 || r.Bytes != 150 || r.DiskTotal == 0 {
		t.Fatalf("recordings: %+v", r)
	}

	// The second sample has the bit rate, from the two byte counters.
	s.kmsMon.mu.Lock()
	c := s.kmsMon.prev["p1_kurento.MediaPipeline/pub_kurento.WebRtcEndpoint"]
	c.at = c.at.Add(-10 * time.Second)
	s.kmsMon.prev["p1_kurento.MediaPipeline/pub_kurento.WebRtcEndpoint"] = c
	s.kmsMon.mu.Unlock()
	bytesIn = 1000 + 125000
	v = d.sample(ctx, st, s.kmsMon)
	var rate float64
	for _, e := range v.Pipelines[0].Endpoints {
		rate += e.BitrateIn
	}
	if rate < 80000 || rate > 100001 {
		t.Fatalf("bit rate: %v", rate)
	}
	s.kmsMon.last = v
	if len(calls) != 0 {
		t.Fatalf("released with no start time: %v", calls)
	}

	// The stored clips, by student.
	cl := &DesktopClip{SessionID: ds.ID, Seq: 1, Raw: "x.webm", Started: time.Now()}
	if err := st.AddClip(ctx, cl); err != nil {
		t.Fatal(err)
	}
	if err := st.ClipStored(ctx, cl.ID, "desktops/ana@campus.example/p1/x.webm", 4096, 120); err != nil {
		t.Fatal(err)
	}
	if got := s.stored(ctx); got.Clips != 1 || got.Bytes != 4096 || got.Seconds != 120 || len(got.Students) != 1 || got.Students[0].Email != "ana@campus.example" || got.Students[0].Sessions != 1 || got.Students[0].Bucket != -1 {
		t.Fatalf("stored: %+v", got)
	}
	if r := s.recordingsOf(ctx, "ana@campus.example"); r == nil || r.Bytes != 4096 {
		t.Fatalf("recordings of ana: %+v", r)
	}
	if r := s.recordingsOf(ctx, "bob@campus.example"); r == nil || r.Clips != 0 {
		t.Fatalf("recordings of bob: %+v", r)
	}

	mux := http.NewServeMux()
	s.adminKurentoRoutes(mux)
	w := httptest.NewRecorder()
	mux.ServeHTTP(w, httptest.NewRequest("GET", "/api/kurento", nil))
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"enabled":true`) || !strings.Contains(w.Body.String(), `"owner":"stale"`) {
		t.Fatalf("api: %d %s", w.Code, w.Body)
	}
	w = httptest.NewRecorder()
	s.metricsHandler().ServeHTTP(w, httptest.NewRequest("GET", "/metrics", nil))
	body := w.Body.String()
	for _, want := range []string{"console_kurento_up 1\n", `console_kurento_pipelines{owner="stale"} 1`, `console_kurento_endpoints{role="viewer"} 1`,
		"console_desktop_viewers 1\n", "console_kurento_packets_lost 2\n", "console_recordings_bytes 150\n", "console_students_online 0\n", "console_kurento_cpu_percent 12.5\n"} {
		if !strings.Contains(body, want) {
			t.Fatalf("metrics: no %q in\n%s", want, body)
		}
	}
	if !strings.Contains(body, "console_recordings_stored_bytes 4096\n") {
		t.Fatalf("metrics: no stored bytes in\n%s", body)
	}
	if strings.Contains(body, "campus.example") || strings.Count(body, "# TYPE console_kurento_pipelines ") != 1 {
		t.Fatalf("metrics: student data or a type twice:\n%s", body)
	}

	// With this process's start time: the stale pipeline (older) is a restart's leftover.
	d.started = time.Now()
	v = d.sample(ctx, st, s.kmsMon)
	want := []string{"invoke stopAndWait p2_kurento.MediaPipeline/rec_kurento.RecorderEndpoint", "release  p2_kurento.MediaPipeline"}
	if len(v.Pipelines) != 2 || len(calls) != 2 || calls[0] != want[0] || calls[1] != want[1] {
		t.Fatalf("stale release: %d pipelines, calls %q", len(v.Pipelines), calls)
	}
}
