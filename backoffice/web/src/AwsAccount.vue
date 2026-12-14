<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- One sandbox account: its lease, spend (Cost Explorer), active resources, recent activity, credentials and console. -->
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { AwsAccountDetail, AwsResource } from './types'
import { live, money, post, roleName, statusLabel } from './aws'
import { ago, at, studentHref } from './fmt'
import BudgetBar from './BudgetBar.vue'

const props = defineProps<{ id: string }>()
const d = ref<AwsAccountDetail | null>(null)
const error = ref('')
const scanning = ref(false)
const scanMsg = ref('')
const creds = ref<{ role: string; exports: string; expiration: string } | null>(null)
const credBusy = ref('')
const copied = ref(false)
const showOther = ref(false)
let controller = new AbortController()
let timer: number | undefined

async function load() {
  clearTimeout(timer)
  try {
    const r = await fetch(`/api/aws/accounts/${props.id}`, { cache: 'no-store', signal: controller.signal })
    if (!r.ok) throw new Error(r.status === 403 ? 'You have no role on this account.' : `HTTP ${r.status}`)
    d.value = await r.json()
    error.value = ''
  } catch (e) {
    if (!controller.signal.aborted) error.value = (e as Error).message
  } finally {
    if (!controller.signal.aborted) timer = window.setTimeout(load, 30000)
  }
}

watch(() => props.id, () => {
  controller.abort()
  controller = new AbortController()
  d.value = null
  creds.value = null
  load()
}, { immediate: true })

async function scanNow() {
  scanning.value = true
  scanMsg.value = ''
  try {
    await post(`/api/aws/accounts/${props.id}/scan`)
    await load()
    scanMsg.value = 'Scan done.'
  } catch (e) {
    scanMsg.value = `Scan failed: ${(e as Error).message}`
  } finally {
    scanning.value = false
  }
}

async function getCreds(role: string) {
  credBusy.value = role
  try {
    const r = await post<{ role: string; exports: string; credentials: { expiration: string } }>(`/api/aws/accounts/${props.id}/credentials`, { role })
    creds.value = { role: r.role, exports: r.exports, expiration: r.credentials.expiration }
    copied.value = false
  } catch (e) {
    alert(`Credentials failed: ${(e as Error).message}`)
  } finally {
    credBusy.value = ''
  }
}

async function openConsole(role: string) {
  const w = window.open('about:blank', '_blank')
  try {
    const r = await post<{ url: string }>(`/api/aws/accounts/${props.id}/console`, { role })
    if (w) { w.opener = null; w.location.href = r.url } else location.href = r.url
  } catch (e) {
    w?.close()
    alert(`Console link failed: ${(e as Error).message}`)
  }
}

async function copy() {
  if (!creds.value) return
  await navigator.clipboard.writeText(creds.value.exports)
  copied.value = true
}

const lease = computed(() => d.value?.leases?.find(live) ?? d.value?.leases?.[0])
const scan = computed(() => d.value?.scan)
const active = computed(() => (scan.value?.resources ?? []).filter(r => r.active))
const known = new Set(['EC2', 'EBS', 'VPC', 'ELB', 'RDS', 'Lambda', 'S3', 'EKS', 'ECS', 'SageMaker', 'DynamoDB', 'ElastiCache', 'OpenSearch'])
const idle = computed(() => (scan.value?.resources ?? []).filter(r => !r.active && known.has(r.service)))
const other = computed(() => (scan.value?.resources ?? []).filter(r => !r.active && !known.has(r.service)))
const daily = computed(() => scan.value?.cost?.daily ?? [])
const maxDay = computed(() => Math.max(0.01, ...daily.value.map(x => x.amount)))
const yesterday = computed(() => (daily.value.length >= 2 ? daily.value[daily.value.length - 2].amount : NaN))
const label = (r: AwsResource) => r.name ? `${r.name} (${r.id})` : r.id
</script>

<template>
  <a class="back-link" href="#/aws"><span aria-hidden="true">←</span> AWS sandbox</a>
  <div class="page-heading">
    <h1>{{ d?.account?.name || id }}</h1>
    <p class="muted">Account {{ id }}<template v-if="d?.account?.email"> · {{ d.account.email }}</template></p>
  </div>
  <p v-if="error" class="err" role="alert">{{ error }} <button type="button" @click="load">Retry</button></p>
  <p v-if="!d && !error" class="muted" role="status">Loading the account…</p>
  <template v-if="d">
    <section aria-label="Lease and access">
      <dl class="facts">
        <div v-if="lease">
          <dt>Student</dt>
          <dd>
            <a v-if="lease.workshop" :href="studentHref(lease.email)">{{ lease.name || lease.email }}</a>
            <span v-else>{{ lease.name || lease.email }}</span>
            <small v-if="lease.name" class="muted block">{{ lease.email }}</small>
          </dd>
        </div>
        <div v-if="lease">
          <dt>Lease</dt>
          <dd>{{ lease.template }} <span class="tag" :class="{ warn: lease.status === 'Frozen', bad: lease.status === 'BudgetExceeded' }">{{ statusLabel[lease.status] || lease.status }}</span>
            <small class="muted block">From {{ at(lease.start).split(',')[0] }} to {{ at(lease.expiration || lease.end).split(',')[0] }}</small></dd>
        </div>
        <div v-if="lease">
          <dt>Spent (ISB)</dt>
          <dd><BudgetBar :cost="lease.cost" :max="lease.maxSpend" /><small class="muted">read by ISB {{ ago(lease.lastChecked) }}</small></dd>
        </div>
        <div>
          <dt>Your roles</dt>
          <dd class="roles">
            <div v-for="r in d.account.roles" :key="r" class="role">
              <span>{{ roleName(r) }}</span>
              <button type="button" :disabled="credBusy === r" @click="getCreds(r)">{{ credBusy === r ? 'Getting…' : 'Credentials' }}</button>
              <button type="button" @click="openConsole(r)">Console <span aria-hidden="true">↗</span></button>
            </div>
          </dd>
        </div>
      </dl>
      <div v-if="creds" class="creds">
        <p><strong>{{ roleName(creds.role) }}</strong> credentials, valid until {{ at(creds.expiration) }}.
          <button type="button" @click="copy">{{ copied ? 'Copied' : 'Copy' }}</button>
          <button type="button" @click="creds = null">Hide</button></p>
        <pre>{{ creds.exports }}</pre>
      </div>
    </section>

    <div class="heading-row">
      <h2>Spend</h2>
      <div>
        <button type="button" :disabled="scanning || scan?.running" @click="scanNow">{{ scanning || scan?.running ? 'Scanning…' : 'Scan now' }}</button>
        <span v-if="scanMsg" class="muted small" role="status"> {{ scanMsg }}</span>
      </div>
    </div>
    <section aria-label="Spend">
      <p v-if="!scan" class="muted">Not scanned yet.</p>
      <template v-else>
        <p class="muted small">Cost Explorer, read {{ ago(scan.costAt) }} (every {{ d.costEvery }}; each read costs USD 0.01 to the account). AWS updates it a few times a day.</p>
        <p v-if="scan.costErr" class="err">Cost Explorer: {{ scan.costErr }}</p>
        <template v-if="scan.cost">
          <div class="cards">
            <div class="card"><div class="num">{{ money(scan.cost.mtd) }}</div><div class="label">This month</div></div>
            <div class="card"><div class="num">{{ money(scan.cost.last30) }}</div><div class="label">Last 30 days</div></div>
            <div class="card"><div class="num">{{ money(yesterday) }}</div><div class="label">Yesterday</div></div>
          </div>
          <figure class="chart" :aria-label="`Daily spend from ${daily[0]?.date} to ${daily[daily.length - 1]?.date}`">
            <svg :viewBox="`0 0 ${daily.length * 12} 100`" preserveAspectRatio="none" role="img">
              <rect v-for="(x, i) in daily" :key="x.date" :x="i * 12 + 1" :width="10" :y="100 - (x.amount / maxDay) * 100" :height="(x.amount / maxDay) * 100">
                <title>{{ x.date }}: {{ money(x.amount) }}</title>
              </rect>
            </svg>
            <figcaption class="muted small"><span>{{ daily[0]?.date }}</span><span>max {{ money(maxDay) }} a day</span><span>{{ daily[daily.length - 1]?.date }}</span></figcaption>
          </figure>
          <div class="two">
            <table aria-label="Spend by service">
              <thead><tr><th>Service</th><th class="r">This month</th><th class="r">30 days</th><th class="r">Yesterday</th></tr></thead>
              <tbody>
                <tr v-for="c in scan.cost.byService ?? []" :key="c.key"><td>{{ c.key }}</td><td class="r">{{ money(c.mtd) }}</td><td class="r">{{ money(c.last30) }}</td><td class="r">{{ money(c.last1 ?? 0) }}</td></tr>
                <tr v-if="!scan.cost.byService?.length"><td colspan="4" class="muted">No spend.</td></tr>
              </tbody>
            </table>
            <table aria-label="Spend by region">
              <thead><tr><th>Region</th><th class="r">This month</th><th class="r">30 days</th></tr></thead>
              <tbody>
                <tr v-for="c in scan.cost.byRegion ?? []" :key="c.key"><td>{{ c.key }}</td><td class="r">{{ money(c.mtd) }}</td><td class="r">{{ money(c.last30) }}</td></tr>
              </tbody>
            </table>
          </div>
        </template>
        <details v-if="d.costHistory?.length" class="history">
          <summary>ISB total over time ({{ d.costHistory.length }} changes)</summary>
          <ul><li v-for="p in [...d.costHistory].reverse()" :key="p.at"><time :datetime="p.at">{{ at(p.at) }}</time>: {{ money(p.cost) }}</li></ul>
        </details>
      </template>
    </section>

    <h2>Active resources <span class="muted">({{ active.length }})</span></h2>
    <section aria-label="Active resources">
      <template v-if="scan">
        <p class="muted small">Scanned {{ ago(scan.at) }} (every {{ d.scanEvery }}) in {{ scan.regions.join(', ') }}, with role {{ roleName(scan.role) }}. Active: it bills now (running, in service, storage).</p>
        <p v-if="!active.length" class="muted">No active billable resource.</p>
        <table v-else aria-label="Active resources">
          <thead><tr><th>Service</th><th>Type</th><th>Resource</th><th>Region</th><th>State</th><th>Detail</th><th>Created</th></tr></thead>
          <tbody>
            <tr v-for="r in active" :key="r.service + r.id + r.region">
              <td>{{ r.service }}</td><td>{{ r.type }}</td><td class="id">{{ label(r) }}</td><td>{{ r.region }}</td>
              <td>{{ r.state || '—' }}</td><td class="detail">{{ r.detail || '—' }}</td><td>{{ r.created ? at(r.created).split(',')[0] : '—' }}</td>
            </tr>
          </tbody>
        </table>
        <details v-if="idle.length" class="history">
          <summary>Stopped or idle ({{ idle.length }})</summary>
          <table>
            <tbody>
              <tr v-for="r in idle" :key="r.service + r.id + r.region">
                <td>{{ r.service }}</td><td>{{ r.type }}</td><td class="id">{{ label(r) }}</td><td>{{ r.region }}</td><td>{{ r.state || '—' }}</td><td class="detail">{{ r.detail || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </details>
        <details v-if="other.length" class="history" :open="showOther" @toggle="showOther = ($event.target as HTMLDetailsElement).open">
          <summary>Other tagged resources ({{ other.length }})</summary>
          <table>
            <tbody>
              <tr v-for="r in other" :key="r.detail || r.id"><td>{{ r.service }}</td><td>{{ r.type }}</td><td class="id">{{ label(r) }}</td><td>{{ r.region }}</td></tr>
            </tbody>
          </table>
        </details>
        <details v-if="scan.errors && Object.keys(scan.errors).length" class="history">
          <summary class="err">Not readable ({{ Object.keys(scan.errors).length }})</summary>
          <ul><li v-for="(e, k) in scan.errors" :key="k"><strong>{{ k }}</strong>: {{ e }}</li></ul>
        </details>
      </template>
      <p v-else class="muted">Not scanned yet.</p>
    </section>

    <h2>Recent activity</h2>
    <section aria-label="Recent activity">
      <p class="muted small">CloudTrail write events of the last 7 days (newest first).</p>
      <p v-if="!scan?.activity?.length" class="muted">No write event.</p>
      <table v-else>
        <thead><tr><th>When</th><th>Event</th><th>Service</th><th>Region</th><th>Resource</th><th>By</th></tr></thead>
        <tbody>
          <tr v-for="(e, i) in scan.activity" :key="i">
            <td><time :datetime="e.time" :title="at(e.time)">{{ ago(e.time) }}</time></td>
            <td>{{ e.name }} <span v-if="e.error" class="tag bad">{{ e.error }}</span></td>
            <td>{{ e.source }}</td><td>{{ e.region }}</td><td class="id">{{ e.resource || '—' }}</td><td class="id">{{ e.user }}</td>
          </tr>
        </tbody>
      </table>
    </section>

    <details v-if="d.audit?.length" class="history">
      <summary>Your actions on this account ({{ d.audit.length }})</summary>
      <ul><li v-for="a in d.audit" :key="a.at + a.action"><time :datetime="a.at">{{ at(a.at) }}</time>: {{ a.who }} · {{ a.action }} · {{ a.detail }}</li></ul>
    </details>
  </template>
</template>

<style scoped>
.facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(15rem, 100%), 1fr)); gap: 1rem 2rem; margin: 0; }
.facts dt { color: var(--muted); font-size: 14px; }
.facts dd { margin: .2rem 0 0; }
.block { display: block; }
.roles .role { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 6px; }
.roles .role span { min-width: 9rem; font-weight: 600; }
.creds { margin-top: 1rem; padding-top: 1rem; border-top: 1px solid var(--line); }
.creds pre { overflow-x: auto; padding: 12px; background: var(--soft); font-size: 13px; white-space: pre; }
.heading-row { display: flex; justify-content: space-between; align-items: baseline; gap: 1rem; flex-wrap: wrap; }
.small { font-size: 14px; }
.chart { margin: 0 0 1.5rem; }
.chart svg { display: block; width: 100%; height: 120px; border-bottom: 1px solid var(--line); }
.chart rect { fill: var(--brand-primary); }
.chart rect:hover { fill: var(--brand-highlight); }
.chart figcaption { display: flex; justify-content: space-between; }
.two { display: grid; align-items: start; grid-template-columns: repeat(auto-fit, minmax(min(22rem, 100%), 1fr)); gap: 1.5rem; }
.r { text-align: right; }
.id, .detail { overflow-wrap: anywhere; }
.history { margin-top: 1rem; }
.history ul { margin: .5rem 0 0; padding-left: 1.2rem; }
td { vertical-align: top; }
</style>
