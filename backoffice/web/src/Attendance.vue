<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- The attendance sessions (attendance.go): make, change and delete one. While a session is
     on, the welcome form of its group's students has the session as its workshop and takes a
     photo; #/attendance/<id> lists the students and their states. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { Attendance } from './types'

interface GroupRef { id: number; name: string; members: number }

const sessions = ref<Attendance[] | null>(null)
const groups = ref<GroupRef[]>([])
const now = ref(Date.now())
const error = ref('')
const formError = ref('')
const busy = ref(false)
const dialog = ref<HTMLDialogElement>()
const editing = ref<Attendance | null>(null)
const form = ref({ name: '', group: 0, date: '', start: '', present: '', late: '', end: '' })
let timer: number | undefined
let gone = false

const pad = (n: number) => String(n).padStart(2, '0')
const dateOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const timeOf = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const plus = (d: Date, min: number) => new Date(d.getTime() + min * 60_000)
const day = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
const hm = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })

function phase(a: Attendance) {
  const t = now.value
  if (t < Date.parse(a.startsAt)) return { label: 'Scheduled', cls: '' }
  if (t >= Date.parse(a.endsAt)) return { label: 'Ended', cls: '' }
  if (t < Date.parse(a.presentUntil)) return { label: 'On · present', cls: 'ok' }
  if (t < Date.parse(a.lateUntil)) return { label: 'On · late', cls: 'warn' }
  return { label: 'On · absent', cls: 'bad' }
}
const membersOf = (a: Attendance) => a.groupId === 0 ? null : groups.value.find(g => g.id === a.groupId)?.members ?? null
const count = (a: Attendance, s: string) => a.counts?.[s] ?? 0
const unmarked = (a: Attendance) => {
  const m = membersOf(a)
  return m === null ? null : Math.max(0, m - Object.values(a.counts ?? {}).reduce((x, y) => x + y, 0))
}
const anyOn = computed(() => sessions.value?.some(a => now.value >= Date.parse(a.startsAt) && now.value < Date.parse(a.endsAt)))

async function load() {
  clearTimeout(timer)
  try {
    const r = await fetch('/api/attendance', { cache: 'no-store' })
    if (!r.ok) throw new Error()
    const d = await r.json()
    sessions.value = d.sessions
    groups.value = d.groups
    now.value = Date.now()
    error.value = ''
  } catch {
    error.value = sessions.value ? 'The sessions could not refresh. Showing the last update.' : 'The sessions could not load.'
  }
  if (!gone) timer = window.setTimeout(load, anyOn.value ? 5000 : 15000)
}

function open(a: Attendance | null) {
  editing.value = a
  formError.value = ''
  if (a) {
    const s = new Date(a.startsAt)
    form.value = { name: a.name, group: a.groupId, date: dateOf(s), start: timeOf(s), present: timeOf(new Date(a.presentUntil)),
      late: timeOf(new Date(a.lateUntil)), end: timeOf(new Date(a.endsAt)) }
  } else {
    // The next quarter of an hour, 10 minutes present, 30 late, two hours long.
    const s = new Date(Math.ceil(Date.now() / 900_000) * 900_000)
    form.value = { name: `Session ${(sessions.value?.length ?? 0) + 1}`, group: groups.value[0]?.id ?? 0, date: dateOf(s),
      start: timeOf(s), present: timeOf(plus(s, 10)), late: timeOf(plus(s, 30)), end: timeOf(plus(s, 120)) }
  }
  dialog.value?.showModal()
}
// A time before the start is on the next day (a class that ends after midnight).
function at(time: string, start: Date) {
  const d = new Date(`${form.value.date}T${time}`)
  return d < start ? plus(d, 24 * 60) : d
}
async function save() {
  const f = form.value
  const start = new Date(`${f.date}T${f.start}`)
  if (!f.date || !f.start || !f.present || !f.late || !f.end || Number.isNaN(start.getTime())) {
    formError.value = 'Give the date and the four times.'
    return
  }
  const body = { name: f.name.trim(), group: Number(f.group), startsAt: start.toISOString(), presentUntil: at(f.present, start).toISOString(),
    lateUntil: at(f.late, start).toISOString(), endsAt: at(f.end, start).toISOString() }
  busy.value = true
  try {
    const r = await fetch(editing.value ? `/api/attendance/${editing.value.id}` : '/api/attendance', {
      method: editing.value ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (!r.ok) {
      formError.value = (await r.text()).trim() || 'The session was not saved.'
      return
    }
    dialog.value?.close()
    await load()
  } catch {
    formError.value = 'The session was not saved.'
  } finally {
    busy.value = false
  }
}
async function remove(a: Attendance) {
  if (!confirm(`Delete "${a.name}" with all its marks and photos?`)) return
  const r = await fetch(`/api/attendance/${a.id}`, { method: 'DELETE' }).catch(() => null)
  if (!r?.ok) error.value = 'The session was not deleted.'
  await load()
}
onMounted(load)
onUnmounted(() => { gone = true; clearTimeout(timer) })
</script>

<template>
  <div class="page-heading">
    <h1>Attendance</h1>
    <p class="muted">While a session is on, the welcome form of its students shows the session as their workshop and takes a photo.
      The first submit marks the student: present, late, or absent after the late window. After the end, the form is the usual one.</p>
  </div>
  <header>
    <button type="button" class="live" @click="open(null)">New session</button>
    <span v-if="!groups.length" class="muted">No groups yet: a session goes to all students, or <a href="#/groups">make a group</a>.</span>
  </header>
  <p v-if="error" class="err" role="alert">{{ error }}</p>
  <p v-if="!sessions && !error" class="muted" role="status">Loading sessions…</p>
  <p v-else-if="sessions && !sessions.length" class="muted">No attendance sessions yet.</p>
  <section v-if="sessions?.length" aria-label="Attendance sessions">
    <table>
      <thead>
        <tr><th>Session</th><th>Group</th><th>Date and times</th><th>Status</th><th>Marks</th><th><span class="sr-only">Actions</span></th></tr>
      </thead>
      <tbody>
        <tr v-for="a in sessions" :key="a.id">
          <td><a :href="`#/attendance/${a.id}`"><b>{{ a.name }}</b></a></td>
          <td>{{ a.group }}</td>
          <td>
            {{ day.format(Date.parse(a.startsAt)) }}<br />
            <span class="muted">{{ hm.format(Date.parse(a.startsAt)) }} start · present until {{ hm.format(Date.parse(a.presentUntil)) }} ·
              late until {{ hm.format(Date.parse(a.lateUntil)) }} · end {{ hm.format(Date.parse(a.endsAt)) }}</span>
          </td>
          <td><span class="tag" :class="phase(a).cls">{{ phase(a).label }}</span></td>
          <td class="marks">
            <span class="tag ok">{{ count(a, 'present') }} present</span>
            <span class="tag warn">{{ count(a, 'late') }} late</span>
            <span class="tag bad">{{ count(a, 'absent') }} absent</span>
            <span v-if="count(a, 'excused')" class="tag">{{ count(a, 'excused') }} excused</span>
            <span v-if="unmarked(a)" class="tag">{{ unmarked(a) }} without a mark</span>
          </td>
          <td class="actions">
            <a :href="`#/attendance/${a.id}`">List</a>
            <button type="button" @click="open(a)">Edit</button>
            <button type="button" class="danger" @click="remove(a)">Delete</button>
          </td>
        </tr>
      </tbody>
    </table>
  </section>

  <dialog ref="dialog" class="edit" aria-labelledby="att-title">
    <form @submit.prevent="save">
      <h2 id="att-title">{{ editing ? 'Change the session' : 'New attendance session' }}</h2>
      <label>Name <span class="hint">The students see it as their workshop.</span>
        <input v-model="form.name" maxlength="80" required /></label>
      <label>Group
        <select v-model="form.group">
          <option v-for="g in groups" :key="g.id" :value="g.id">{{ g.name }} ({{ g.members }})</option>
          <option :value="0">All students</option>
        </select></label>
      <label>Date <input v-model="form.date" type="date" required /></label>
      <div class="times">
        <label>Start <input v-model="form.start" type="time" required /></label>
        <label>Present until <input v-model="form.present" type="time" required /></label>
        <label>Late until <input v-model="form.late" type="time" required /></label>
        <label>End <input v-model="form.end" type="time" required /></label>
      </div>
      <p class="muted">From the start to "present until": present. Then until "late until": late. Then absent, also with a photo.
        After the end the form is the usual one, without photo.</p>
      <p v-if="formError" class="err" role="alert">{{ formError }}</p>
      <div class="row">
        <button type="submit" class="live" :disabled="busy">{{ busy ? 'Saving…' : 'Save' }}</button>
        <button type="button" @click="dialog?.close()">Cancel</button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
td { vertical-align: top; }
.marks { white-space: normal; }
.actions { white-space: nowrap; text-align: right; }
.actions > * + * { margin-left: 8px; }
.actions button { min-height: 32px; padding: 3px 10px; font-size: 14px; }
button.danger { color: var(--bad); border-color: var(--bad); }
button:disabled { opacity: .5; cursor: default; }
.edit { width: min(92vw, 560px); padding: 0; border: 1px solid var(--line); }
.edit::backdrop { background: var(--brand-backdrop); }
.edit form { display: grid; gap: 12px; padding: 24px; }
.edit label { display: grid; gap: 6px; min-width: 0; font-weight: 600; }
.edit .hint { font-weight: 400; font-size: .9em; color: var(--muted); }
.edit input, .edit select { box-sizing: border-box; width: 100%; min-width: 0; min-height: 40px; padding: 7px 12px; border: 1px solid #8797a8; border-radius: 3px; font-weight: 400; color: var(--text); }
.edit p { margin: 0; font-size: .9em; }
.times { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 14px; }
.row { display: flex; gap: 10px; }
</style>
