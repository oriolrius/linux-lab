// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

// The clip queue: every desktop clip that ends (desktop.go) is remuxed
// (ffmpeg -c copy, for its duration and cues), uploaded to object storage
// (S3: the bucket DESKTOP_S3_BUCKET at DESKTOP_S3_ENDPOINT) as
// desktops/<email>/<practice>/<email>_<practice>_<session>_<clip>_<start>.webm,
// and its local files are deleted. The local recordings directory only holds
// clips while they record or wait for the upload. DESKTOP_WORKERS (2) clips
// at a time, so a class that ends at once does not start a hundred ffmpeg.
// A clip that fails stays local and is tried again by the sweep (every 5
// minutes, at most maxAttempts times); a restart queues what it cut.
package main

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

const maxAttempts = 10

// ClipStore is the object storage of the clips.
type ClipStore struct {
	s3     *minio.Client
	bucket string
}

func NewClipStore(endpoint, bucket, accessKey, secret string) (*ClipStore, error) {
	secure := strings.HasPrefix(endpoint, "https://")
	host := strings.TrimPrefix(strings.TrimPrefix(endpoint, "https://"), "http://")
	c, err := minio.New(strings.TrimRight(host, "/"), &minio.Options{Creds: credentials.NewStaticV4(accessKey, secret, ""),
		Secure: secure, Region: "us-east-1", BucketLookup: minio.BucketLookupPath})
	if err != nil {
		return nil, err
	}
	return &ClipStore{s3: c, bucket: bucket}, nil
}

// enqueue asks a worker to store a clip (once at a time per clip).
func (d *Desktops) enqueue(id int64) {
	d.mu.Lock()
	if d.inflight[id] {
		d.mu.Unlock()
		return
	}
	d.inflight[id] = true
	d.mu.Unlock()
	select {
	case d.queue <- id:
	default: // full: the sweep takes it later
		d.mu.Lock()
		delete(d.inflight, id)
		d.mu.Unlock()
	}
}

// startClipWorkers runs the queue's workers and the sweep.
func (s *server) startClipWorkers(n int) {
	for i := 0; i < n; i++ {
		go func() {
			for id := range s.desk.queue {
				s.storeClip(id)
				s.desk.mu.Lock()
				delete(s.desk.inflight, id)
				s.desk.mu.Unlock()
			}
		}()
	}
	go func() {
		for range time.Tick(5 * time.Minute) {
			s.desk.sweep(s)
		}
	}()
}

// sweep queues the clips that ended and are not stored yet.
func (d *Desktops) sweep(s *server) {
	l, err := s.store.ClipsToStore(context.Background(), maxAttempts)
	if err != nil {
		log.Printf("clip sweep: %v", err)
		return
	}
	for _, c := range l {
		d.enqueue(c.ID)
	}
}

func (s *server) storeClip(id int64) {
	ctx := context.Background()
	c, err := s.store.Clip(ctx, id)
	if err != nil || c == nil || (c.Status != "pending" && c.Status != "failed") {
		return
	}
	ds, err := s.store.Desktop(ctx, c.SessionID)
	if err != nil || ds == nil {
		return
	}
	raw := filepath.Join(s.desk.dir, filepath.Clean("/"+c.Raw))
	st, err := os.Stat(raw)
	if err != nil || st.Size() < 1024 {
		_ = s.store.ClipEmpty(ctx, id)
		if err == nil {
			_ = os.Remove(raw)
		}
		return
	}
	_ = s.store.ClipStatus(ctx, id, "processing")
	started := time.Now()
	wctx, cancel := context.WithTimeout(ctx, 3*time.Hour)
	defer cancel()
	src := raw
	tmp := filepath.Join(s.desk.finalDir, fmt.Sprintf("clip-%d.webm", id))
	cmd := exec.CommandContext(wctx, "ffmpeg", "-nostdin", "-loglevel", "error", "-y", "-i", raw, "-c", "copy",
		"-metadata", "title="+ds.Title, "-f", "webm", tmp)
	if b, err := cmd.CombinedOutput(); err != nil {
		// The raw file plays too, without duration: store it as it is.
		log.Printf("clip %d remux: %v %s", id, err, trunc(string(b), 300))
		_ = os.Remove(tmp)
	} else {
		src = tmp
	}
	dur := probeDuration(wctx, src)
	fi, err := os.Stat(src)
	if err != nil {
		_ = s.store.ClipFailed(ctx, id, trunc(err.Error(), 200))
		return
	}
	// Named now: the practice may have changed while it recorded.
	key := clipKey(ds.Email, ds.Practice, ds.ID, c.Seq, c.Started)
	if s.desk.objects != nil {
		_, err = s.desk.objects.s3.FPutObject(wctx, s.desk.objects.bucket, key, src, minio.PutObjectOptions{
			ContentType: "video/webm", UserMetadata: map[string]string{"title": ds.Title, "email": ds.Email}})
		if err != nil {
			log.Printf("clip %d upload: %v", id, err)
			if src == tmp {
				_ = os.Remove(tmp)
			}
			_ = s.store.ClipFailed(ctx, id, trunc("upload: "+err.Error(), 200))
			return
		}
		if src == tmp {
			_ = os.Remove(tmp)
		}
	} else {
		// No object storage: the clip stays here, under its final name.
		local := filepath.Join(s.desk.finalDir, filepath.Base(key))
		if err := os.Rename(src, local); err != nil {
			_ = s.store.ClipFailed(ctx, id, trunc(err.Error(), 200))
			return
		}
		key = "file:" + filepath.Base(key)
	}
	if src != raw || s.desk.objects != nil {
		_ = os.Remove(raw)
	}
	_ = s.store.ClipStored(ctx, id, key, fi.Size(), dur)
	log.Printf("clip %d (desktop %d #%d) stored: %s, %d bytes, %.0f s, in %s", id, ds.ID, c.Seq, key, fi.Size(), dur,
		time.Since(started).Round(time.Second))
}

func probeDuration(ctx context.Context, f string) float64 {
	b, err := exec.CommandContext(ctx, "ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f).Output()
	if err != nil {
		return 0
	}
	v, _ := strconv.ParseFloat(strings.TrimSpace(string(b)), 64)
	return v
}

// serveClip sends a clip (Range requests work): from object storage, or the
// local file while it waits for the upload.
func (d *Desktops) serveClip(w http.ResponseWriter, r *http.Request, s *server, sessionID, clipID int64) {
	c, err := s.store.Clip(r.Context(), clipID)
	if err != nil || c == nil || c.SessionID != sessionID || c.Status == "recording" || c.Status == "empty" {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	ds, _ := s.store.Desktop(r.Context(), sessionID)
	name := fmt.Sprintf("desktop-%d-%d.webm", sessionID, c.Seq)
	if ds != nil {
		name = deskFile(ds.Email, ds.Practice, ds.ID, c.Seq, c.Started)
	}
	w.Header().Set("Content-Type", "video/webm")
	w.Header().Set("Cache-Control", "private, max-age=3600")
	switch {
	case c.Status == "stored" && strings.HasPrefix(c.Key, "file:"):
		d.serveFile(w, r, filepath.Join(d.finalDir, filepath.Base(strings.TrimPrefix(c.Key, "file:"))), filepath.Base(c.Key))
	case c.Status == "stored" && d.objects != nil:
		obj, err := d.objects.s3.GetObject(r.Context(), d.objects.bucket, c.Key, minio.GetObjectOptions{})
		if err != nil {
			http.Error(w, "storage failed", http.StatusBadGateway)
			return
		}
		defer obj.Close()
		st, err := obj.Stat()
		if err != nil {
			log.Printf("clip %d: %v", clipID, err)
			http.Error(w, "not found", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Disposition", fmt.Sprintf("inline; filename=%q", filepath.Base(c.Key)))
		http.ServeContent(w, r, "", st.LastModified, obj)
	case c.Raw != "":
		d.serveFile(w, r, filepath.Join(d.dir, filepath.Clean("/"+c.Raw)), name)
	default:
		http.Error(w, "not found", http.StatusNotFound)
	}
}

func (d *Desktops) serveFile(w http.ResponseWriter, r *http.Request, path, name string) {
	f, err := os.Open(path)
	if err != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	defer f.Close()
	st, _ := f.Stat()
	w.Header().Set("Content-Disposition", fmt.Sprintf("inline; filename=%q", name))
	http.ServeContent(w, r, "", st.ModTime(), f)
}
