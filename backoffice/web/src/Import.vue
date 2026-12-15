<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- A list of students into a group: pasted, or a CSV, TSV or text file. The preview shows
     each row before the import; a new group and its students are made in one step. -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { change, groups, isEmail, loadError, loadGroups, memberPath, parseStudents, students } from './roster'

const text = ref('')
const file = ref('')
const mode = ref<'new' | 'existing'>('new')
const newName = ref('')
const existing = ref<number | ''>('')
const busy = ref(false)
const error = ref('')
const done = ref<{ id: number; name: string; n: number } | null>(null)

const known = computed(() => new Map(students.value.map(s => [s.email, s])))
const into = computed(() => mode.value === 'existing' ? groups.value?.find(g => g.id === existing.value) ?? null : null)
const rows = computed(() => {
  const seen = new Set<string>()
  const members = new Set(into.value?.members ?? [])
  return parseStudents(text.value).map((r) => {
    let status: 'new' | 'known' | 'member' | 'invalid' | 'repeated'
    if (!isEmail(r.email)) status = 'invalid'
    else if (seen.has(r.email)) status = 'repeated'
    else if (members.has(r.email)) status = 'member'
    else status = known.value.has(r.email) ? 'known' : 'new'
    seen.add(r.email)
    const before = known.value.get(r.email)?.name ?? ''
    return { ...r, status, renamed: !!r.name && !!before && before !== r.name ? before : '' }
  })
})
const take = computed(() => rows.value.filter(r => r.status === 'new' || r.status === 'known'))
const count = (s: string) => rows.value.filter(r => r.status === s).length
const LABEL = { new: 'New student', known: 'Known student', member: 'Already in the group', invalid: 'Not an email: left out', repeated: 'Repeated: left out' }
const groupName = computed(() => mode.value === 'new' ? newName.value.trim() : into.value?.name ?? '')
const nameTaken = computed(() => mode.value === 'new' && !!groups.value?.some(g => g.name.toLowerCase() === newName.value.trim().toLowerCase()))
const ready = computed(() => !busy.value && !!groupName.value && !nameTaken.value && (take.value.length > 0 || (mode.value === 'new' && rows.value.length === 0)))

async function pick(ev: Event) {
  const f = (ev.target as HTMLInputElement).files?.[0]
  if (!f) return
  if (f.size > 1 << 20) { error.value = 'The file is bigger than 1 MB.'; return }
  error.value = ''
  text.value = await f.text()
  file.value = f.name
  if (mode.value === 'new' && !newName.value.trim()) newName.value = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 80)
}
async function go() {
  busy.value = true
  error.value = ''
  const l = take.value.map(r => ({ email: r.email, name: r.name }))
  try {
    if (mode.value === 'new') {
      const g = (await change<{ id: number; name: string }>('POST', '/api/groups', { name: groupName.value, students: l }))!
      done.value = { id: g.id, name: g.name, n: l.length }
    } else {
      await change('POST', memberPath(into.value!.id, '/members'), { students: l })
      done.value = { id: into.value!.id, name: into.value!.name, n: l.length }
    }
    text.value = file.value = newName.value = ''
  } catch (e) {
    error.value = `Not imported: ${(e as Error).message}`
  } finally {
    busy.value = false
  }
}
function again() {
  done.value = null
}
onMounted(async () => {
  await loadGroups()
  const g = Number(new URLSearchParams(location.hash.split('?')[1] ?? '').get('group'))
  if (g && groups.value?.some(x => x.id === g)) { mode.value = 'existing'; existing.value = g }
})
</script>

<template>
  <div class="page-heading">
    <h1>Import students</h1>
    <p class="muted">Put a list of students in a new group or in one that exists. This makes no accounts: each student signs in to the lab as always.</p>
  </div>
  <p v-if="loadError" class="err" role="alert">{{ loadError }}</p>

  <section v-if="done" aria-label="Result" class="done">
    <h2>{{ done.n }} {{ done.n === 1 ? 'student' : 'students' }} in {{ done.name }}</h2>
    <div class="row">
      <a class="button live" :href="`#/groups/${done.id}`">Open the group</a>
      <button type="button" @click="again">Import another list</button>
    </div>
  </section>

  <template v-else>
    <section aria-labelledby="src">
      <h2 id="src">1. The list</h2>
      <p class="muted">A CSV or TSV file with a header row (<code>email</code>, and <code>name</code> or <code>first name</code> and <code>last name</code>; also in Spanish or Catalan), or one student a line: the email, and the name if you want.</p>
      <div class="row">
        <label class="button">Choose a file… <input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" class="sr-only" @change="pick" /></label>
        <span v-if="file" class="muted">{{ file }}</span>
      </div>
      <label for="paste" class="lbl">Or paste it here</label>
      <textarea id="paste" v-model="text" rows="8" spellcheck="false" placeholder="email,name&#10;ana@campus.example,Ana Ruiz&#10;ben@campus.example,Ben Soler"></textarea>
    </section>

    <section aria-labelledby="dst">
      <h2 id="dst">2. The group</h2>
      <div class="choice">
        <label class="radio"><input v-model="mode" type="radio" value="new" /> A new group</label>
        <label v-if="mode === 'new'" class="lbl">Name <input v-model="newName" maxlength="80" placeholder="DevOps 2026, group A" /></label>
        <p v-if="nameTaken" class="err">A group with this name exists: choose it below, or give another name.</p>
        <label class="radio"><input v-model="mode" type="radio" value="existing" :disabled="!groups?.length" /> A group that exists</label>
        <label v-if="mode === 'existing'" class="lbl">Group
          <select v-model="existing">
            <option value="" disabled>Choose…</option>
            <option v-for="g in groups ?? []" :key="g.id" :value="g.id">{{ g.name }} ({{ g.members.length }})</option>
          </select>
        </label>
      </div>
    </section>

    <section aria-labelledby="pre">
      <h2 id="pre">3. Check and import</h2>
      <template v-if="rows.length">
        <p class="summary">
          <span class="tag ok">{{ count('new') }} new</span>
          <span class="tag">{{ count('known') }} known</span>
          <span v-if="count('member')" class="tag">{{ count('member') }} already in the group</span>
          <span v-if="count('invalid') + count('repeated')" class="tag bad">{{ count('invalid') + count('repeated') }} left out</span>
        </p>
        <div class="table">
          <table aria-label="The students of the list">
            <thead><tr><th>Line</th><th>Email</th><th>Name</th><th>Result</th></tr></thead>
            <tbody>
              <tr v-for="r in rows" :key="r.line" :class="r.status">
                <td>{{ r.line }}</td>
                <td>{{ r.email }}</td>
                <td>{{ r.name }}<span v-if="r.renamed" class="muted"> (was {{ r.renamed }})</span></td>
                <td><span class="tag" :class="{ ok: r.status === 'new', bad: r.status === 'invalid' || r.status === 'repeated' }">{{ LABEL[r.status] }}</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
      <p v-else class="muted">The preview shows here when there is a list.</p>
      <p v-if="error" class="err" role="alert">{{ error }}</p>
      <div class="row">
        <button type="button" class="live" :disabled="!ready" @click="go">
          {{ take.length ? `Import ${take.length} ${take.length === 1 ? 'student' : 'students'}` : 'Create the group' }}{{ groupName ? ` into ${groupName}` : '' }}
        </button>
        <span v-if="!groupName" class="muted">Give the group a name, or choose one.</span>
      </div>
    </section>
  </template>
</template>

<style scoped>
section h2 { margin-bottom: 10px; font-size: 22px; }
.row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; margin-block: 10px; }
.lbl { display: grid; gap: 6px; margin-top: 10px; font-weight: 600; max-width: 520px; }
textarea, .lbl input { width: 100%; min-height: 40px; padding: 7px 12px; border: 1px solid #8797a8; border-radius: 3px; font: inherit; font-weight: 400; color: var(--text); }
textarea { font-family: ui-monospace, monospace; font-size: 14px; }
.button { display: inline-flex; align-items: center; min-height: 40px; padding: 7px 14px; border: 1px solid #8797a8; border-radius: 3px; color: var(--brand-primary); background: var(--panel); font-weight: 500; font-size: 15px; text-decoration: none; cursor: pointer; }
.button:hover { background: var(--soft); border-color: var(--brand-primary); }
.button:focus-within { outline: 3px solid var(--brand-primary); outline-offset: 3px; }
a.button.live { color: white; background: var(--brand-primary); border-color: var(--brand-primary); }
.choice { display: grid; gap: 8px; }
.radio { display: flex; align-items: center; gap: 8px; min-height: 32px; cursor: pointer; }
.radio input { width: 18px; height: 18px; margin: 0; accent-color: var(--brand-primary); }
.summary { display: flex; flex-wrap: wrap; gap: 6px; }
.summary .tag { font-size: 14px; padding: 2px 8px; }
.table { max-height: 420px; overflow: auto; margin-bottom: 8px; }
tr.invalid td, tr.repeated td, tr.member td { color: var(--muted); }
button:disabled { opacity: .5; cursor: default; }
.done h2 { font-size: 26px; }
code { font-size: .9em; }
</style>
