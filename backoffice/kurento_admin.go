// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

// The state of the Kurento Media Server, for the backoffice's Kurento page and for Grafana.
//
// A sampler asks KMS (its ServerManager, over the JSON-RPC connection of kurento.go) every
// KURENTO_SAMPLE (15s): version, used memory and CPU, the JSON-RPC sessions, every media
// pipeline with its endpoints, and the WebRTC statistics of each endpoint. It names the
// pipelines of the desktop sessions (student, session) and marks the others: a pipeline whose
// recorder writes a desktop file with no live session here is stale, the rest belong to other
// applications. A stale pipeline older than this process is a restart's leftover (KMS keeps it,
// and its recorder writes on): the sampler stops its recorder and releases it. It also measures
// the recordings directory, and the stored clips: by student from the database, and the bucket
// itself (a listing each 10 minutes), so a difference between the two shows.
//
//   - GET /api/kurento (UI listener): the last sample, with the links to Grafana
//     (KURENTO_GRAFANA_URL) and to the server's test page (KURENTO_PAGE_URL).
//   - GET /metrics on METRICS_ADDR (empty: off; a port no proxy publishes): the same sample in
//     the Prometheus text format, with the students online and the live terminals. No student
//     data is in the metrics: totals only.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/minio/minio-go/v7"
)

const kmsManager = "manager_ServerManager"

// KmsEndpoint is one media element of a pipeline.
type KmsEndpoint struct {
	ID    string `json:"id"`
	Type  string `json:"type"`  // WebRtcEndpoint, RecorderEndpoint...
	Role  string `json:"role"`  // publisher, viewer, recorder, "" (not ours)
	Media string `json:"media"` // WebRTC: CONNECTED when media flows, else DISCONNECTED
	Conn  string `json:"conn"`  // WebRTC: the connection's state
	URI   string `json:"uri"`   // recorder: the file
	State string `json:"state"` // recorder: START, STOP, PAUSE
	// WebRTC statistics (video); the rates come from two samples.
	BytesIn     int64   `json:"bytesIn"`
	BytesOut    int64   `json:"bytesOut"`
	BitrateIn   float64 `json:"bitrateIn"`  // bit/s
	BitrateOut  float64 `json:"bitrateOut"` // bit/s
	Packets     int64   `json:"packets"`
	PacketsLost int64   `json:"packetsLost"`
	Jitter      float64 `json:"jitter"` // seconds
	RTT         float64 `json:"rtt"`    // seconds
	Remb        int64   `json:"remb"`   // the receiver's bandwidth estimate, bit/s
}

// KmsPipeline is one media pipeline.
type KmsPipeline struct {
	ID        string        `json:"id"`
	Created   *time.Time    `json:"created,omitempty"`
	Owner     string        `json:"owner"` // desktop (a live session here), stale, other
	Desktop   int64         `json:"desktop,omitempty"`
	Email     string        `json:"email,omitempty"`
	Practice  string        `json:"practice,omitempty"`
	Title     string        `json:"title,omitempty"`
	Viewers   int           `json:"viewers"`
	Endpoints []KmsEndpoint `json:"endpoints"`
}

// KmsStorage is the recordings directory.
type KmsStorage struct {
	Files     int   `json:"files"`
	Bytes     int64 `json:"bytes"`
	DiskFree  int64 `json:"diskFree"`
	DiskTotal int64 `json:"diskTotal"`
}

// KmsSample is the server's state at one time.
type KmsSample struct {
	At         time.Time     `json:"at"`
	Up         bool          `json:"up"`
	Error      string        `json:"error,omitempty"`
	Version    string        `json:"version,omitempty"`
	Modules    []string      `json:"modules,omitempty"` // "name version"
	Memory     int64         `json:"memory"`            // bytes
	CPU        float64       `json:"cpu"`               // percent
	Sessions   int           `json:"sessions"`          // JSON-RPC sessions (clients)
	Pipelines  []KmsPipeline `json:"pipelines"`
	Recordings KmsStorage    `json:"recordings"`
}

type kmsMonitor struct {
	mu     sync.Mutex
	bucket *KmsBucket // the last listing of the clips' bucket; nil: none yet, or no object storage
	last   KmsSample
	prev   map[string]kmsCount // endpoint -> its byte counters at the last sample
}

type kmsCount struct {
	in, out int64
	at      time.Time
}

// inv runs an operation of a KMS object and decodes its value.
func inv[T any](ctx context.Context, k *Kurento, obj, op string, params map[string]any) (T, error) {
	var v T
	raw, err := k.Invoke(ctx, obj, op, params)
	if err != nil {
		return v, err
	}
	if len(raw) == 0 || string(raw) == "null" {
		return v, nil
	}
	return v, json.Unmarshal(raw, &v)
}

// kmsType is the type in an object id: "<uuid>_kurento.MediaPipeline/<uuid>_kurento.WebRtcEndpoint".
func kmsType(id string) string {
	if i := strings.LastIndex(id, "."); i >= 0 {
		return id[i+1:]
	}
	return id
}

var desktopFileRe = regexp.MustCompile(`/desktop-(\d+)-\d+\.webm$`)

// kmsStats is what getStats gives for each stream of an endpoint.
type kmsStats struct {
	Type          string  `json:"type"` // inboundrtp, outboundrtp, endpoint...
	BytesReceived int64   `json:"bytesReceived"`
	BytesSent     int64   `json:"bytesSent"`
	PacketsRecv   int64   `json:"packetsReceived"`
	PacketsSent   int64   `json:"packetsSent"`
	PacketsLost   int64   `json:"packetsLost"`
	Jitter        float64 `json:"jitter"`
	RoundTripTime float64 `json:"roundTripTime"`
	Remb          int64   `json:"remb"`
}

// sample asks KMS for its state. A failure of the first calls gives a sample with Up false;
// a failure in one pipeline (it ended meanwhile) skips that pipeline.
func (d *Desktops) sample(ctx context.Context, st *Store, m *kmsMonitor) KmsSample {
	now := time.Now()
	out := KmsSample{At: now, Pipelines: []KmsPipeline{}, Recordings: d.storage()}
	k := d.kms
	info, err := inv[struct {
		Version string `json:"version"`
		Modules []struct {
			Name    string `json:"name"`
			Version string `json:"version"`
		} `json:"modules"`
	}](ctx, k, kmsManager, "getInfo", nil)
	if err != nil {
		out.Error = err.Error()
		return out
	}
	out.Up, out.Version = true, info.Version
	for _, mod := range info.Modules {
		out.Modules = append(out.Modules, mod.Name+" "+mod.Version)
	}
	sort.Strings(out.Modules)
	if kib, err := inv[int64](ctx, k, kmsManager, "getUsedMemory", nil); err == nil {
		out.Memory = kib * 1024
	}
	if cpu, err := inv[float64](ctx, k, kmsManager, "getUsedCpu", map[string]any{"interval": 1000}); err == nil {
		out.CPU = cpu
	}
	if ss, err := inv[[]string](ctx, k, kmsManager, "getSessions", nil); err == nil {
		for _, s := range ss {
			if s != "" {
				out.Sessions++
			}
		}
	}
	ids, err := inv[[]string](ctx, k, kmsManager, "getPipelines", nil)
	if err != nil {
		out.Error = err.Error()
		return out
	}

	// The live desktop sessions here: pipeline -> session, publisher and viewer endpoints.
	type mine struct {
		id      int64
		pub     string
		viewers map[string]bool
	}
	live := map[string]mine{}
	d.mu.Lock()
	for id, l := range d.live {
		v := mine{id: id, pub: l.pub, viewers: map[string]bool{}}
		for _, ep := range l.viewers {
			v.viewers[ep] = true
		}
		live[l.pipeline] = v
	}
	d.mu.Unlock()

	seen := map[string]kmsCount{}
	for _, id := range ids {
		p := KmsPipeline{ID: id, Owner: "other", Endpoints: []KmsEndpoint{}}
		children, err := inv[[]string](ctx, k, id, "getChildren", nil)
		if err != nil {
			continue
		}
		if sec, err := inv[int64](ctx, k, id, "getCreationTime", nil); err == nil && sec > 0 {
			t := time.Unix(sec, 0)
			p.Created = &t
		}
		own, ours := live[id]
		if ours {
			p.Owner, p.Desktop, p.Viewers = "desktop", own.id, len(own.viewers)
		}
		for _, c := range children {
			e := KmsEndpoint{ID: c, Type: kmsType(c)}
			switch e.Type {
			case "WebRtcEndpoint":
				e.Media, _ = inv[string](ctx, k, c, "getMediaState", nil)
				e.Conn, _ = inv[string](ctx, k, c, "getConnectionState", nil)
				stats, _ := inv[map[string]kmsStats](ctx, k, c, "getStats", map[string]any{"mediaType": "VIDEO"})
				for _, s := range stats {
					switch s.Type {
					case "inboundrtp":
						e.BytesIn += s.BytesReceived
						e.Packets += s.PacketsRecv
						e.PacketsLost += s.PacketsLost
						e.Jitter = max(e.Jitter, s.Jitter)
						e.Remb = max(e.Remb, s.Remb)
					case "outboundrtp":
						e.BytesOut += s.BytesSent
						e.Packets += s.PacketsSent
						e.RTT = max(e.RTT, s.RoundTripTime)
					}
				}
				if ours && c == own.pub {
					e.Role = "publisher"
				} else if ours && own.viewers[c] {
					e.Role = "viewer"
				}
				seen[c] = kmsCount{in: e.BytesIn, out: e.BytesOut, at: now}
			case "RecorderEndpoint":
				e.URI, _ = inv[string](ctx, k, c, "getUri", nil)
				e.State, _ = inv[string](ctx, k, c, "getState", nil)
				if mm := desktopFileRe.FindStringSubmatch(e.URI); mm != nil && strings.HasPrefix(e.URI, d.kmsDir+"/") {
					e.Role = "recorder"
					if !ours {
						p.Owner = "stale"
						p.Desktop, _ = strconv.ParseInt(mm[1], 10, 64)
					}
				}
			}
			p.Endpoints = append(p.Endpoints, e)
		}
		if p.Desktop != 0 {
			if ds, err := st.Desktop(ctx, p.Desktop); err == nil && ds != nil {
				p.Email, p.Practice, p.Title = ds.Email, ds.Practice, ds.Title
			}
		}
		out.Pipelines = append(out.Pipelines, p)
	}

	// A restart's leftovers: stop the recorder (the file ends well) and free the pipeline.
	kept := out.Pipelines[:0]
	for _, p := range out.Pipelines {
		if p.Owner == "stale" && p.Created != nil && p.Created.Before(d.started.Add(-2*time.Second)) {
			for _, e := range p.Endpoints {
				if e.Type == "RecorderEndpoint" {
					_, _ = k.Invoke(ctx, e.ID, "stopAndWait", nil)
				}
			}
			if err := k.Release(ctx, p.ID); err != nil {
				log.Printf("kurento: stale pipeline %s (desktop %d) not released: %v", p.ID, p.Desktop, err)
			} else {
				log.Printf("kurento: released the stale pipeline %s (desktop %d, of %s)", p.ID, p.Desktop, p.Created.Format(time.RFC3339))
				continue
			}
		}
		kept = append(kept, p)
	}
	out.Pipelines = kept

	// The rates, from the counters of the sample before.
	m.mu.Lock()
	for pi := range out.Pipelines {
		for ei := range out.Pipelines[pi].Endpoints {
			e := &out.Pipelines[pi].Endpoints[ei]
			if b, ok := m.prev[e.ID]; ok {
				if dt := now.Sub(b.at).Seconds(); dt > 0 {
					e.BitrateIn = max(0, float64(e.BytesIn-b.in)*8/dt)
					e.BitrateOut = max(0, float64(e.BytesOut-b.out)*8/dt)
				}
			}
		}
	}
	m.prev = seen
	m.mu.Unlock()
	sort.SliceStable(out.Pipelines, func(a, b int) bool {
		rank := map[string]int{"desktop": 0, "stale": 1, "other": 2}
		return rank[out.Pipelines[a].Owner] < rank[out.Pipelines[b].Owner]
	})
	return out
}

// storage measures the recordings directory (the raw files and the ones that wait for the upload).
func (d *Desktops) storage() KmsStorage {
	var s KmsStorage
	_ = filepath.WalkDir(d.dir, func(_ string, e fs.DirEntry, err error) error {
		if err != nil || e.IsDir() {
			return nil
		}
		if i, err := e.Info(); err == nil {
			s.Files++
			s.Bytes += i.Size()
		}
		return nil
	})
	var fsys syscall.Statfs_t
	if syscall.Statfs(d.dir, &fsys) == nil {
		s.DiskFree = int64(fsys.Bavail) * int64(fsys.Bsize)
		s.DiskTotal = int64(fsys.Blocks) * int64(fsys.Bsize)
	}
	return s
}

// watchKurento samples KMS until ctx ends.
func (s *server) watchKurento(ctx context.Context, every time.Duration) {
	for {
		sctx, cancel := context.WithTimeout(ctx, 20*time.Second)
		v := s.desk.sample(sctx, s.store, s.kmsMon)
		cancel()
		s.kmsMon.mu.Lock()
		was := s.kmsMon.last
		s.kmsMon.last = v
		s.kmsMon.mu.Unlock()
		if v.Up != was.Up || (!v.Up && v.Error != was.Error) {
			if v.Up {
				log.Printf("kurento: the server answers (%s)", v.Version)
			} else if !errors.Is(ctx.Err(), context.Canceled) {
				log.Printf("kurento: no sample: %s", v.Error)
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(every):
		}
	}
}

// KmsBucket is the clips' bucket as its listing gives it.
type KmsBucket struct {
	Name    string           `json:"name"`
	At      time.Time        `json:"at"`
	Error   string           `json:"error,omitempty"`
	Objects int              `json:"objects"`
	Bytes   int64            `json:"bytes"`
	ByEmail map[string]int64 `json:"-"` // bytes under desktops/<email>/
}

// listBucket sums the objects of the clips' bucket (keys desktops/<email>/...).
func (c *ClipStore) listBucket(ctx context.Context) KmsBucket {
	b := KmsBucket{Name: c.bucket, At: time.Now(), ByEmail: map[string]int64{}}
	for o := range c.s3.ListObjects(ctx, c.bucket, minio.ListObjectsOptions{Prefix: "desktops/", Recursive: true}) {
		if o.Err != nil {
			b.Error = o.Err.Error()
			break
		}
		b.Objects++
		b.Bytes += o.Size
		if parts := strings.SplitN(o.Key, "/", 3); len(parts) == 3 {
			b.ByEmail[parts[1]] += o.Size
		}
	}
	return b
}

// watchBucket lists the bucket now and each `every` until ctx ends.
func (s *server) watchBucket(ctx context.Context, every time.Duration) {
	for {
		lctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
		b := s.desk.objects.listBucket(lctx)
		cancel()
		s.kmsMon.mu.Lock()
		s.kmsMon.bucket = &b
		s.kmsMon.mu.Unlock()
		select {
		case <-ctx.Done():
			return
		case <-time.After(every):
		}
	}
}

// KmsStored is the stored clips: by student (database), and the bucket's own numbers.
type KmsStored struct {
	Clips    int                `json:"clips"`
	Bytes    int64              `json:"bytes"`
	Seconds  float64            `json:"seconds"`
	Students []KmsStoredStudent `json:"students"`
	Bucket   *KmsBucket         `json:"bucket,omitempty"`
}

type KmsStoredStudent struct {
	ClipTotal
	Bucket int64 `json:"bucket"` // bytes under the student's prefix in the bucket; -1: no listing
}

func (s *server) stored(ctx context.Context) KmsStored {
	out := KmsStored{Students: []KmsStoredStudent{}}
	totals, err := s.store.ClipTotals(ctx, "")
	if err != nil {
		log.Printf("store: %v", err)
	}
	var bucket *KmsBucket
	if s.kmsMon != nil {
		s.kmsMon.mu.Lock()
		bucket = s.kmsMon.bucket
		s.kmsMon.mu.Unlock()
	}
	out.Bucket = bucket
	for _, t := range totals {
		out.Clips += t.Clips
		out.Bytes += t.Bytes
		out.Seconds += t.Seconds
		v := KmsStoredStudent{ClipTotal: t, Bucket: -1}
		if bucket != nil && bucket.Error == "" {
			v.Bucket = bucket.ByEmail[t.Email]
		}
		out.Students = append(out.Students, v)
	}
	return out
}

// recordingsOf gives one student's stored clips (nil without desktops).
func (s *server) recordingsOf(ctx context.Context, email string) *ClipTotal {
	if s.desk == nil {
		return nil
	}
	t, err := s.store.ClipTotals(ctx, email)
	if err != nil || len(t) == 0 {
		return &ClipTotal{Email: email}
	}
	return &t[0]
}

func (s *server) kmsLast() (KmsSample, bool) {
	if s.desk == nil || s.kmsMon == nil {
		return KmsSample{}, false
	}
	s.kmsMon.mu.Lock()
	defer s.kmsMon.mu.Unlock()
	return s.kmsMon.last, true
}

func (s *server) adminKurentoRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/kurento", func(w http.ResponseWriter, r *http.Request) {
		v, ok := s.kmsLast()
		if !ok {
			writeJSON(w, map[string]any{"enabled": false})
			return
		}
		writeJSON(w, map[string]any{"enabled": true, "sample": v, "every": int(s.kmsEvery.Seconds()), "stored": s.stored(r.Context()),
			"grafana": env("KURENTO_GRAFANA_URL", ""), "page": env("KURENTO_PAGE_URL", "")})
	})
}

// metricsHandler gives the Prometheus text format: totals only, no student data.
func (s *server) metricsHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /metrics", func(w http.ResponseWriter, r *http.Request) {
		var b strings.Builder
		gauge := func(name, help string, v float64, labels ...string) {
			if !strings.Contains(b.String(), "# TYPE "+name+" ") {
				fmt.Fprintf(&b, "# HELP %s %s\n# TYPE %s gauge\n", name, help, name)
			}
			l := ""
			for i := 0; i+1 < len(labels); i += 2 {
				if l != "" {
					l += ","
				}
				l += fmt.Sprintf("%s=%q", labels[i], labels[i+1])
			}
			if l != "" {
				l = "{" + l + "}"
			}
			fmt.Fprintf(&b, "%s%s %s\n", name, l, strconv.FormatFloat(v, 'g', -1, 64))
		}
		now := time.Now()
		live, tabs, _ := s.presence.Snapshot(now)
		gauge("console_students_online", "Students with an open console.", float64(len(live)))
		gauge("console_tabs_online", "Open console tabs.", float64(tabs))
		gauge("console_terminals_live", "Terminals that stream now.", float64(len(s.liveStreams(r.Context()))))
		if v, ok := s.kmsLast(); ok {
			up := 0.0
			if v.Up {
				up = 1
			}
			gauge("console_kurento_up", "1 when the Kurento Media Server answered the last sample.", up)
			gauge("console_kurento_sample_timestamp_seconds", "Time of the last sample.", float64(v.At.Unix()))
			gauge("console_kurento_memory_bytes", "Memory that the media server uses.", float64(v.Memory))
			gauge("console_kurento_cpu_percent", "CPU that the media server uses.", v.CPU)
			gauge("console_kurento_sessions", "JSON-RPC sessions (clients) of the media server.", float64(v.Sessions))
			pipes := map[string]int{"desktop": 0, "stale": 0, "other": 0}
			eps := map[string]int{"publisher": 0, "viewer": 0, "recorder": 0, "other": 0}
			var in, out, jitter, rtt float64
			var lost, packets int64
			viewers, noMedia := 0, 0
			for _, p := range v.Pipelines {
				pipes[p.Owner]++
				viewers += p.Viewers
				for _, e := range p.Endpoints {
					role := e.Role
					if role == "" {
						role = "other"
					}
					eps[role]++
					in += e.BitrateIn
					out += e.BitrateOut
					lost += e.PacketsLost
					packets += e.Packets
					jitter, rtt = max(jitter, e.Jitter), max(rtt, e.RTT)
					if e.Role == "publisher" && e.Media != "CONNECTED" {
						noMedia++
					}
				}
			}
			for _, o := range []string{"desktop", "stale", "other"} {
				gauge("console_kurento_pipelines", "Media pipelines: of a live desktop session, stale (no session), of other applications.", float64(pipes[o]), "owner", o)
			}
			for _, o := range []string{"publisher", "viewer", "recorder", "other"} {
				gauge("console_kurento_endpoints", "Media elements, by their role.", float64(eps[o]), "role", o)
			}
			gauge("console_desktop_viewers", "Instructors who watch a desktop now.", float64(viewers))
			gauge("console_desktops_without_media", "Live desktop sessions whose video does not arrive.", float64(noMedia))
			gauge("console_kurento_bitrate_bps", "Video bit rate of all WebRTC endpoints.", in, "direction", "in")
			gauge("console_kurento_bitrate_bps", "Video bit rate of all WebRTC endpoints.", out, "direction", "out")
			gauge("console_kurento_packets", "RTP packets of the open WebRTC endpoints.", float64(packets))
			gauge("console_kurento_packets_lost", "RTP packets that the open WebRTC endpoints lost.", float64(lost))
			gauge("console_kurento_jitter_seconds", "The largest jitter of the open WebRTC endpoints.", jitter)
			gauge("console_kurento_rtt_seconds", "The largest round-trip time of the open WebRTC endpoints.", rtt)
			gauge("console_recordings_files", "Files in the recordings directory.", float64(v.Recordings.Files))
			gauge("console_recordings_bytes", "Size of the recordings directory.", float64(v.Recordings.Bytes))
			gauge("console_recordings_disk_free_bytes", "Free space of the recordings disk.", float64(v.Recordings.DiskFree))
			gauge("console_recordings_disk_bytes", "Size of the recordings disk.", float64(v.Recordings.DiskTotal))
			st := s.stored(r.Context())
			gauge("console_recordings_stored_clips", "Desktop clips in object storage (the database's count).", float64(st.Clips))
			gauge("console_recordings_stored_bytes", "Size of the desktop clips in object storage (the database's sum).", float64(st.Bytes))
			gauge("console_recordings_stored_seconds", "Duration of the desktop clips in object storage.", st.Seconds)
			gauge("console_recordings_stored_students", "Students with a stored desktop clip.", float64(len(st.Students)))
			if b := st.Bucket; b != nil && b.Error == "" {
				gauge("console_recordings_bucket_objects", "Objects in the clips' bucket (its listing).", float64(b.Objects))
				gauge("console_recordings_bucket_bytes", "Size of the clips' bucket (its listing).", float64(b.Bytes))
			}
		}
		w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
		_, _ = w.Write([]byte(b.String()))
	})
	return mux
}
