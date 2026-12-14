<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import type { DesktopView, StreamView, StudentDetail } from './types'
import { at, browser, secs, span, termLabel } from './fmt'
import { withPlayer } from './route'
import { accountHref, live, money, statusLabel } from './aws'
import BudgetBar from './BudgetBar.vue'
import PendingLeases from './PendingLeases.vue'
import LlmStudent from './LlmStudent.vue'
import { fqdn, useTailnet } from './tailnet'

const props = defineProps<{ email: string }>()
const student = ref<StudentDetail | null>(null)
const error = ref('')
let retry = () => {}

type Group = NonNullable<StudentDetail['groups']>[number]
/** A workshop's desktops and terminals in one list: the live ones first, then the newest start first. */
function sessions(g: Group): { key: string; d?: DesktopView; s?: StreamView }[] {
  const all = [
    ...g.desktops.map((d) => ({ key: `d${d.id}`, d, live: d.live, at: d.created })),
    ...g.streams.map((s) => ({ key: `s${s.id}`, s, live: s.streaming, at: s.created })),
  ]
  return all.sort((a, b) => Number(b.live) - Number(a.live) || Date.parse(b.at) - Date.parse(a.at))
}

/** The page's tabs: the long lists are one at a time. */
type Tab = 'sessions' | 'aws' | 'agent'
const tab = ref<Tab>('sessions')
/** Which sessions the Sessions tab shows. */
type Filter = 'all' | 'live' | 'rec' | 'desktop' | 'terminal'
const filter = ref<Filter>('all')
const FILTERS: [Filter, string][] = [['all', 'All'], ['live', 'Live'], ['rec', 'With recording'], ['desktop', 'Desktops'], ['terminal', 'Terminals']]
/** A workshop shows this many sessions until "Show all". */
const PAGE = 6
/** Workshops opened or closed by hand (else: open when it is the first or has a live session), and those shown in full. */
const opened = reactive(new Map<string, boolean>())
const full = reactive(new Set<string>())

type Entry = ReturnType<typeof sessions>[number]
const isLive = (e: Entry) => !!(e.d?.live || e.s?.streaming)
const hasRec = (e: Entry) => !!(e.d?.clips.some(c => c.video) || e.s?.recordings.length)
function shown(g: Group): Entry[] {
  const f = filter.value
  return sessions(g).filter(e => f === 'all' || (f === 'live' ? isLive(e) : f === 'rec' ? hasRec(e) : f === 'desktop' ? !!e.d : !!e.s))
}
const groups = computed(() => (student.value?.groups ?? []).map((g, i) => {
  const list = shown(g)
  const key = g.practice || '-'
  const live = sessions(g).filter(isLive).length
  return { g, key, list, live, open: opened.get(key) ?? (i === 0 || live > 0), rows: full.has(key) ? list : list.slice(0, PAGE) }
}))
const totals = computed(() => {
  const all = (student.value?.groups ?? []).flatMap(g => sessions(g))
  return { sessions: all.length, live: all.filter(isLive).length, seconds: (student.value?.groups ?? []).reduce((n, g) => n + g.seconds, 0) }
})
function size(v: number) {
  if (!Number.isFinite(v) || v <= 0) return '0 B'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(u.length - 1, Math.floor(Math.log(v) / Math.log(1024)))
  return `${(v / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`
}
/** The live terminal where the student's coding agent runs (the page opens it at boot with the name "codewhale"). */
const agent = computed(() => student.value?.groups?.flatMap(g => g.streams).find(s => s.streaming && s.termName === 'codewhale'))
/** The student's machine in the tailnet (the Tailnet page has the rest). */
const { data: tailnet, load: loadTailnet } = useTailnet()
const node = computed(() => tailnet.value?.nodes?.find(n => n.email === props.email.toLowerCase()))
const pendingLeases = computed(() => student.value?.aws?.leases.filter(l => l.status === 'PendingApproval').length ?? 0)

watch(() => props.email, (email, _, cleanup) => {
  student.value = null
  tab.value = 'sessions'
  filter.value = 'all'
  opened.clear()
  full.clear()
  error.value = ''
  const controller = new AbortController()
  let timer: number | undefined
  let pending = false

  async function load() {
    if (pending) return
    pending = true
    clearTimeout(timer)
    try {
      const response = await fetch(`/api/students/${encodeURIComponent(email)}`, { cache: 'no-store', signal: controller.signal })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const data: StudentDetail = await response.json()
      if (controller.signal.aborted) return
      student.value = data
      error.value = ''
    } catch {
      if (!controller.signal.aborted) error.value = student.value ? 'The profile could not refresh. Showing the last update.' : 'The student profile could not load.'
    } finally {
      pending = false
      if (!controller.signal.aborted) timer = window.setTimeout(load, 5000)
    }
  }
  retry = load
  load()
  loadTailnet(controller.signal)
  cleanup(() => { controller.abort(); clearTimeout(timer) })
}, { immediate: true })
</script>

<template>
  <a class="back-link" href="#/students"><span aria-hidden="true">←</span> All students</a>
  <div class="page-heading">
    <h1>{{ student?.name || props.email }}</h1>
    <p v-if="student?.name" class="muted profile-email">{{ student.email }}</p>
  </div>
  <p v-if="error" class="err" role="alert">{{ error }} <button type="button" @click="retry()">Retry</button></p>
  <p v-if="!student && !error" class="muted" role="status">Loading student profile…</p>
  <template v-if="student">
    <section aria-label="Student details">
      <dl class="profile-facts">
        <div>
          <dt>Status</dt>
          <dd><span class="dot" :class="{ on: student.online }" aria-hidden="true"></span>{{ student.online ? 'Online' : 'Offline' }}</dd>
        </div>
        <div>
          <dt>Latest workshop</dt>
          <dd>{{ student.choices[0]?.practice || 'No selection' }}</dd>
        </div>
        <div>
          <dt>Sessions</dt>
          <dd>{{ totals.sessions }}<small class="muted">{{ totals.live ? `${totals.live} live · ` : '' }}{{ secs(totals.seconds) }} recorded</small></dd>
        </div>
        <div>
          <dt>Coding agent</dt>
          <dd v-if="agent"><button type="button" class="live talk" @click="withPlayer('watch', agent.id, true)">Talk to Codewhale</button></dd>
          <dd v-else class="muted">Not live now</dd>
        </div>
        <div v-if="student.recordings">
          <dt>Desktop recordings</dt>
          <dd>{{ size(student.recordings.bytes) }}<small class="muted">{{ student.recordings.clips }} clips · {{ secs(student.recordings.seconds) }} stored</small></dd>
        </div>
        <div v-if="tailnet?.enabled">
          <dt>Tailnet machine</dt>
          <dd v-if="node">
            <span class="dot" :class="{ on: node.online }" aria-hidden="true"></span><a href="#/tailnet" :title="fqdn(node, tailnet.domain)">{{ node.name }}</a>
            <small class="muted"><code>{{ node.ipv4 }}</code> · {{ node.online ? 'online' : 'offline' }}</small>
          </dd>
          <dd v-else>No machine</dd>
        </div>
        <div>
          <dt>asciinema account</dt>
          <dd>
            <a v-if="student.asciinemaUrl" :href="student.asciinemaUrl" target="_blank" rel="noopener">{{ student.asciinema?.username }} <span aria-hidden="true">↗</span></a>
            <span v-else>{{ student.asciinema?.username || 'No account yet' }}</span>
            <small v-if="student.asciinema?.created" class="muted">Created by the backoffice</small>
          </dd>
        </div>
      </dl>
      <details v-if="student.choices.length" class="form-answers">
        <summary>Workshop selections ({{ student.choices.length }})</summary>
        <ul>
          <li v-for="c in student.choices" :key="c.id"><strong>{{ c.practice }}</strong> <time :datetime="c.at">{{ at(c.at) }}</time></li>
        </ul>
      </details>
    </section>
    <div class="tabs" role="tablist" aria-label="Student sections">
      <button type="button" role="tab" :aria-selected="tab === 'sessions'" @click="tab = 'sessions'">Sessions <span class="count">{{ totals.sessions }}</span><span v-if="totals.live" class="live-count">{{ totals.live }} live</span></button>
      <button v-if="student.aws" type="button" role="tab" :aria-selected="tab === 'aws'" @click="tab = 'aws'">AWS sandbox <span class="count">{{ student.aws.leases.length }}</span><span v-if="pendingLeases" class="live-count warn">{{ pendingLeases }} to review</span></button>
      <button type="button" role="tab" :aria-selected="tab === 'agent'" @click="tab = 'agent'">Coding agent</button>
    </div>
    <template v-if="student.aws && tab === 'aws'">
      <h2 class="sr-only">AWS sandbox</h2>
      <section aria-label="AWS sandbox">
        <PendingLeases v-if="student.aws.leases.some(l => l.status === 'PendingApproval')"
          :leases="student.aws.leases.filter(l => l.status === 'PendingApproval')" @changed="retry()" />
        <table v-if="student.aws.leases.some(l => l.access)" aria-label="Leases on accounts with your role">
          <thead><tr><th>Lease</th><th>Status</th><th>Spent / budget</th><th>This month</th><th>Active services</th><th>Account</th></tr></thead>
          <tbody>
            <tr v-for="l in student.aws.leases.filter(l => l.access)" :key="l.leaseId">
              <td>{{ l.template }}</td>
              <td>{{ statusLabel[l.status] || l.status }}</td>
              <td><BudgetBar :cost="l.cost" :max="l.maxSpend" /></td>
              <td>{{ money(l.scan?.mtd) }}</td>
              <td><span v-for="s in l.scan?.services ?? []" :key="s" class="tag ok">{{ s }}</span><span v-if="live(l) && !l.scan?.services?.length" class="muted">None</span></td>
              <td><a :href="accountHref(l.accountId!)">{{ l.accountId }}</a></td>
            </tr>
          </tbody>
        </table>
        <p v-if="!student.aws.leases.length && !student.aws.withoutAccess" class="muted">No lease. The student requests one in the Innovation Sandbox portal; it then shows here for approval.</p>
        <p v-if="student.aws.withoutAccess" class="muted">{{ student.aws.withoutAccess }} active lease(s) on accounts where you have no role.</p>
      </section>
    </template>
    <LlmStudent v-if="tab === 'agent'" :email="props.email" />
    <template v-if="tab === 'sessions'">
    <h2 class="sr-only">Workshop history</h2>
    <section v-if="!student.groups?.length"><p class="muted">This student has no terminal or desktop sessions yet.</p></section>
    <div v-else class="filters" role="group" aria-label="Show sessions">
      <button v-for="[f, label] in FILTERS" :key="f" type="button" :aria-pressed="filter === f" @click="filter = f">{{ label }}</button>
    </div>
    <section v-for="{ g, key, list, live: liveN, open, rows } in groups" :key="key" class="workshop" :aria-label="g.practice || 'No workshop selected'">
      <button type="button" class="workshop-heading" :aria-expanded="open" @click="opened.set(key, !open)">
        <span class="chev" aria-hidden="true">{{ open ? '▾' : '▸' }}</span>
        <h3>{{ g.practice || 'No workshop selected' }}</h3>
        <span v-if="liveN" class="live-count">{{ liveN }} live</span>
        <span class="muted grow">{{ g.streams.length }} {{ g.streams.length === 1 ? 'terminal' : 'terminals' }}<template v-if="g.desktops.length"> · {{ g.desktops.length }} {{ g.desktops.length === 1 ? 'desktop' : 'desktops' }}</template> · {{ secs(g.seconds) }} recorded</span>
      </button>
      <p v-if="open && !list.length" class="muted none">No session matches this filter.</p>
      <ul v-if="open && list.length" class="sessions">
        <template v-for="e in rows" :key="e.key">
          <li v-if="e.d">
            <div class="session-details">
              <div class="session-title">
                <strong>Desktop</strong>
                <span class="muted" :title="e.d.title">Session #{{ e.d.id }}</span>
              </div>
              <div class="session-meta">
                <time :datetime="e.d.created">Started {{ at(e.d.created) }}</time>
                <span v-if="e.d.duration">Duration {{ secs(e.d.duration) }}</span>
                <span v-else-if="e.d.live || e.d.ended">Duration {{ span(e.d.connected ?? e.d.created, e.d.live ? undefined : e.d.ended) }}</span>
                <span :title="e.d.userAgent">{{ browser(e.d.userAgent) || 'Unknown browser' }}</span>
              </div>
            </div>
            <div class="session-actions">
              <button v-if="e.d.live" type="button" class="live" :aria-label="`Watch desktop ${e.d.id} live`" @click="withPlayer('desk', e.d.id)">Watch live</button>
              <template v-for="c in e.d.clips" :key="c.id">
                <button v-if="c.video" type="button" :title="c.status === 'stored' ? 'In object storage' : 'Waiting to move to object storage'"
                  :aria-label="`Play clip ${c.seq} of desktop ${e.d.id}`" @click="withPlayer('video', `${e.d.id}-${c.id}`)">{{ e.d.clips.length > 1 ? `Clip ${c.seq}` : 'Play recording' }}<template v-if="c.duration"> · {{ secs(c.duration) }}</template></button>
                <span v-else-if="c.status === 'recording' && e.d.clips.length > 1" class="muted">Clip {{ c.seq }} recording…</span>
              </template>
              <span v-if="e.d.clips.some(c => c.status === 'pending' || c.status === 'processing')" class="muted">Moving to storage…</span>
              <span v-if="e.d.clips.some(c => c.status === 'failed')" class="muted" :title="e.d.clips.find(c => c.status === 'failed')?.error">Upload failed, retrying</span>
              <span v-if="!e.d.live && !e.d.clips.length" class="muted">{{ e.d.status === 'failed' ? 'Failed' : 'No recording' }}</span>
            </div>
          </li>
          <li v-else-if="e.s">
            <div class="session-details">
              <div class="session-title">
                <strong>{{ termLabel(e.s.term, e.s.termName) }}</strong>
                <a :href="e.s.url" target="_blank" rel="noopener" :title="e.s.title">Stream #{{ e.s.streamId }} <span aria-hidden="true">↗</span></a>
              </div>
              <div class="session-meta">
                <time :datetime="e.s.created">Started {{ at(e.s.created) }}</time>
                <span v-if="e.s.streaming || e.s.ended">Duration {{ span(e.s.connected ?? e.s.created, e.s.streaming ? undefined : e.s.ended) }}</span>
                <span :title="e.s.userAgent">{{ browser(e.s.userAgent) || 'Unknown browser' }}</span>
              </div>
            </div>
            <div class="session-actions">
              <button v-if="e.s.streaming" type="button" class="live" :aria-label="`Watch stream ${e.s.streamId} live`" @click="withPlayer('watch', e.s.id)">Watch live</button>
              <span v-else class="muted">{{ e.s.ended ? 'Ended' : 'Offline' }}</span>
              <button v-for="r in e.s.recordings" :key="r.id" type="button" :aria-label="`Play recording ${r.id}, ${secs(r.duration)}`" @click="withPlayer('rec', r.id)">Play recording · {{ secs(r.duration) }}</button>
              <span v-if="!e.s.recordings.length && !e.s.streaming" class="muted">No recording</span>
            </div>
          </li>
        </template>
      </ul>
      <button v-if="open && list.length > PAGE" type="button" class="more" @click="full.has(key) ? full.delete(key) : full.add(key)">
        {{ full.has(key) ? 'Show fewer' : `Show all ${list.length} sessions` }}
      </button>
    </section>
    </template>
  </template>
</template>

<style scoped>
.back-link { display: inline-flex; gap: .45rem; align-items: center; margin-bottom: .85rem; }
.page-heading h1, .profile-email { overflow-wrap: anywhere; }
.profile-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr)); gap: 1.15rem; margin: 0; }
.profile-facts dt { font-size: .85em; font-weight: 600; color: var(--muted); margin-bottom: .3rem; }
.profile-facts dd { margin: 0; overflow-wrap: anywhere; }
.profile-facts small { display: block; }
.talk { min-height: 34px; padding: 4px 12px; }
.form-answers { margin-top: 1.2rem; border-top: 1px solid var(--line); padding-top: .9rem; }
.form-answers summary { cursor: pointer; font-weight: 600; }
.form-answers ul, .sessions { list-style: none; padding: 0; margin: 0; }
.form-answers ul { margin-top: .6rem; }
.form-answers li { display: flex; flex-wrap: wrap; gap: .35rem 1rem; padding: .3rem 0; }
.form-answers time { color: var(--muted); }
.tabs { display: flex; flex-wrap: wrap; gap: .25rem; margin: 1.6rem 0 1rem; border-bottom: 1px solid var(--line); position: sticky; top: 0; z-index: 2; background: var(--bg); }
.tabs button { display: inline-flex; align-items: center; gap: .45rem; padding: .7rem 1rem; border: 0; border-bottom: 3px solid transparent; border-radius: 0;
  background: none; color: var(--muted); font: inherit; font-weight: 600; cursor: pointer; margin-bottom: -1px; }
.tabs button:hover { color: var(--text); }
.tabs button[aria-selected="true"] { color: var(--brand-primary); border-bottom-color: var(--brand-primary); }
.count { font-size: .8em; font-weight: 600; padding: .05rem .45rem; border-radius: 999px; background: var(--soft); color: var(--muted); }
.live-count { font-size: .78em; font-weight: 700; padding: .05rem .5rem; border-radius: 999px; background: var(--ok); color: white; white-space: nowrap; }
.live-count.warn { background: var(--warn); }
.filters { display: flex; flex-wrap: wrap; gap: .4rem; margin-bottom: 1rem; }
.filters button { padding: .3rem .8rem; border: 1px solid var(--line); border-radius: 999px; background: var(--panel); color: var(--text); font: inherit; font-size: .9em; cursor: pointer; }
.filters button[aria-pressed="true"] { background: var(--brand-primary); border-color: var(--brand-primary); color: white; }
.workshop { padding-top: .4rem; padding-bottom: .4rem; }
.workshop + .workshop { margin-top: .75rem; }
.workshop-heading, .session-title, .session-meta, .session-actions { display: flex; flex-wrap: wrap; align-items: baseline; gap: .35rem .85rem; }
.workshop-heading { width: 100%; padding: .55rem 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.workshop-heading h3 { margin: 0; }
.workshop-heading .grow { flex: 1; text-align: right; }
.chev { width: 1em; color: var(--muted); }
.none { margin: .4rem 0 .6rem; }
.more { margin: .5rem 0 .4rem; padding: .35rem .9rem; border: 1px solid var(--line); border-radius: 999px; background: var(--panel); color: var(--brand-primary); font: inherit; font-size: .9em; font-weight: 600; cursor: pointer; }
.sessions { border-top: 1px solid var(--line); }
.sessions > li { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: .5rem 1rem; padding: .6rem 0; }
.sessions > li + li { border-top: 1px solid var(--line); }
.sessions > li:last-child { padding-bottom: .2rem; }
.session-details { min-width: 0; overflow-wrap: anywhere; }
.session-title a, .workshop-heading span { font-size: .9em; }
.session-meta { margin-top: .3rem; color: var(--muted); font-size: .88em; }
.session-actions { align-items: center; gap: .5rem; }
.session-actions span { font-size: .88em; }
</style>
