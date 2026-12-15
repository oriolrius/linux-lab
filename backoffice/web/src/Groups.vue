<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { Group, RosterStudent } from './types'
import { studentHref } from './fmt'

const groups = ref<Group[] | null>(null)
const students = ref<RosterStudent[]>([])
const selected = ref<number | null>(null)
const error = ref('')
const saved = ref('')
const query = ref('')
const membersOnly = ref(false)
const newGroup = ref('')
const paste = ref('')
const busy = ref(false)

const group = computed(() => groups.value?.find(g => g.id === selected.value) ?? null)
const members = computed(() => new Set(group.value?.members ?? []))
const shown = computed(() => {
  const q = query.value.trim().toLowerCase()
  return students.value.filter(s => (!membersOnly.value || members.value.has(s.email)) && [s.name, s.email].some(v => v.toLowerCase().includes(q)))
})
const groupsOf = (email: string) => (groups.value ?? []).filter(g => g.members.includes(email)).map(g => g.name)

let timer: number | undefined
let gone = false
async function load() {
  clearTimeout(timer)
  try {
    const r = await fetch('/api/groups', { cache: 'no-store' })
    if (!r.ok) throw new Error()
    const d = await r.json()
    groups.value = d.groups
    students.value = d.students
    if (!group.value) selected.value = d.groups[0]?.id ?? null
  } catch {
    error.value = 'The groups could not load.'
  }
  if (!gone) timer = window.setTimeout(load, 15000)
}
async function call(method: string, path: string, body?: unknown) {
  busy.value = true
  error.value = saved.value = ''
  try {
    const r = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    if (!r.ok) throw new Error((await r.text()).trim() || `HTTP ${r.status}`)
    const out = r.status === 204 ? null : await r.json()
    await load()
    return { out }
  } catch (e) {
    error.value = `Not saved: ${(e as Error).message}`
    return null
  } finally {
    busy.value = false
  }
}
async function create() {
  const name = newGroup.value.trim()
  if (!name) return
  const r = await call('POST', '/api/groups', { name })
  if (r) { selected.value = r.out.id; newGroup.value = '' }
}
function rename() {
  const name = prompt('Name of the group', group.value!.name)?.trim()
  if (name && name !== group.value!.name) void call('PUT', `/api/groups/${selected.value}`, { name })
}
function remove() {
  if (confirm(`Delete the group "${group.value!.name}"? The students stay in the list. An open poll of the group closes.`)) void call('DELETE', `/api/groups/${selected.value}`)
}
function toggle(s: RosterStudent, on: boolean) {
  const base = `/api/groups/${selected.value}/members`
  void (on ? call('POST', base, { students: [{ email: s.email, name: s.name }] }) : call('DELETE', `${base}/${encodeURIComponent(s.email)}`))
}
function forget(s: RosterStudent) {
  if (confirm(`Delete ${s.name || s.email} from the list and from every group?`)) void call('DELETE', `/api/roster/${encodeURIComponent(s.email)}`)
}

/** One student a line: "email", "Name <email>", or the email and the name in any order, separated by , ; or a tab. */
function parse(text: string) {
  return text.split('\n').map(l => l.trim()).filter(Boolean).map((line) => {
    const email = line.match(/[^\s<>,;"]+@[^\s<>,;"]+/)?.[0] ?? ''
    const name = line.replace(email, '').replace(/[<>"]/g, '').split(/[,;\t]/).map(x => x.trim()).filter(Boolean).join(' ')
    return { email: email || line, name }
  })
}
const pasted = computed(() => parse(paste.value))
async function add() {
  const n = pasted.value.length, to = group.value!.name
  if (await call('POST', `/api/groups/${selected.value}/members`, { students: pasted.value })) {
    paste.value = ''
    saved.value = `${n} ${n === 1 ? 'student' : 'students'} added to ${to}.`
  }
}
onMounted(load)
onUnmounted(() => { gone = true; clearTimeout(timer) })
</script>

<template>
  <div class="page-heading">
    <h1>Groups</h1>
    <p class="muted">The students who get the polls of a deck. A student can be in several groups.</p>
  </div>
  <p v-if="error" class="err" role="alert">{{ error }} <button type="button" @click="error = ''; load()">Reload</button></p>
  <p v-if="saved" role="status">{{ saved }}</p>
  <p v-if="!groups && !error" class="muted" role="status">Loading groups…</p>
  <div v-if="groups" class="layout">
    <section aria-label="Groups">
      <ul class="groups">
        <li v-for="g in groups" :key="g.id">
          <button type="button" :class="{ live: g.id === selected }" :aria-pressed="g.id === selected" @click="selected = g.id">
            <span>{{ g.name }}</span> <span>{{ g.members.length }}</span>
          </button>
        </li>
      </ul>
      <p v-if="!groups.length" class="muted">No groups yet.</p>
      <form class="new" @submit.prevent="create">
        <label>New group <input v-model="newGroup" maxlength="80" placeholder="DevOps 2026" /></label>
        <button :disabled="busy || !newGroup.trim()">Create</button>
      </form>
    </section>

    <section v-if="group" :aria-label="`Students of ${group.name}`">
      <header>
        <h2>{{ group.name }}</h2>
        <span class="muted">{{ group.members.length }} {{ group.members.length === 1 ? 'student' : 'students' }}</span>
        <span class="grow"></span>
        <button type="button" :disabled="busy" @click="rename">Rename</button>
        <button type="button" :disabled="busy" @click="remove">Delete group</button>
      </header>
      <details>
        <summary>Add students by email</summary>
        <form @submit.prevent="add">
          <label for="paste">One student a line: the email, and the name if you want.</label>
          <textarea id="paste" v-model="paste" rows="6" spellcheck="false" placeholder="ana@campus.example, Ana Ruiz"></textarea>
          <p class="muted">This makes no account: each student signs in to the lab as always.</p>
          <button :disabled="busy || !pasted.length">Add {{ pasted.length || '' }} to {{ group.name }}</button>
        </form>
      </details>
      <div class="tools">
        <label>Search students <input v-model="query" type="search" placeholder="Name or email" /></label>
        <label class="check"><input v-model="membersOnly" type="checkbox" /> Only this group</label>
      </div>
      <table v-if="shown.length" :aria-label="`Students, and which are in ${group.name}`">
        <thead><tr><th>In group</th><th>Student</th><th>Status</th><th>Groups</th><th><span class="sr-only">Delete</span></th></tr></thead>
        <tbody>
          <tr v-for="s in shown" :key="s.email">
            <td><input type="checkbox" :checked="members.has(s.email)" :disabled="busy" :aria-label="`${s.name || s.email} in ${group.name}`" @change="toggle(s, ($event.target as HTMLInputElement).checked)" /></td>
            <td><a :href="studentHref(s.email)">{{ s.name || s.email }}</a><span v-if="s.name" class="muted email">{{ s.email }}</span></td>
            <td><span class="dot" :class="{ on: s.online }" aria-hidden="true"></span>{{ s.online ? 'Online' : s.added ? 'Never connected' : 'Offline' }}</td>
            <td><span v-for="n in groupsOf(s.email)" :key="n" class="tag">{{ n }}</span></td>
            <td><button v-if="s.added" type="button" :disabled="busy" @click="forget(s)">Delete</button></td>
          </tr>
        </tbody>
      </table>
      <p v-else class="muted">{{ students.length ? 'No students match.' : 'No students yet. Add them by email.' }}</p>
    </section>
  </div>
</template>

<style scoped>
.layout { display: grid; grid-template-columns: minmax(220px, 300px) minmax(0, 1fr); gap: 24px; align-items: start; }
.groups { display: grid; gap: 8px; margin: 0 0 18px; padding: 0; list-style: none; }
.groups button { display: flex; justify-content: space-between; gap: 12px; width: 100%; text-align: left; overflow-wrap: anywhere; }
.new, .new label, details form, .tools label:not(.check) { display: grid; gap: 8px; font-weight: 600; }
.tools input { font-weight: 400; }
.new input, textarea { width: 100%; min-height: 40px; padding: 7px 12px; border: 1px solid #8797a8; border-radius: 3px; font: inherit; font-weight: 400; }
details { margin-bottom: 18px; }
details form { margin-top: 10px; justify-items: start; }
details p { margin: 0; font-weight: 400; }
.tools { display: flex; align-items: flex-end; flex-wrap: wrap; gap: 12px 24px; margin-bottom: 16px; }
.check { display: flex; align-items: center; gap: 8px; min-height: 40px; cursor: pointer; }
input[type=checkbox] { width: 18px; height: 18px; margin: 0; accent-color: var(--brand-primary); }
.email { display: block; font-size: .85em; overflow-wrap: anywhere; }
@media (max-width: 820px) { .layout { grid-template-columns: minmax(0, 1fr); } }
</style>
