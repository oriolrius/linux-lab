<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- The tailnet: its settings, every machine that joined headscale with what headscale knows of it, and what the
     backoffice keeps for each student (backoffice tailnet.go). -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { ago, at, secs, studentHref } from './fmt'
import { fqdn, useTailnet, type TailnetNode } from './tailnet'

const { data, error, load } = useTailnet()
const request = new AbortController()
let timer: number | undefined
onMounted(() => {
  load(request.signal)
  timer = window.setInterval(() => load(request.signal), 15000)
})
onUnmounted(() => {
  clearInterval(timer)
  request.abort()
})

const query = ref('')
const onlineOnly = ref(false)
const open = reactive(new Set<string>())
const toggle = (id: string) => { open.has(id) ? open.delete(id) : open.add(id) }

const byState = (a: TailnetNode, b: TailnetNode) =>
  Number(b.online) - Number(a.online) || (b.lastSeen ?? '').localeCompare(a.lastSeen ?? '')
const all = computed(() => [...(data.value?.nodes ?? [])].sort(byState))
const isStudent = (n: TailnetNode) => !!data.value?.tag && (n.tags ?? []).includes(data.value.tag)
const studentNodes = computed(() => all.value.filter(isStudent))
const others = computed(() => all.value.filter(n => !isStudent(n)))
const shown = computed(() => {
  const q = query.value.trim().toLowerCase()
  return studentNodes.value.filter(n => (!onlineOnly.value || n.online)
    && (!q || [n.email, n.name, n.host, n.ipv4, n.ipv6].some(v => v?.toLowerCase().includes(q))))
})
const students = computed(() => new Map((data.value?.students ?? []).map(s => [s.email, s])))
const withNode = computed(() => new Set(studentNodes.value.filter(n => n.email).map(n => n.email)))
const noNode = computed(() => (data.value?.students ?? []).filter(s => !withNode.value.has(s.email)))
const kept = computed(() => (data.value?.students ?? []).filter(s => s.savedAt).length)
const keys = computed(() => (data.value?.students ?? []).reduce((n, s) => n + s.keys, 0))
const online = computed(() => all.value.filter(n => n.online).length)
const exit = (n: TailnetNode) => (n.approved ?? []).some(r => r === '0.0.0.0/0' || r === '::/0')
</script>

<template>
  <div class="page-heading">
    <h1>Tailnet</h1>
    <p class="muted">The private network of the consoles (headscale): one machine per student, with the same name and address in every browser.</p>
  </div>
  <p v-if="error" class="err" role="alert">{{ error }}</p>
  <p v-if="!data && !error" class="muted" role="status">Loading the tailnet…</p>
  <p v-if="data && !data.enabled" class="muted">The tailnet is off in this backoffice (no HEADSCALE_URL).</p>
  <template v-if="data?.enabled">
    <div class="cards" role="list" aria-label="Tailnet totals">
      <div class="card" role="listitem"><div class="num">{{ online }} / {{ all.length }}</div><div class="label">Machines online / all</div></div>
      <div class="card" role="listitem"><div class="num">{{ withNode.size }}</div><div class="label">Students with a machine</div></div>
      <div class="card" role="listitem"><div class="num">{{ kept }}</div><div class="label">Machine identities kept</div></div>
      <div class="card" role="listitem"><div class="num">{{ others.length }}</div><div class="label">Other machines</div></div>
      <div class="card" role="listitem"><div class="num">{{ keys }}</div><div class="label">Join keys made</div></div>
    </div>

    <h2>Network</h2>
    <section aria-label="Network settings">
      <dl class="meta">
        <div><dt>Login server</dt><dd><code>{{ data.url || '—' }}</code></dd></div>
        <div><dt>MagicDNS domain</dt><dd><code>{{ data.domain || '—' }}</code></dd></div>
        <div><dt>Tag of the student machines</dt><dd><span class="tag">{{ data.tag }}</span></dd></div>
        <div><dt>Join key</dt><dd>One use, good for {{ secs(data.keyTTL ?? 0) }}</dd></div>
        <div><dt>Key limit</dt><dd>{{ data.keysPerHour }} per student each hour</dd></div>
        <div><dt>Access</dt><dd>The instructors reach every machine. A student machine reaches no other student.</dd></div>
      </dl>
    </section>

    <h2>Student machines <span class="count">{{ studentNodes.filter(n => n.online).length }} / {{ studentNodes.length }} online</span></h2>
    <section aria-label="Student machines">
      <div class="tools">
        <input v-model="query" type="search" placeholder="Student, machine or address" aria-label="Find a machine" />
        <label><input v-model="onlineOnly" type="checkbox" /> Online only</label>
      </div>
      <p v-if="!studentNodes.length" class="muted">No student machine joined the tailnet yet.</p>
      <p v-else-if="!shown.length" class="muted">No machine for this filter.</p>
      <div v-else class="table-wrap">
        <table>
          <thead><tr><th><span class="sr-only">Details</span></th><th>Student</th><th>Machine</th><th>Address</th><th>State</th><th>Last seen</th><th>Joined</th></tr></thead>
          <tbody>
            <template v-for="n in shown" :key="n.id">
              <tr>
                <td class="narrow">
                  <button type="button" class="more" :aria-expanded="open.has(n.id)" :aria-label="`Details of ${n.name}`" @click="toggle(n.id)">
                    <span class="chev" :class="{ open: open.has(n.id) }" aria-hidden="true">›</span>
                  </button>
                </td>
                <td>
                  <a v-if="n.email" :href="studentHref(n.email)">{{ n.email }}</a>
                  <span v-else class="tag warn" title="A machine made with a student's key that does not have that student's name now. The backoffice shows no student for it.">No student</span>
                </td>
                <td>{{ n.name }}</td>
                <td><code>{{ n.ipv4 || '—' }}</code></td>
                <td><span class="dot" :class="{ on: n.online }" aria-hidden="true"></span>{{ n.online ? 'Online' : 'Offline' }}</td>
                <td :title="at(n.lastSeen)">{{ n.online ? 'Now' : ago(n.lastSeen) }}</td>
                <td>{{ at(n.createdAt) }}</td>
              </tr>
              <tr v-if="open.has(n.id)" class="detail">
                <td></td>
                <td colspan="6">
                  <dl class="meta">
                    <div><dt>MagicDNS name</dt><dd><code>{{ fqdn(n, data.domain) }}</code></dd></div>
                    <div><dt>Host name</dt><dd><code>{{ n.host }}</code></dd></div>
                    <div><dt>IPv4</dt><dd><code>{{ n.ipv4 || '—' }}</code></dd></div>
                    <div><dt>IPv6</dt><dd><code>{{ n.ipv6 || '—' }}</code></dd></div>
                    <div><dt>Node id</dt><dd>{{ n.id }}</dd></div>
                    <div><dt>headscale user</dt><dd>{{ n.user || '—' }}</dd></div>
                    <div><dt>Tags</dt><dd><span v-for="t in n.tags" :key="t" class="tag">{{ t }}</span><span v-if="!n.tags?.length">—</span></dd></div>
                    <div><dt>Joined with</dt><dd>{{ n.register || '—' }}</dd></div>
                    <div><dt>Node key expiry</dt><dd>{{ n.expiry ? at(n.expiry) : 'Never' }}</dd></div>
                    <div><dt>Join key</dt><dd>{{ n.keyId ? `#${n.keyId}, made ${at(n.keyAt)}` : '—' }}</dd></div>
                    <template v-if="n.email && students.get(n.email)">
                      <div><dt>Identity kept by the backoffice</dt><dd>{{ students.get(n.email)!.savedAt ? at(students.get(n.email)!.savedAt) : 'No' }}</dd></div>
                      <div><dt>Join keys of the student</dt><dd>{{ students.get(n.email)!.keys }}<template v-if="students.get(n.email)!.lastKey">, last {{ at(students.get(n.email)!.lastKey) }}</template></dd></div>
                    </template>
                  </dl>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
    </section>

    <template v-if="others.length">
      <h2>Other machines</h2>
      <section aria-label="Other machines">
        <div class="table-wrap">
          <table>
            <thead><tr><th>Machine</th><th>User</th><th>Address</th><th>Role</th><th>State</th><th>Last seen</th><th>Joined</th></tr></thead>
            <tbody><tr v-for="n in others" :key="n.id">
              <td :title="fqdn(n, data.domain)">{{ n.name }}</td>
              <td>{{ n.user || '—' }}<span v-for="t in n.tags" :key="t" class="tag">{{ t }}</span></td>
              <td><code>{{ n.ipv4 || '—' }}</code></td>
              <td>
                <span v-if="exit(n)" class="tag ok">Exit node</span>
                <span v-for="r in (n.approved ?? []).filter(r => r !== '0.0.0.0/0' && r !== '::/0')" :key="r" class="tag">{{ r }}</span>
                <span v-if="!n.approved?.length" class="muted">—</span>
              </td>
              <td><span class="dot" :class="{ on: n.online }" aria-hidden="true"></span>{{ n.online ? 'Online' : 'Offline' }}</td>
              <td :title="at(n.lastSeen)">{{ n.online ? 'Now' : ago(n.lastSeen) }}</td>
              <td>{{ at(n.createdAt) }}</td>
            </tr></tbody>
          </table>
        </div>
      </section>
    </template>

    <template v-if="noNode.length">
      <h2>Students without a machine</h2>
      <section aria-label="Students without a machine">
        <p class="muted">These students got a join key, but no machine with their name is in the tailnet now.</p>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Student</th><th>Machine name</th><th>Join keys</th><th>Last key</th><th>Identity kept</th></tr></thead>
            <tbody><tr v-for="s in noNode" :key="s.email">
              <td><a :href="studentHref(s.email)">{{ s.email }}</a></td>
              <td>{{ s.host }}</td>
              <td>{{ s.keys }}</td>
              <td>{{ at(s.lastKey) }}</td>
              <td>{{ s.savedAt ? at(s.savedAt) : 'No' }}</td>
            </tr></tbody>
          </table>
        </div>
      </section>
    </template>
  </template>
</template>

<style scoped>
h2 { margin-bottom: 12px; }
.meta { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr)); gap: 12px 24px; margin: 0; }
.meta dt { font-size: .85em; font-weight: 600; color: var(--muted); }
.meta dd { margin: 0; overflow-wrap: anywhere; }
.tools { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 20px; margin-bottom: 14px; }
.tools input[type=search] { width: 300px; }
.narrow { width: 1%; padding-right: 0; }
.more { min-height: 32px; padding: 2px 10px; }
.chev { display: inline-block; transition: transform .15s; }
.chev.open { transform: rotate(90deg); }
.detail, .detail:hover { background: var(--soft); }
.count { margin-left: 8px; font-size: .6em; font-weight: 500; color: var(--muted); }
@media (prefers-reduced-motion: reduce) { .chev { transition: none; } }
</style>
