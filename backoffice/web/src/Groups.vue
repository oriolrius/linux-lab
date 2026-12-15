<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- The groups and their students (groups.go): create, rename and delete a group; add, edit,
     move, copy and remove students, one or several at a time. "Without a group" lists the
     students that are in no group. The Import page adds a whole list. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { RosterStudent } from './types'
import { studentHref } from './fmt'
import { route } from './route'
import { change, groups, isEmail, loadError, loadGroups, memberPath, rosterPath, students } from './roster'

const NONE = -1 // "Without a group"
const selected = ref<number | null>(null)
const error = ref('')
const saved = ref('')
const busy = ref(false)
const query = ref('')
const newGroup = ref('')
const picked = ref(new Set<string>())
const target = ref<number | ''>('')
const adding = ref(false)
const addQuery = ref('')
const toAdd = ref(new Set<string>())
const editing = ref<RosterStudent | null>(null)
const edit = ref({ email: '', name: '' })
const dialog = ref<HTMLDialogElement>()

const byEmail = computed(() => new Map(students.value.map(s => [s.email, s])))
const group = computed(() => groups.value?.find(g => g.id === selected.value) ?? null)
const grouped = computed(() => new Set((groups.value ?? []).flatMap(g => g.members)))
const loose = computed(() => students.value.filter(s => !grouped.value.has(s.email)))
const rows = computed<RosterStudent[]>(() => {
  const list = selected.value === NONE ? loose.value
    : (group.value?.members ?? []).map(e => byEmail.value.get(e) ?? { email: e, name: '', online: false, added: true })
  const q = query.value.trim().toLowerCase()
  return list.filter(s => [s.name, s.email].some(v => v.toLowerCase().includes(q)))
    .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email))
})
const title = computed(() => selected.value === NONE ? 'Without a group' : group.value?.name ?? '')
const others = computed(() => (groups.value ?? []).filter(g => g.id !== selected.value))
const groupsOf = (email: string) => (groups.value ?? []).filter(g => g.id !== selected.value && g.members.includes(email))
const pickedList = computed(() => rows.value.filter(s => picked.value.has(s.email)))
const allPicked = computed(() => rows.value.length > 0 && pickedList.value.length === rows.value.length)
const deletable = computed(() => pickedList.value.length > 0 && pickedList.value.every(s => s.added))
const candidates = computed(() => {
  const inside = new Set(group.value?.members ?? [])
  const q = addQuery.value.trim().toLowerCase()
  return students.value.filter(s => !inside.has(s.email) && [s.name, s.email].some(v => v.toLowerCase().includes(q)))
})
const label = (s: RosterStudent) => s.name || s.email
const plural = (n: number) => `${n} ${n === 1 ? 'student' : 'students'}`

// #/groups/<id> opens one group.
watch(() => route.value.path[1], (id) => { if (id && /^-?\d+$/.test(id)) selected.value = Number(id) }, { immediate: true })
watch(groups, (l) => {
  if (!l) return
  if (selected.value === null || (selected.value !== NONE && !l.some(g => g.id === selected.value))) selected.value = l[0]?.id ?? NONE
})
watch(selected, () => {
  picked.value = new Set()
  target.value = ''
  adding.value = false
  query.value = ''
  if (selected.value !== null && route.value.path[1] !== String(selected.value)) history.replaceState(null, '', `#/groups/${selected.value}`)
})

async function run(what: () => Promise<unknown>, done?: string) {
  busy.value = true
  error.value = saved.value = ''
  try {
    await what()
    if (done) saved.value = done
    return true
  } catch (e) {
    error.value = `Not saved: ${(e as Error).message}`
    return false
  } finally {
    busy.value = false
  }
}

async function create() {
  const name = newGroup.value.trim()
  if (!name) return
  let id = 0
  if (await run(async () => { id = (await change<{ id: number }>('POST', '/api/groups', { name }))!.id }, `Group ${name} created.`)) {
    newGroup.value = ''
    selected.value = id
  }
}
function rename() {
  const name = prompt('New name of the group', group.value!.name)?.trim()
  if (name && name !== group.value!.name) void run(() => change('PUT', memberPath(group.value!.id), { name }), `Group renamed to ${name}.`)
}
function removeGroup() {
  const g = group.value!
  if (confirm(`Delete the group "${g.name}"?\n\nIts ${plural(g.members.length)} stay in the list and in their other groups. An open poll of the group closes.`))
    void run(() => change('DELETE', memberPath(g.id)), `Group ${g.name} deleted.`)
}

function togglePick(email: string, on: boolean) {
  const s = new Set(picked.value)
  if (on) s.add(email); else s.delete(email)
  picked.value = s
}
function toggleAll(on: boolean) {
  picked.value = new Set(on ? rows.value.map(s => s.email) : [])
}
async function moveOrCopy(copy: boolean) {
  const to = groups.value!.find(g => g.id === target.value)
  if (!to) return
  const emails = pickedList.value.map(s => s.email)
  const ok = await run(() => selected.value === NONE
    ? change('POST', memberPath(to.id, '/members'), { students: pickedList.value.map(s => ({ email: s.email, name: '' })) })
    : change('POST', memberPath(selected.value!, '/move'), { emails, to: to.id, copy }),
  `${plural(emails.length)} ${selected.value === NONE ? 'added' : copy ? 'copied' : 'moved'} to ${to.name}.`)
  if (ok) picked.value = new Set()
}
async function removeFromGroup(list: RosterStudent[]) {
  const g = group.value!
  const what = list.length === 1 ? label(list[0]!) : plural(list.length)
  if (!confirm(`Take ${what} out of ${g.name}? They stay in the list.`)) return
  if (await run(() => change('POST', memberPath(g.id, '/remove'), { emails: list.map(s => s.email) }), `${what} taken out of ${g.name}.`)) picked.value = new Set()
}
async function deleteStudents(list: RosterStudent[]) {
  const what = list.length === 1 ? label(list[0]!) : plural(list.length)
  if (!confirm(`Delete ${what} from the list and from every group?`)) return
  if (await run(async () => { for (const s of list) await change('DELETE', rosterPath(s.email)) }, `${what} deleted.`)) picked.value = new Set()
}

function openAdd() {
  adding.value = !adding.value
  addQuery.value = ''
  toAdd.value = new Set()
}
function toggleAdd(email: string, on: boolean) {
  const s = new Set(toAdd.value)
  if (on) s.add(email); else s.delete(email)
  toAdd.value = s
}
/** The search box takes a new email too: it adds that student to the list and the group. */
const newEmail = computed(() => {
  const e = addQuery.value.trim().toLowerCase()
  return isEmail(e) && !byEmail.value.has(e) ? e : ''
})
async function addPicked() {
  const g = group.value!
  const l = [...toAdd.value].map(email => ({ email, name: '' }))
  if (newEmail.value) l.push({ email: newEmail.value, name: '' })
  if (await run(() => change('POST', memberPath(g.id, '/members'), { students: l }), `${plural(l.length)} added to ${g.name}.`)) {
    adding.value = false
  }
}

function openEdit(s: RosterStudent) {
  editing.value = s
  edit.value = { email: s.email, name: s.name }
  error.value = ''
  dialog.value?.showModal()
}
async function saveEdit() {
  const s = editing.value!
  const to = { email: edit.value.email.trim().toLowerCase(), name: edit.value.name.trim() }
  if (await run(() => change('PUT', rosterPath(s.email), to), `${to.name || to.email} saved.`)) dialog.value?.close()
}

let timer: number | undefined
let gone = false
async function refresh() {
  clearTimeout(timer)
  await loadGroups()
  if (!gone) timer = window.setTimeout(refresh, 15000)
}
onMounted(refresh)
onUnmounted(() => { gone = true; clearTimeout(timer) })
</script>

<template>
  <div class="page-heading">
    <h1>Groups</h1>
    <p class="muted">The students who get the polls of a deck. A student can be in several groups. To add a whole list, use <a href="#/groups/import">Import</a>.</p>
  </div>
  <p v-if="loadError" class="err" role="alert">{{ loadError }} <button type="button" @click="refresh">Retry</button></p>
  <p v-if="error && !editing" class="err" role="alert">{{ error }}</p>
  <p v-if="saved" class="ok" role="status">{{ saved }}</p>
  <p v-if="!groups && !loadError" class="muted" role="status">Loading groups…</p>
  <div v-if="groups" class="layout">
    <section aria-label="Groups" class="side">
      <ul class="groups">
        <li v-for="g in groups" :key="g.id">
          <button type="button" :class="{ live: g.id === selected }" :aria-current="g.id === selected ? 'true' : undefined" @click="selected = g.id">
            <span>{{ g.name }}</span> <span class="count">{{ g.members.length }}</span>
          </button>
        </li>
        <li class="none">
          <button type="button" :class="{ live: selected === NONE }" :aria-current="selected === NONE ? 'true' : undefined" @click="selected = NONE">
            <span>Without a group</span> <span class="count">{{ loose.length }}</span>
          </button>
        </li>
      </ul>
      <form class="new" @submit.prevent="create">
        <label>New group <input v-model="newGroup" maxlength="80" placeholder="DevOps 2026" /></label>
        <button :disabled="busy || !newGroup.trim()">Create group</button>
      </form>
    </section>

    <section v-if="group || selected === NONE" :aria-label="title">
      <header>
        <h2>{{ title }}</h2>
        <span class="muted">{{ plural(selected === NONE ? loose.length : group!.members.length) }}</span>
        <span class="grow"></span>
        <template v-if="group">
          <button type="button" :aria-expanded="adding" :disabled="busy" @click="openAdd">Add students</button>
          <button type="button" :disabled="busy" @click="rename">Rename</button>
          <button type="button" class="danger" :disabled="busy" @click="removeGroup">Delete group</button>
        </template>
      </header>
      <p v-if="selected === NONE" class="muted">Students that the lab knows, or that you added, and that are in no group.</p>

      <div v-if="adding && group" class="add">
        <label>Find students, or type a new email <input v-model="addQuery" type="search" placeholder="Name or email" autofocus /></label>
        <ul v-if="candidates.length" class="pick">
          <li v-for="s in candidates.slice(0, 50)" :key="s.email">
            <label><input type="checkbox" :checked="toAdd.has(s.email)" @change="toggleAdd(s.email, ($event.target as HTMLInputElement).checked)" />
              {{ label(s) }} <span v-if="s.name" class="muted">{{ s.email }}</span></label>
          </li>
        </ul>
        <p v-if="candidates.length > 50" class="muted">{{ candidates.length - 50 }} more: search to see them.</p>
        <p v-if="!candidates.length && !newEmail" class="muted">{{ addQuery.trim() ? 'No student matches. Type a complete email to add a new student.' : 'All the students are in this group.' }}</p>
        <p v-if="newEmail" class="muted">New student: <b>{{ newEmail }}</b>. This makes no account: the student signs in to the lab as always.</p>
        <div class="row">
          <button type="button" class="live" :disabled="busy || (!toAdd.size && !newEmail)" @click="addPicked">Add {{ toAdd.size + (newEmail ? 1 : 0) || '' }} to {{ group.name }}</button>
          <button type="button" @click="adding = false">Cancel</button>
          <span class="grow"></span>
          <a :href="`#/groups/import?group=${group.id}`">Import a list into {{ group.name }}</a>
        </div>
      </div>

      <div class="tools">
        <label>Search <input v-model="query" type="search" placeholder="Name or email" /></label>
      </div>

      <div v-if="pickedList.length" class="bulk" role="region" aria-label="Selected students">
        <b>{{ plural(pickedList.length) }} selected</b>
        <label v-if="others.length">{{ selected === NONE ? 'Add to' : 'Group' }}
          <select v-model="target">
            <option value="" disabled>Choose…</option>
            <option v-for="g in others" :key="g.id" :value="g.id">{{ g.name }}</option>
          </select>
        </label>
        <template v-if="others.length">
          <button v-if="selected === NONE" type="button" :disabled="busy || target === ''" @click="moveOrCopy(true)">Add</button>
          <template v-else>
            <button type="button" :disabled="busy || target === ''" @click="moveOrCopy(false)">Move</button>
            <button type="button" :disabled="busy || target === ''" @click="moveOrCopy(true)">Copy</button>
          </template>
        </template>
        <button v-if="group" type="button" :disabled="busy" @click="removeFromGroup(pickedList)">Take out of group</button>
        <button type="button" class="danger" :disabled="busy || !deletable" :title="deletable ? undefined : 'Only students added here, who never used the lab, can be deleted'" @click="deleteStudents(pickedList)">Delete</button>
        <button type="button" @click="toggleAll(false)">Clear</button>
      </div>

      <table v-if="rows.length" :aria-label="`Students of ${title}`">
        <thead>
          <tr>
            <th class="sel"><input type="checkbox" :checked="allPicked" :indeterminate="pickedList.length > 0 && !allPicked" aria-label="Select all" @change="toggleAll(($event.target as HTMLInputElement).checked)" /></th>
            <th>Student</th><th>Status</th><th>{{ group ? 'Other groups' : 'Groups' }}</th><th><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="s in rows" :key="s.email" :class="{ picked: picked.has(s.email) }">
            <td class="sel"><input type="checkbox" :checked="picked.has(s.email)" :aria-label="`Select ${label(s)}`" @change="togglePick(s.email, ($event.target as HTMLInputElement).checked)" /></td>
            <td><a :href="studentHref(s.email)">{{ label(s) }}</a><span v-if="s.name" class="muted email">{{ s.email }}</span></td>
            <td><span class="dot" :class="{ on: s.online }" aria-hidden="true"></span>{{ s.online ? 'Online' : s.added ? 'Never connected' : 'Offline' }}</td>
            <td><span v-for="g in groupsOf(s.email)" :key="g.id" class="tag">{{ g.name }}</span></td>
            <td class="actions">
              <button type="button" :disabled="busy" @click="openEdit(s)">Edit</button>
              <button v-if="group" type="button" :disabled="busy" :aria-label="`Take ${label(s)} out of ${group.name}`" @click="removeFromGroup([s])">Take out</button>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-else class="muted">{{ query.trim() ? 'No student matches.' : selected === NONE ? 'Every student is in a group.' : 'No students in this group yet. Click Add students, or use Import.' }}</p>
    </section>
  </div>

  <dialog ref="dialog" class="edit" aria-labelledby="edit-title" @close="editing = null; error = ''">
    <form v-if="editing" @submit.prevent="saveEdit">
      <h2 id="edit-title">Edit student</h2>
      <label>Name <input v-model="edit.name" maxlength="200" placeholder="The name of the login" /></label>
      <p class="muted">The name that the backoffice shows. Empty: the name of the login.</p>
      <label>Email <input v-model="edit.email" type="email" maxlength="254" :readonly="!editing.added" required /></label>
      <p class="muted">{{ editing.added ? 'The student signs in with this email.' : 'This student used the lab: the login gives the email, so it cannot change.' }}</p>
      <p v-if="error" class="err" role="alert">{{ error }}</p>
      <div class="row">
        <button class="live" :disabled="busy">Save</button>
        <button type="button" @click="dialog?.close()">Cancel</button>
        <span class="grow"></span>
        <button v-if="editing.added" type="button" class="danger" :disabled="busy" @click="dialog?.close(); deleteStudents([editing!])">Delete student</button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.layout { display: grid; grid-template-columns: minmax(220px, 280px) minmax(0, 1fr); gap: 24px; align-items: start; }
.groups { display: grid; gap: 8px; margin: 0 0 18px; padding: 0; list-style: none; }
.groups .none { margin-top: 8px; padding-top: 14px; border-top: 1px solid var(--line); }
.groups button { display: flex; justify-content: space-between; gap: 12px; width: 100%; text-align: left; overflow-wrap: anywhere; }
.count { font-variant-numeric: tabular-nums; }
.new, .new label, .add > label, .tools label, .edit label { display: grid; gap: 6px; font-weight: 600; }
input:not([type=checkbox]) { width: 100%; min-height: 40px; padding: 7px 12px; border: 1px solid #8797a8; border-radius: 3px; font: inherit; font-weight: 400; color: var(--text); }
input[readonly] { background: var(--soft); color: var(--muted); }
.add { display: grid; gap: 10px; margin-bottom: 20px; padding: 16px; background: var(--soft); border: 1px solid var(--line); }
.pick { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 4px 16px; max-height: 260px; overflow: auto; margin: 0; padding: 0; list-style: none; }
.pick label { display: flex; align-items: center; gap: 8px; min-height: 32px; cursor: pointer; overflow-wrap: anywhere; }
.pick .muted { font-size: .85em; }
.row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.tools { max-width: 360px; margin-bottom: 14px; }
.bulk { position: sticky; top: 0; z-index: 2; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-bottom: 12px; padding: 10px 14px; background: color-mix(in srgb, var(--brand-accent) 8%, white); border: 1px solid var(--brand-accent); }
.bulk label { display: flex; align-items: center; gap: 8px; }
input[type=checkbox] { width: 18px; height: 18px; margin: 0; accent-color: var(--brand-primary); }
th.sel, td.sel { width: 44px; }
tr.picked { background: color-mix(in srgb, var(--brand-accent) 6%, white); }
.actions { white-space: nowrap; text-align: right; }
.actions button { min-height: 32px; padding: 3px 10px; font-size: 14px; }
.actions button + button { margin-left: 6px; }
.email { display: block; font-size: .85em; overflow-wrap: anywhere; }
button.danger { color: var(--bad); border-color: var(--bad); }
button.danger:hover:not(:disabled) { background: color-mix(in srgb, var(--bad) 8%, white); }
button:disabled { opacity: .5; cursor: default; }
.ok { color: var(--ok); }
.edit { width: min(92vw, 480px); padding: 0; border: 1px solid var(--line); }
.edit::backdrop { background: var(--brand-backdrop); }
.edit form { display: grid; gap: 10px; padding: 24px; }
.edit p { margin: -4px 0 4px; font-size: .9em; }
@media (max-width: 820px) { .layout { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 640px) {
  th:nth-child(3), td:nth-child(3), th:nth-child(4), td:nth-child(4) { display: none; }
  .actions { white-space: normal; }
  .actions button + button { margin: 6px 0 0; }
}
</style>
