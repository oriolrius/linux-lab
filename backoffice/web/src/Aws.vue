<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- AWS Innovation Sandbox: the instructor's session, lease requests to review, and the leases of the accounts
     where the instructor has a role, with spend and active services. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { AwsOverview, LeaseView } from './types'
import { accountHref, live, money, post, roleName, statusLabel, used } from './aws'
import { ago, at, studentHref } from './fmt'
import BudgetBar from './BudgetBar.vue'
import PendingLeases from './PendingLeases.vue'

const data = ref<AwsOverview | null>(null)
const error = ref('')
const refreshing = ref(false)
const showEnded = ref(false)
let timer: number | undefined
let controller = new AbortController()

async function load() {
  clearTimeout(timer)
  try {
    const r = await fetch('/api/aws', { cache: 'no-store', signal: controller.signal })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    data.value = await r.json()
    error.value = ''
  } catch (e) {
    if (!controller.signal.aborted) error.value = 'The AWS data could not load.'
  } finally {
    if (!controller.signal.aborted) timer = window.setTimeout(load, 20000)
  }
}

async function refreshNow() {
  refreshing.value = true
  try {
    await post('/api/aws/refresh')
    await load()
  } catch (e) {
    error.value = `Refresh failed: ${(e as Error).message}`
  } finally {
    refreshing.value = false
  }
}

onMounted(load)
onBeforeUnmount(() => { controller.abort(); clearTimeout(timer) })

const sorted = (l: LeaseView[]) => [...l].sort((a, b) => (used(b) || 0) - (used(a) || 0))
const current = computed(() => sorted((data.value?.leases ?? []).filter(live)))
const ended = computed(() => (data.value?.leases ?? []).filter(l => !live(l)))
const totals = computed(() => {
  const l = current.value
  return {
    cost: l.reduce((s, x) => s + x.cost, 0),
    mtd: l.reduce((s, x) => s + (x.scan?.mtd ?? 0), 0),
    active: l.reduce((s, x) => s + (x.scan?.active ?? 0), 0),
    high: l.filter(x => used(x) >= 0.7).length,
  }
})
</script>

<template>
  <div class="page-heading">
    <h1>AWS sandbox</h1>
    <p class="muted">Innovation Sandbox leases, spend and active services of the accounts where you have a role.</p>
  </div>
  <p v-if="error" class="err" role="alert">{{ error }} <button type="button" @click="load">Retry</button></p>
  <p v-if="!data && !error" class="muted" role="status">Loading AWS data…</p>
  <section v-else-if="data && !data.enabled" aria-label="AWS off">
    <p>The AWS part is off: the backoffice has no Innovation Sandbox login (<code>ISB_USERNAME</code>).</p>
  </section>
  <template v-else-if="data">
    <section class="session" aria-label="Innovation Sandbox session">
      <div>
        <strong><span class="dot" :class="{ on: data.session?.connected }" aria-hidden="true"></span>
          {{ data.session?.connected ? 'Connected' : 'Not connected' }}</strong>
        <span v-if="data.session?.user?.displayName" class="muted"> as {{ data.session.user.displayName }} ({{ data.session.user.roles?.join(', ') }})</span>
        <p class="muted small">
          Last sign-in {{ data.session?.loginAt && !data.session.loginAt.startsWith('0001') ? ago(data.session.loginAt) : '—' }} ·
          leases read {{ ago(data.leasesAt) }} · {{ data.accounts }} accounts with a role, read {{ ago(data.accountsAt) }} ·
          ISB regions {{ data.regions?.join(', ') }}
        </p>
        <p v-if="data.session?.error" class="err small">Sign-in: {{ data.session.error }}<template v-if="data.session.nextTry"> (next try {{ at(data.session.nextTry) }})</template></p>
        <p v-if="data.leasesError" class="err small">Leases: {{ data.leasesError }}</p>
        <p v-if="data.accountsError" class="err small">Accounts: {{ data.accountsError }}</p>
      </div>
      <div class="session-actions">
        <button type="button" :disabled="refreshing" @click="refreshNow">{{ refreshing ? 'Reading…' : 'Read again now' }}</button>
        <a :href="data.portal" target="_blank" rel="noopener noreferrer">ISB portal <span aria-hidden="true">↗</span></a>
      </div>
    </section>

    <div class="cards" role="list" aria-label="Totals">
      <div class="card" role="listitem"><div class="num">{{ current.length }}</div><div class="label">Active leases with access</div></div>
      <div class="card" role="listitem"><div class="num">{{ money(totals.cost) }}</div><div class="label">Spent (ISB totals)</div></div>
      <div class="card" role="listitem"><div class="num">{{ money(totals.mtd) }}</div><div class="label">This month (Cost Explorer)</div></div>
      <div class="card" role="listitem"><div class="num">{{ totals.active }}</div><div class="label">Active billable resources</div></div>
      <div class="card" role="listitem"><div class="num" :class="{ 'err': totals.high }">{{ totals.high }}</div><div class="label">Leases at 70% of budget or more</div></div>
    </div>

    <h2>Lease requests to review <span class="muted">({{ data.pending?.length ?? 0 }})</span></h2>
    <section aria-label="Lease requests to review">
      <p class="muted small">A student requests a lease in the ISB portal (the ISB cannot make a lease for another user). Approve or deny it here.</p>
      <PendingLeases :leases="data.pending ?? []" show-student @changed="load" />
    </section>

    <h2>Active leases</h2>
    <section aria-label="Active leases">
      <p v-if="!current.length" class="muted">No active lease on an account where you have a role.</p>
      <div v-else class="table-wrap">
        <table aria-label="Active leases by share of budget spent">
          <thead><tr><th>Student</th><th>Lease</th><th>Spent / budget</th><th>This month</th><th>Yesterday</th><th>Active services</th><th>Expires</th><th>Account</th></tr></thead>
          <tbody>
            <tr v-for="l in current" :key="l.leaseId">
              <td class="identity">
                <a v-if="l.workshop" :href="studentHref(l.email)">{{ l.name || l.email }}</a>
                <span v-else>{{ l.name || l.email }}</span>
                <small v-if="l.name" class="muted">{{ l.email }}</small>
              </td>
              <td>{{ l.template }}<br /><small class="tag" :class="{ warn: l.status === 'Frozen' }">{{ statusLabel[l.status] || l.status }}</small></td>
              <td><BudgetBar :cost="l.cost" :max="l.maxSpend" /><small class="muted" :title="at(l.lastChecked)">ISB {{ ago(l.lastChecked) }}</small></td>
              <td>{{ money(l.scan?.mtd) }}</td>
              <td>{{ money(l.scan?.last1) }}</td>
              <td>
                <template v-if="l.scan">
                  <span v-for="s in l.scan.services ?? []" :key="s" class="tag ok">{{ s }}</span>
                  <span v-if="!l.scan.services?.length" class="muted">None</span>
                  <small class="muted block">{{ l.scan.active }} active · scanned {{ ago(l.scan.at) }}</small>
                </template>
                <span v-else class="muted">Not scanned yet</span>
              </td>
              <td><time v-if="l.expiration" :datetime="l.expiration" :title="at(l.expiration)">{{ at(l.expiration).split(',')[0] }}</time></td>
              <td><a :href="accountHref(l.accountId!)">{{ l.accountId }}</a><small class="muted block">{{ roleName(l.roles?.[0]) }}</small></td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="data.withoutAccess" class="muted small">{{ data.withoutAccess }} other active leases are on accounts where you have no role; they are not shown.</p>
    </section>

    <template v-if="ended.length">
      <button type="button" class="link" :aria-expanded="showEnded" @click="showEnded = !showEnded">
        {{ showEnded ? 'Hide' : 'Show' }} ended leases on accounts with a role ({{ ended.length }})
      </button>
      <section v-if="showEnded" aria-label="Ended leases">
        <table>
          <thead><tr><th>Student</th><th>Lease</th><th>Status</th><th>Spent / budget</th><th>Ended</th><th>Account</th></tr></thead>
          <tbody>
            <tr v-for="l in ended" :key="l.leaseId">
              <td>{{ l.name || l.email }}</td>
              <td>{{ l.template }}</td>
              <td>{{ statusLabel[l.status] || l.status }}</td>
              <td><BudgetBar :cost="l.cost" :max="l.maxSpend" /></td>
              <td>{{ at(l.end || l.lastChecked).split(',')[0] }}</td>
              <td><a :href="accountHref(l.accountId!)">{{ l.accountId }}</a></td>
            </tr>
          </tbody>
        </table>
      </section>
    </template>
  </template>
</template>

<style scoped>
.session { display: flex; justify-content: space-between; gap: 1rem; flex-wrap: wrap; align-items: flex-start; }
.session p { margin: .3rem 0 0; }
.session-actions { display: flex; gap: 1rem; align-items: center; }
.small { font-size: 14px; }
.table-wrap { overflow-x: auto; }
.identity a, .identity span, .identity small { display: block; overflow-wrap: anywhere; }
.block { display: block; }
button.link { margin-bottom: 1rem; }
td { vertical-align: top; }
</style>
