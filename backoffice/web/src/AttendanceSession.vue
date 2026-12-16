<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- One attendance session (attendance.go): its students, the state of each one, the time of
     the mark and the photo. The instructor changes a state here; the list says who did.
     "Confirm" says that the student in the photo is the student: the photo is deleted then. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { Attendance, AttendanceMark } from './types'
import { at, studentHref } from './fmt'

const props = defineProps<{ id: string }>()
const session = ref<Attendance | null>(null)
const students = ref<AttendanceMark[] | null>(null)
const now = ref(Date.now())
const error = ref('')
const hours = ref(48)
const query = ref('')
const photo = ref<AttendanceMark | null>(null)
const dialog = ref<HTMLDialogElement>()
let timer: number | undefined
let gone = false

const STATES = ['present', 'late', 'absent', 'excused'] as const
const LABEL: Record<string, string> = { present: 'Present', late: 'Late', absent: 'Absent', excused: 'Excused' }
const cls: Record<string, string> = { present: 'ok', late: 'warn', absent: 'bad', excused: '' }
const hm = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
const on = computed(() => !!session.value && now.value >= Date.parse(session.value.startsAt) && now.value < Date.parse(session.value.endsAt))
const rows = computed(() => {
  const q = query.value.trim().toLowerCase()
  return (students.value ?? []).filter(s => [s.name, s.email].some(v => v.toLowerCase().includes(q)))
})
const totals = computed(() => {
  const t: Record<string, number> = { present: 0, late: 0, absent: 0, excused: 0, waiting: 0 }
  for (const s of students.value ?? []) t[s.state || 'waiting']!++
  return t
})
const photoURL = (s: AttendanceMark) => `/api/attendance/${props.id}/photos/${encodeURIComponent(s.email)}`
const marked = (s: AttendanceMark) => !!s.marked && !s.marked.startsWith('0001')
const withPhoto = computed(() => (students.value ?? []).filter(s => s.photo).length)

async function load() {
  clearTimeout(timer)
  try {
    const r = await fetch(`/api/attendance/${props.id}`, { cache: 'no-store' })
    if (r.status === 404) {
      error.value = 'This session does not exist.'
      return
    }
    if (!r.ok) throw new Error()
    const d = await r.json()
    session.value = d.session
    students.value = d.students
    hours.value = d.photoHours ?? hours.value
    now.value = Date.now()
    error.value = ''
  } catch {
    error.value = students.value ? 'The list could not refresh. Showing the last update.' : 'The list could not load.'
  }
  if (!gone) timer = window.setTimeout(load, on.value ? 4000 : 20000)
}
async function setState(s: AttendanceMark, state: string) {
  const r = await fetch(`/api/attendance/${props.id}/marks/${encodeURIComponent(s.email)}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state }) }).catch(() => null)
  if (!r?.ok) error.value = `The state of ${s.name || s.email} was not saved.`
  await load()
}
async function verify(emails: string[]) {
  const what = emails.length ? 'this student' : `the ${withPhoto.value} students with a photo`
  if (!confirm(`Confirm the identity of ${what}? The photo is deleted, the mark stays.`)) return
  const r = await fetch(`/api/attendance/${props.id}/verify`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ emails }) }).catch(() => null)
  if (!r?.ok) error.value = 'The confirmation was not saved.'
  dialog.value?.close()
  await load()
}
function show(s: AttendanceMark) {
  photo.value = s
  dialog.value?.showModal()
}
watch(() => props.id, () => { session.value = null; students.value = null; void load() })
onMounted(load)
onUnmounted(() => { gone = true; clearTimeout(timer) })
</script>

<template>
  <a class="back" href="#/attendance">← All sessions</a>
  <div class="page-heading">
    <h1>{{ session?.name ?? 'Attendance' }}</h1>
    <p v-if="session" class="muted">
      {{ session.group }} · {{ at(session.startsAt) }} ·
      present until {{ hm.format(Date.parse(session.presentUntil)) }} · late until {{ hm.format(Date.parse(session.lateUntil)) }} ·
      end {{ hm.format(Date.parse(session.endsAt)) }}
      <span v-if="on" class="tag ok">On</span>
    </p>
  </div>
  <p v-if="error" class="err" role="alert">{{ error }}</p>
  <p v-if="!students && !error" class="muted" role="status">Loading the list…</p>
  <template v-if="students">
    <div class="cards">
      <div class="card"><div class="num">{{ totals.present }}</div><div class="label">Present</div></div>
      <div class="card"><div class="num">{{ totals.late }}</div><div class="label">Late</div></div>
      <div class="card"><div class="num">{{ totals.absent }}</div><div class="label">Absent</div></div>
      <div class="card"><div class="num">{{ totals.excused }}</div><div class="label">Excused</div></div>
      <div v-if="totals.waiting" class="card"><div class="num">{{ totals.waiting }}</div><div class="label">Not here yet</div></div>
    </div>
    <header>
      <label class="search">Search <input v-model="query" type="search" placeholder="Name or email" /></label>
      <span class="grow"></span>
      <button v-if="withPhoto" type="button" class="live" @click="verify([])">Confirm all photos ({{ withPhoto }}) and delete them</button>
      <a :href="`/api/attendance/${id}/csv`" download>Download CSV</a>
    </header>
    <p class="muted">A photo stays only until you confirm that the student is who the student says, and at most
      {{ hours }} hours. Confirm a student when the photo matches: the photo is deleted, the mark stays.</p>
    <p v-if="!students.length" class="muted">The group has no students. <a href="#/groups">Add them to the group</a>.</p>
    <section v-else aria-label="Students">
      <table>
        <thead><tr><th>Photo</th><th>Student</th><th>Marked</th><th>State</th></tr></thead>
        <tbody>
          <tr v-for="s in rows" :key="s.email">
            <td class="pic">
              <button v-if="s.photo" type="button" class="thumb" :aria-label="`Photo of ${s.name || s.email}`" @click="show(s)">
                <img :src="photoURL(s)" alt="" loading="lazy" />
              </button>
              <span v-else-if="s.photoGone === 'verified'" class="tag ok" :title="`Confirmed by ${s.verifiedBy}`">Confirmed</span>
              <span v-else-if="s.photoGone === 'expired'" class="tag">Photo expired</span>
              <span v-else-if="marked(s)" class="tag warn">No photo</span>
              <span v-else class="muted">—</span>
            </td>
            <td><a :href="studentHref(s.email)">{{ s.name || s.email }}</a><span v-if="s.name" class="email muted">{{ s.email }}</span></td>
            <td>{{ marked(s) ? at(s.marked) : '—' }}</td>
            <td>
              <select :value="s.state" :class="['state', cls[s.state] ?? '']" :aria-label="`State of ${s.name || s.email}`"
                @change="setState(s, ($event.target as HTMLSelectElement).value)">
                <option v-if="!s.state" value="" disabled>Not here yet</option>
                <option v-for="st in STATES" :key="st" :value="st">{{ LABEL[st] }}</option>
              </select>
              <span v-if="s.changedBy" class="by muted">set by {{ s.changedBy }}</span>
              <button v-if="s.photo" type="button" class="confirm" @click="verify([s.email])">Confirm</button>
              <span v-else-if="s.verifiedBy" class="by muted">identity confirmed by {{ s.verifiedBy }}</span>
            </td>
          </tr>
        </tbody>
      </table>
    </section>
  </template>

  <dialog ref="dialog" class="photo" aria-label="Photo" @close="photo = null">
    <figure v-if="photo">
      <img :src="photoURL(photo)" :alt="`Photo of ${photo.name || photo.email}`" />
      <figcaption>{{ photo.name || photo.email }} · {{ at(photo.marked) }} · {{ LABEL[photo.state] ?? 'Not here yet' }}</figcaption>
    </figure>
    <form method="dialog" class="row">
      <button v-if="photo?.photo" type="button" class="live" @click="verify([photo.email])">Confirm and delete the photo</button>
      <button type="submit">Close</button>
    </form>
  </dialog>
</template>

<style scoped>
.back { display: inline-block; margin-bottom: .85rem; }
.page-heading h1 { overflow-wrap: anywhere; }
.search { display: grid; gap: 6px; font-weight: 600; min-width: min(320px, 100%); }
td { vertical-align: middle; }
.pic { width: 96px; }
.thumb { display: block; padding: 0; min-height: 0; border: 1px solid var(--line); line-height: 0; }
.thumb img { width: 80px; height: 60px; object-fit: cover; }
.email { display: block; font-size: .85em; overflow-wrap: anywhere; }
.state { min-height: 34px; padding: 3px 10px; }
.state.ok { color: var(--ok); border-color: var(--ok); }
.state.warn { color: var(--warn); border-color: var(--warn); }
.state.bad { color: var(--bad); border-color: var(--bad); }
.by { display: block; font-size: .8em; margin-top: 4px; }
.confirm { min-height: 34px; padding: 3px 10px; margin-left: 8px; font-size: 14px; }
.row { display: flex; gap: 10px; }
.photo { padding: 16px; border: 1px solid var(--line); max-width: min(92vw, 720px); }
.photo::backdrop { background: var(--brand-backdrop); }
.photo figure { margin: 0 0 12px; }
.photo img { display: block; width: 100%; height: auto; }
.photo figcaption { margin-top: 8px; color: var(--muted); }
@media (max-width: 640px) { th:nth-child(3), td:nth-child(3) { display: none; } }
</style>
