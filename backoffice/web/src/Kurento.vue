<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- The Kurento Media Server now: load, pipelines with their student and streams, recordings disk
     (backoffice kurento_admin.go). The history is in Grafana; the two pages link to each other. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { ago, at, secs, studentHref } from './fmt'
import { withPlayer } from './route'

interface Endpoint {
  id: string; type: string; role: string; media: string; conn: string; uri: string; state: string
  bytesIn: number; bytesOut: number; bitrateIn: number; bitrateOut: number
  packets: number; packetsLost: number; jitter: number; rtt: number; remb: number
}
interface Pipeline {
  id: string; created?: string; owner: 'desktop' | 'stale' | 'other'; desktop?: number
  email?: string; practice?: string; title?: string; viewers: number; endpoints: Endpoint[]
}
interface Sample {
  at: string; up: boolean; error?: string; version?: string; modules?: string[]; memory: number; cpu: number
  sessions: number; pipelines: Pipeline[]; recordings: { files: number; bytes: number; diskFree: number; diskTotal: number }
}
interface StoredStudent { email: string; sessions: number; clips: number; bytes: number; seconds: number; last?: string; bucket: number }
interface Stored {
  clips: number; bytes: number; seconds: number; students: StoredStudent[]
  bucket?: { name: string; at: string; error?: string; objects: number; bytes: number }
}
const data = ref<{ enabled: boolean; sample?: Sample; every?: number; grafana?: string; page?: string; stored?: Stored } | null>(null)
const error = ref('')
const request = new AbortController()
let timer: number | undefined

async function load() {
  try {
    const r = await fetch('/api/kurento', { cache: 'no-store', credentials: 'same-origin', signal: request.signal })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    data.value = await r.json()
    error.value = ''
  } catch (e) {
    if (!request.signal.aborted) error.value = e instanceof Error ? e.message : String(e)
  }
}
onMounted(() => {
  load()
  timer = window.setInterval(load, 5000)
})
onUnmounted(() => {
  clearInterval(timer)
  request.abort()
})

const s = computed(() => data.value?.sample)
const pipes = computed(() => s.value?.pipelines ?? [])
const desktops = computed(() => pipes.value.filter(p => p.owner === 'desktop'))
const others = computed(() => pipes.value.filter(p => p.owner !== 'desktop'))
const endpoints = computed(() => pipes.value.flatMap(p => p.endpoints))
const viewers = computed(() => pipes.value.reduce((n, p) => n + p.viewers, 0))
const bitrate = computed(() => endpoints.value.reduce((n, e) => n + e.bitrateIn, 0))
const disk = computed(() => {
  const r = s.value?.recordings
  return r?.diskTotal ? Math.round((100 * (r.diskTotal - r.diskFree)) / r.diskTotal) : 0
})

const stored = computed(() => data.value?.stored)
/** The bucket's listing and the database differ (more than 1 %): a clip without its object, or an object without its clip. */
const differs = computed(() => {
  const s = stored.value
  return !!s?.bucket && !s.bucket.error && Math.abs(s.bucket.bytes - s.bytes) > Math.max(1, s.bytes) * 0.01
})
const share = (v: number) => (stored.value?.bytes ? (100 * v) / stored.value.bytes : 0)

const publisher = (p: Pipeline) => p.endpoints.find(e => e.role === 'publisher')
const recorder = (p: Pipeline) => p.endpoints.find(e => e.type === 'RecorderEndpoint')
const out = (p: Pipeline) => p.endpoints.filter(e => e.role === 'viewer').reduce((n, e) => n + e.bitrateOut, 0)
const lostPct = (e: Endpoint) => (e.packets + e.packetsLost ? (100 * e.packetsLost) / (e.packets + e.packetsLost) : 0)
const types = (p: Pipeline) => {
  const n = new Map<string, number>()
  for (const e of p.endpoints) n.set(e.type, (n.get(e.type) ?? 0) + 1)
  return [...n].map(([t, c]) => (c > 1 ? `${c} × ${t}` : t)).join(', ') || '—'
}
const short = (id: string) => id.split('_')[0].slice(0, 8)
const file = (uri: string) => uri.split('/').pop() ?? uri

function bps(v: number) {
  if (!v) return '—'
  return v >= 1e6 ? `${(v / 1e6).toFixed(1)} Mbit/s` : `${Math.round(v / 1e3)} kbit/s`
}
function bytes(v: number) {
  if (!Number.isFinite(v) || v <= 0) return '0 B'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(u.length - 1, Math.floor(Math.log(v) / Math.log(1024)))
  return `${(v / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`
}
const ms = (v: number) => (v ? `${Math.round(v * 1000)} ms` : '—')
</script>

<template>
  <div class="page-heading">
    <h1>Kurento</h1>
    <p class="muted">The media server of the desktop sessions (WebRTC and recording): its state now. The history is in Grafana.</p>
    <p class="links">
      <a v-if="data?.grafana" :href="data.grafana" target="_blank" rel="noopener noreferrer">History in Grafana <span aria-hidden="true">↗</span></a>
      <a v-if="data?.page" :href="data.page" target="_blank" rel="noopener noreferrer">Server test page <span aria-hidden="true">↗</span></a>
    </p>
  </div>
  <p v-if="error" class="err" role="alert">{{ error }}</p>
  <p v-if="!data && !error" class="muted" role="status">Loading the media server's state…</p>
  <p v-if="data && !data.enabled" class="muted">Desktop sessions are off in this backoffice (no KURENTO_URL).</p>
  <template v-if="data?.enabled && s">
    <p v-if="!s.up && s.at.startsWith('0001')" class="muted" role="status">The first sample is not ready yet.</p>
    <p v-else-if="!s.up" class="err" role="alert">The media server does not answer: {{ s.error }}</p>
    <div class="cards" role="list" aria-label="Media server totals">
      <div class="card" role="listitem">
        <div class="num"><span class="dot big" :class="{ on: s.up }" aria-hidden="true"></span>{{ s.up ? 'Up' : 'Down' }}</div>
        <div class="label">{{ s.version ? `Kurento ${s.version}` : 'Media server' }}</div>
      </div>
      <div class="card" role="listitem"><div class="num">{{ s.cpu.toFixed(1) }} %</div><div class="label">CPU</div></div>
      <div class="card" role="listitem"><div class="num">{{ bytes(s.memory) }}</div><div class="label">Memory</div></div>
      <div class="card" role="listitem"><div class="num">{{ desktops.length }}</div><div class="label">Live desktops ({{ viewers }} watched)</div></div>
      <div class="card" role="listitem"><div class="num">{{ pipes.length }}</div><div class="label">Pipelines ({{ endpoints.length }} endpoints)</div></div>
      <div class="card" role="listitem"><div class="num">{{ bps(bitrate) }}</div><div class="label">Video that arrives</div></div>
    </div>
    <p class="muted small">Sample of {{ ago(s.at) }} (a new one each {{ data.every }} s). {{ s.sessions }} clients are connected to the server.</p>

    <h2>Desktop streams</h2>
    <section aria-label="Desktop streams">
      <p v-if="!desktops.length" class="muted">No student shares a desktop now.</p>
      <div v-else class="table-wrap">
        <table>
          <thead><tr><th>Student</th><th>Session</th><th>Started</th><th>Video</th><th>Bit rate</th><th>Lost</th><th>Jitter</th><th>Recording</th><th>Viewers</th><th><span class="sr-only">Actions</span></th></tr></thead>
          <tbody><tr v-for="p in desktops" :key="p.id">
            <td><a v-if="p.email" :href="studentHref(p.email)">{{ p.email }}</a><span v-else class="muted">—</span></td>
            <td>#{{ p.desktop }}<small v-if="p.practice" class="muted"> · {{ p.practice }}</small></td>
            <td :title="at(p.created)">{{ ago(p.created) }}</td>
            <td>
              <span v-if="publisher(p)?.media === 'CONNECTED'" class="tag ok">Arrives</span>
              <span v-else class="tag warn" title="The connection is open, but no video arrives: the shared screen has no changes, or the student's network stopped.">No video</span>
            </td>
            <td>{{ bps(publisher(p)?.bitrateIn ?? 0) }}</td>
            <td :class="{ err: publisher(p) && lostPct(publisher(p)!) > 2 }">{{ publisher(p) ? `${publisher(p)!.packetsLost} (${lostPct(publisher(p)!).toFixed(1)} %)` : '—' }}</td>
            <td>{{ ms(publisher(p)?.jitter ?? 0) }}</td>
            <td :title="recorder(p)?.uri"><span v-if="recorder(p)" class="tag" :class="{ ok: recorder(p)!.state === 'START' }">{{ recorder(p)!.state === 'START' ? 'Records' : recorder(p)!.state }}</span><span v-else class="muted">—</span></td>
            <td>{{ p.viewers }}<small v-if="p.viewers" class="muted"> · {{ bps(out(p)) }}</small></td>
            <td><button v-if="p.desktop" type="button" class="live" @click="withPlayer('desk', p.desktop)">Watch live</button></td>
          </tr></tbody>
        </table>
      </div>
    </section>

    <template v-if="others.length">
      <h2>Other pipelines</h2>
      <section aria-label="Other pipelines">
        <p class="muted">A stale pipeline wrote a desktop file, but its session is not live here now. The backoffice releases the ones that a restart left. The others belong to other applications, for example the server's test page.</p>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Pipeline</th><th>Kind</th><th>Student</th><th>Started</th><th>Elements</th><th>File</th></tr></thead>
            <tbody><tr v-for="p in others" :key="p.id">
              <td :title="p.id"><code>{{ short(p.id) }}</code></td>
              <td><span class="tag" :class="{ warn: p.owner === 'stale' }">{{ p.owner === 'stale' ? `Stale · session #${p.desktop}` : 'Other application' }}</span></td>
              <td><a v-if="p.email" :href="studentHref(p.email)">{{ p.email }}</a><span v-else class="muted">—</span></td>
              <td :title="at(p.created)">{{ ago(p.created) }}</td>
              <td>{{ types(p) }}</td>
              <td>{{ recorder(p) ? file(recorder(p)!.uri) : '—' }}</td>
            </tr></tbody>
          </table>
        </div>
      </section>
    </template>

    <template v-if="stored">
      <h2>Recordings storage <span class="count">{{ bytes(stored.bytes) }}</span></h2>
      <section aria-label="Recordings storage by student">
        <dl class="meta totals">
          <div><dt>Stored clips</dt><dd>{{ stored.clips }} of {{ stored.students.length }} students</dd></div>
          <div><dt>Video</dt><dd>{{ secs(stored.seconds) }}</dd></div>
          <div><dt>Size (database)</dt><dd>{{ bytes(stored.bytes) }}</dd></div>
          <div v-if="stored.bucket">
            <dt>Bucket {{ stored.bucket.name }}</dt>
            <dd v-if="stored.bucket.error" class="err">No listing: {{ stored.bucket.error }}</dd>
            <dd v-else>{{ stored.bucket.objects }} objects, {{ bytes(stored.bucket.bytes) }} <small class="muted">listed {{ ago(stored.bucket.at) }}</small></dd>
          </div>
        </dl>
        <p v-if="differs" class="err" role="alert">The bucket and the database differ: a clip has no object, or an object has no clip.</p>
        <p v-if="!stored.students.length" class="muted">No clip is stored yet.</p>
        <div v-else class="table-wrap">
          <table>
            <thead><tr><th>Student</th><th>Sessions</th><th>Clips</th><th>Video</th><th>Size</th><th class="grow">Share</th><th>In the bucket</th><th>Last recording</th></tr></thead>
            <tbody><tr v-for="t in stored.students" :key="t.email">
              <td><a :href="studentHref(t.email)">{{ t.email }}</a></td>
              <td>{{ t.sessions }}</td>
              <td>{{ t.clips }}</td>
              <td>{{ secs(t.seconds) }}</td>
              <td>{{ bytes(t.bytes) }}</td>
              <td><span class="meter wide" role="img" :aria-label="`${share(t.bytes).toFixed(0)} % of the storage`"><span :style="{ width: `${share(t.bytes)}%` }"></span></span>{{ share(t.bytes).toFixed(0) }} %</td>
              <td :class="{ err: t.bucket >= 0 && Math.abs(t.bucket - t.bytes) > Math.max(1, t.bytes) * 0.01 }">{{ t.bucket < 0 ? '—' : bytes(t.bucket) }}</td>
              <td :title="at(t.last)">{{ ago(t.last) }}</td>
            </tr></tbody>
          </table>
        </div>
      </section>
    </template>

    <h2>Recordings disk</h2>
    <section aria-label="Recordings disk">
      <dl class="meta">
        <div><dt>Files that wait here</dt><dd>{{ s.recordings.files }} ({{ bytes(s.recordings.bytes) }})</dd></div>
        <div><dt>Disk</dt><dd>{{ bytes(s.recordings.diskFree) }} free of {{ bytes(s.recordings.diskTotal) }}</dd></div>
        <div>
          <dt>Used</dt>
          <dd><span class="meter" role="img" :aria-label="`${disk} % used`"><span :class="{ high: disk > 85 }" :style="{ width: `${disk}%` }"></span></span> {{ disk }} %</dd>
        </div>
      </dl>
    </section>

    <details v-if="s.modules?.length" class="modules">
      <summary>Server modules ({{ s.modules.length }})</summary>
      <p><span v-for="m in s.modules" :key="m" class="tag">{{ m }}</span></p>
    </details>
  </template>
</template>

<style scoped>
h2 { margin-bottom: 12px; }
.links { display: flex; flex-wrap: wrap; gap: 8px 24px; font-weight: 500; }
.small { margin: -12px 0 24px; font-size: 14px; }
.dot.big { width: 14px; height: 14px; margin-right: 10px; vertical-align: middle; }
.meta { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr)); gap: 12px 24px; margin: 0; }
.meta dt { font-size: .85em; font-weight: 600; color: var(--muted); }
.meta dd { margin: 0; }
.meter { display: inline-block; width: 140px; height: 10px; margin-right: 8px; border-radius: 5px; background: var(--line); overflow: hidden; vertical-align: middle; }
.meter span { display: block; height: 100%; background: var(--brand-primary); }
.meter span.high { background: var(--bad); }
.meter.wide { width: min(220px, 60%); }
.totals { margin-bottom: 18px; }
.count { margin-left: 8px; font-size: .6em; font-weight: 500; color: var(--muted); }
.modules { margin-top: 8px; }
td button.live { min-height: 34px; padding: 4px 12px; white-space: nowrap; }
</style>
