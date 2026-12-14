<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { DesktopView, LiveUser, Status, StreamView } from './types'
import { ago, at, browser, span, studentHref, termLabel } from './fmt'
import { withPlayer } from './route'

const st = ref<Status | null>(null)
const error = ref('')
const filter = ref('')
const request = new AbortController()
let timer: number | undefined
let loading = false

async function load() {
  if (loading) return
  loading = true
  try {
    const r = await fetch('/api/status', { cache: 'no-store', credentials: 'same-origin', signal: request.signal })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    st.value = await r.json()
    error.value = ''
  } catch (e) {
    if (!request.signal.aborted) error.value = e instanceof Error ? e.message : String(e)
  } finally {
    loading = false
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

const live = computed(() => st.value?.live.users ?? [])
const sessions = computed(() => st.value?.keycloak.sessions ?? [])
const seen = computed(() => (st.value?.seen ?? []).filter(s => !s.online))
const accounts = computed(() => st.value?.keycloak.users ?? [])
const users = computed(() => {
  const q = filter.value.trim().toLowerCase()
  return q ? accounts.value.filter(u => `${u.email} ${u.username} ${u.firstName} ${u.lastName}`.toLowerCase().includes(q)) : accounts.value
})
const streams = computed(() => st.value?.streams ?? [])
const desktops = computed(() => st.value?.desktops ?? [])
const latest = computed(() => st.value?.choices.latest ?? [])
const recent = computed(() => st.value?.choices.recent ?? [])
const practiceOf = computed(() => new Map(latest.value.map(c => [c.email.toLowerCase(), c.practice])))
const liveEmails = computed(() => new Set(live.value.map(u => u.email.toLowerCase())))
const perPractice = computed(() => (st.value?.practices ?? []).map(p => ({
  p,
  total: latest.value.filter(c => c.practice === p).length,
  live: live.value.filter(u => practiceOf.value.get(u.email.toLowerCase()) === p).length,
})))
/** One row a student: who is online (heartbeats), with the terminals and the desktop that stream now. */
const online = computed(() => {
  const names = new Map(accounts.value.map(u => [u.email.toLowerCase(), `${u.firstName} ${u.lastName}`.trim()]))
  const rows = new Map<string, { email: string; name: string; practice: string; live?: LiveUser; streams: StreamView[]; desktops: DesktopView[] }>()
  const row = (email: string) => {
    const k = email.toLowerCase()
    let r = rows.get(k)
    if (!r) rows.set(k, r = { email, name: names.get(k) || '', practice: practiceOf.value.get(k) || '', streams: [], desktops: [] })
    return r
  }
  for (const u of live.value) row(u.email).live = u
  for (const s of streams.value) {
    const r = row(s.email)
    r.streams.push(s)
    r.name ||= s.name
    r.practice ||= s.practice
  }
  for (const d of desktops.value) {
    const r = row(d.email)
    r.desktops.push(d)
    r.name ||= d.name
    r.practice ||= d.practice
  }
  for (const r of rows.values()) r.streams.sort((a, b) => a.term - b.term || a.id - b.id)
  return [...rows.values()].sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email))
})
const viewers = (n: number) => `${n} ${n === 1 ? 'viewer' : 'viewers'}`
const emailOf = computed(() => new Map(accounts.value.map(u => [u.username, u.email])))
const now = computed(() => st.value ? Date.parse(st.value.now) : Date.now())
</script>

<template>
  <div class="overview">
    <header class="page-head overview-head">
      <div class="overview-title">
        <h1>Live overview</h1>
        <div v-if="st" class="update-meta">
          <time :datetime="st.now" title="Refreshes every 5 seconds">Updated {{ at(st.now) }}</time>
          <span v-if="st.viewer">Signed in as {{ st.viewer }}</span>
        </div>
      </div>
    </header>
    <div v-if="error" class="status-error" role="alert">
      <span>{{ st ? 'Refresh failed. Showing the last update.' : 'Could not load the overview.' }} {{ error }}</span>
      <button type="button" @click="load">Try again</button>
    </div>
    <p v-else-if="!st" class="muted" role="status">Loading classroom activity…</p>

    <template v-if="st">
      <dl class="metrics" aria-label="Classroom activity">
        <div><dt>Students online</dt><dd>{{ st.live.count }}</dd></div>
        <div v-if="st.streamsEnabled"><dt>Live terminals</dt><dd>{{ streams.length }}</dd></div>
        <div v-if="st.desktopsEnabled"><dt>Live desktops</dt><dd>{{ desktops.length }}</dd></div>
        <div><dt>Open tabs</dt><dd>{{ st.live.tabs }}</dd></div>
        <div v-if="st.keycloakEnabled"><dt>Registered accounts</dt>
          <dd>{{ st.keycloak.error && !accounts.length ? '—' : accounts.length }}</dd></div>
      </dl>

      <section class="online-panel">
        <div class="section-heading">
          <h2>Online students <span class="count">{{ online.length }}</span></h2>
          <a href="#/students">All students and recordings</a>
        </div>
        <p v-if="!online.length" class="empty-note">No students online.</p>
        <div v-else class="table-wrap">
          <table>
            <thead><tr><th>Student</th><th>Workshop</th><th>Watch live</th><th>Tabs</th><th>Time online</th><th>Last heartbeat</th><th>IP address</th><th>Browser</th></tr></thead>
            <tbody><tr v-for="u in online" :key="u.email">
              <td><a :href="studentHref(u.email)">{{ u.name || u.email }}</a><small v-if="u.name" class="cell-meta">{{ u.email }}</small></td>
              <td><span class="mobile-label">Workshop</span>{{ u.practice || 'Unassigned' }}</td>
              <td class="watch">
                <span class="mobile-label">Watch live</span>
                <span v-if="u.streams.length || u.desktops.length" class="watch-actions">
                  <button v-for="s in u.streams" :key="'t' + s.id" type="button" class="watch-btn"
                    :title="`${termLabel(s.term, s.termName)} · ${span(s.connected || s.created, undefined, now)} · ${viewers(s.viewers)}`"
                    :aria-label="`Watch ${termLabel(s.term, s.termName)} of ${u.email} live`" @click="withPlayer('watch', s.id)">
                    <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="1.5" y="3" width="17" height="14" rx="1.5" /><path d="M5 8l3 2.5L5 13M10 13.5h5" /></svg>
                    <span>{{ s.term === 0 ? 'Console' : s.term }}</span>
                  </button>
                  <button v-for="d in u.desktops" :key="'d' + d.id" type="button" class="watch-btn"
                    :title="`Desktop #${d.id} · ${span(d.connected || d.created, undefined, now)} · ${viewers(d.viewers)}`"
                    :aria-label="`Watch the desktop of ${u.email} live`" @click="withPlayer('desk', d.id)">
                    <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="1.5" y="3" width="17" height="11" rx="1.5" /><path d="M7 17.5h6M10 14v3.5" /></svg>
                    <span>Desktop</span>
                  </button>
                </span>
                <span v-else class="muted">—</span>
              </td>
              <td><span class="mobile-label">Tabs</span><template v-if="u.live">{{ u.live.tabs }} <small class="muted">({{ u.live.visibleTabs }} visible)</small></template><template v-else>—</template></td>
              <td><span class="mobile-label">Time online</span>{{ u.live ? span(u.live.since, undefined, now) : '—' }}</td>
              <td :title="u.live ? at(u.live.lastSeen) : undefined"><span class="mobile-label">Last heartbeat</span>{{ u.live ? ago(u.live.lastSeen, now) : '—' }}</td>
              <td><span class="mobile-label">IP address</span>{{ u.live?.ips?.join(', ') || '—' }}</td>
              <td class="ua" :title="u.live?.userAgent"><span class="mobile-label">Browser</span>{{ u.live ? browser(u.live.userAgent) || '—' : '—' }}</td>
            </tr></tbody>
          </table>
        </div>
      </section>

      <section>
        <div class="section-heading"><h2>Workshops</h2></div>
        <p v-if="st.choices.error" class="err" role="alert">Could not load workshop choices. {{ st.choices.error }}</p>
        <div v-if="perPractice.length" class="workshop-grid">
          <div v-for="x in perPractice" :key="x.p" class="workshop-tile">
            <strong>{{ x.p }}</strong>
            <span>{{ x.total }} {{ x.total === 1 ? 'student' : 'students' }} <span class="muted">· {{ x.live }} online</span></span>
          </div>
        </div>
        <p v-if="!latest.length && !st.choices.error" class="empty-note">No workshop selections yet.</p>
        <details v-if="latest.length" class="disclosure">
          <summary>Latest selection by student <span class="count">{{ latest.length }}</span></summary>
          <div class="table-wrap"><table>
            <thead><tr><th>Student</th><th>Workshop</th><th>Selected</th><th>IP address</th></tr></thead>
            <tbody><tr v-for="c in latest" :key="c.id">
              <td><a :href="studentHref(c.email)">{{ c.name || c.email }}</a>
                <small v-if="c.name" class="cell-meta">{{ c.email }}</small>
                <small v-if="liveEmails.has(c.email.toLowerCase())" class="online">Online</small></td>
              <td>{{ c.practice }}</td><td>{{ at(c.at) }}</td><td>{{ c.ip }}</td>
            </tr></tbody>
          </table></div>
        </details>
        <details v-if="recent.length" class="disclosure">
          <summary>Recent selections <span class="count">{{ recent.length }}</span></summary>
          <div class="table-wrap"><table>
            <thead><tr><th>Selected</th><th>Student</th><th>Workshop</th><th>Browser</th></tr></thead>
            <tbody><tr v-for="c in recent" :key="c.id">
              <td>{{ at(c.at) }}</td><td><a :href="studentHref(c.email)">{{ c.email }}</a></td>
              <td>{{ c.practice }}</td><td class="ua" :title="c.userAgent">{{ browser(c.userAgent) || '—' }}</td>
            </tr></tbody>
          </table></div>
        </details>
      </section>

      <section v-if="seen.length || st.keycloakEnabled">
        <div class="section-heading"><h2>Account activity</h2></div>
        <p v-if="st.keycloakEnabled && st.keycloak.error" class="err" role="alert">Could not refresh account data. {{ st.keycloak.error }}</p>
        <details v-if="st.keycloakEnabled" class="disclosure">
          <summary>Keycloak sessions <span class="count">{{ sessions.length }}</span></summary>
          <p v-if="!sessions.length" class="empty-note">No sessions to show.</p>
          <div v-else class="table-wrap"><table>
            <thead><tr><th>Account</th><th>Started</th><th>Last access</th><th>IP address</th></tr></thead>
            <tbody><tr v-for="s in sessions" :key="s.userId + s.start">
              <td>{{ emailOf.get(s.username) || s.username }}
                <small v-if="liveEmails.has((emailOf.get(s.username) || s.username).toLowerCase())" class="online">Online</small></td>
              <td>{{ at(s.start) }}</td><td :title="at(s.lastAccess)">{{ ago(s.lastAccess, now) }}</td><td>{{ s.ip }}</td>
            </tr></tbody>
          </table></div>
        </details>
        <details v-if="seen.length" class="disclosure">
          <summary>Recently offline <span class="count">{{ seen.length }}</span></summary>
          <p class="muted">Since the service started on {{ at(st.since) }}.</p>
          <div class="table-wrap"><table>
            <thead><tr><th>Student</th><th>Last activity</th></tr></thead>
            <tbody><tr v-for="s in seen" :key="s.email">
              <td><a :href="studentHref(s.email)">{{ s.email }}</a></td><td :title="at(s.lastSeen)">{{ ago(s.lastSeen, now) }}</td>
            </tr></tbody>
          </table></div>
        </details>
        <details v-if="st.keycloakEnabled" class="disclosure">
          <summary>Registered accounts <span class="count">{{ accounts.length }}</span></summary>
          <input v-model="filter" type="search" aria-label="Search registered accounts" placeholder="Search by name or email" />
          <p v-if="!users.length" class="empty-note">{{ filter.trim() ? 'No accounts match your search.' : 'No accounts to show.' }}</p>
          <div v-else class="table-wrap"><table>
            <thead><tr><th>Account</th><th>Name</th><th>Created</th><th>Status</th></tr></thead>
            <tbody><tr v-for="u in users" :key="u.username">
              <td>{{ u.email || u.username }} <small v-if="liveEmails.has(u.email.toLowerCase())" class="online">Online</small></td>
              <td>{{ [u.firstName, u.lastName].filter(Boolean).join(' ') || '—' }}</td>
              <td>{{ at(u.created) }}</td><td>{{ u.enabled ? 'Enabled' : 'Disabled' }}</td>
            </tr></tbody>
          </table></div>
        </details>
      </section>
    </template>
  </div>
</template>

<style scoped>
.overview-head {
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
  align-items: stretch;
  gap: 0;
  background: var(--brand-primary);
  color: #fff;
  margin-bottom: 0;
}
.overview-head::after {
  content: '';
  background: var(--brand-hero) center 53% / cover no-repeat;
}
/* One line: the title, then when it was updated and who looks. */
.overview-title {
  display: flex; flex-wrap: wrap; align-items: baseline; gap: .15rem 1.5rem;
  padding: clamp(12px, 1.3vw, 18px) clamp(16px, 2.8vw, 38px); align-self: center;
}
.overview-title h1 {
  margin: 0;
  color: #fff;
  font-size: clamp(1.6rem, 2.3vw, 2.1rem);
  line-height: 1.1;
}
.update-meta { display: flex; flex-wrap: wrap; gap: .1rem 1rem; font-size: .86rem; font-variant-numeric: tabular-nums; }
.metrics {
  display: flex;
  flex-wrap: wrap;
  margin: 0 0 clamp(16px, 2vw, 26px);
  background: var(--soft);
}
/* The number, then its label, on one line (the label comes first in the markup). */
.metrics > div {
  flex: 1 1 auto; /* a longer label takes more of the line */
  padding: clamp(8px, .9vw, 12px) clamp(16px, 2.8vw, 38px);
  display: flex;
  flex-direction: row-reverse;
  justify-content: flex-end;
  align-items: baseline;
  gap: .6rem;
  border-bottom: 1px solid var(--line);
}
.metrics > div + div { border-left: 1px solid var(--line); }
.metrics dt { color: var(--muted); font-weight: 500; font-size: .95rem; line-height: 1.2; white-space: nowrap; }
.metrics dd { margin: 0; font: 700 clamp(1.5rem, 1.9vw, 1.85rem)/1 var(--brand-font-figures); color: var(--brand-primary); font-variant-numeric: tabular-nums; }
.section-heading, .status-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: .75rem 1rem;
}
.section-heading { margin-bottom: 1rem; padding-bottom: .6rem; border-bottom: 3px solid var(--brand-accent); }
.section-heading h2 { margin: 0; }
.section-heading a { font-size: .95rem; font-weight: 500; }
.status-error { padding: .8rem 1rem; margin-block: 1rem; border-inline-start: 4px solid var(--bad); color: var(--bad); }
.mobile-label { display: none; }
/* Short cells stay on one line, so a row is as high as its buttons; the buttons may wrap. */
@media (min-width: 701px) {
  .online-panel th, .online-panel td:not(.watch) { white-space: nowrap; }
  .online-panel td.watch { min-width: 235px; } /* two buttons on a line */
}
.watch-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.watch-btn {
  display: inline-flex; align-items: center; gap: 6px;
  min-height: 32px; padding: 4px 10px; font-size: 13px; line-height: 1;
  color: #fff; background: var(--brand-primary); border-color: var(--brand-primary);
}
.watch-btn:hover { background: var(--brand-primary-strong); border-color: var(--brand-primary-strong); box-shadow: inset 0 -3px var(--brand-highlight); }
.watch-btn svg { width: 16px; height: 16px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
.count { color: var(--muted); font-size: .82em; margin-left: .3rem; font-variant-numeric: tabular-nums; }
.table-wrap { overflow-x: auto; }
.cell-meta { display: block; color: var(--muted); }
.online { color: var(--ok); font-weight: 600; }
.empty-note { color: var(--muted); margin: .6rem 0; }
.workshop-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(10rem, 100%), 1fr)); gap: .65rem; margin: .75rem 0; }
.workshop-tile { display: grid; gap: .25rem; padding: .75rem 1rem; border-inline-start: 3px solid var(--brand-highlight); background: var(--soft); }
.workshop-tile strong { font: 700 1.25rem/1.2 var(--brand-font-figures); color: var(--brand-primary); }
.workshop-tile span { font-size: .86rem; }
.disclosure { border-top: 1px solid var(--line); }
.disclosure summary::marker { color: var(--brand-accent); }
.disclosure summary { cursor: pointer; padding: .8rem .1rem; font-weight: 600; }
.disclosure input { margin-bottom: .65rem; max-width: 100%; }
.a11y { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@media (max-width: 600px) {
  .overview-head { grid-template-columns: minmax(0, 1fr); }
  .overview-head::after { display: none; }
  .metrics { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .metrics > div:last-child:nth-child(odd) { grid-column: 1 / -1; }
  .metrics > div:nth-child(odd) { border-left: 0; }
}
@media (max-width: 700px) {
  .online-panel thead { position: absolute; clip-path: inset(50%); width: 1px; height: 1px; overflow: hidden; }
  .online-panel table, .online-panel tbody { display: block; }
  .online-panel tr {
    display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: .75rem; padding: 1rem 0; border-top: 1px solid var(--line);
  }
  .online-panel td { padding: 0; border: 0; overflow-wrap: anywhere; }
  .online-panel td:first-child { grid-column: 1 / -1; }
  .online-panel .mobile-label { display: block; color: var(--muted); font-size: .79rem; }
}
</style>
