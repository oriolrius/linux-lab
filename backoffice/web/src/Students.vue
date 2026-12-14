<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { StudentRow } from './types'
import { ago, at, studentHref } from './fmt'

const rows = ref<StudentRow[] | null>(null)
const error = ref('')
const query = ref('')
const onlineOnly = ref(false)
const filtered = computed(() => {
  const search = query.value.trim().toLowerCase()
  return (rows.value ?? []).filter(r => (!onlineOnly.value || r.online)
    && [r.name, r.email, r.practice].some(value => value.toLowerCase().includes(search)))
})

const controller = new AbortController()
let timer: number | undefined
let pending = false
async function load() {
  if (pending) return
  pending = true
  clearTimeout(timer)
  try {
    const response = await fetch('/api/students', { cache: 'no-store', signal: controller.signal })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    rows.value = (await response.json()).students ?? []
    error.value = ''
  } catch {
    if (!controller.signal.aborted) error.value = rows.value ? 'The student list could not refresh. Showing the last update.' : 'The student list could not load.'
  } finally {
    pending = false
    if (!controller.signal.aborted) timer = window.setTimeout(load, 10000)
  }
}
function resetFilters() {
  query.value = ''
  onlineOnly.value = false
}
onMounted(load)
onUnmounted(() => { controller.abort(); clearTimeout(timer) })
</script>

<template>
  <div class="page-heading">
    <h1>Students</h1>
    <p v-if="rows" class="muted">{{ rows.length }} {{ rows.length === 1 ? 'student' : 'students' }} · {{ rows.filter(r => r.online).length }} online</p>
  </div>
  <section aria-label="Student directory">
    <p v-if="error" class="err" role="alert">{{ error }} <button type="button" @click="load">Retry</button></p>
    <p v-if="!rows && !error" class="muted" role="status">Loading students…</p>
    <p v-else-if="rows?.length === 0" class="muted">No students in the directory yet.</p>
    <template v-else-if="rows">
      <div class="directory-tools">
        <label class="directory-search">
          <span>Search students</span>
          <input v-model="query" type="search" placeholder="Name, email or workshop" />
        </label>
        <label class="directory-online"><input v-model="onlineOnly" type="checkbox" /> Online only</label>
      </div>
      <p v-if="query.trim() || onlineOnly" role="status" class="filter-result">
        {{ filtered.length ? `${filtered.length} of ${rows.length} students` : 'No students match these filters.' }}
        <button type="button" @click="resetFilters">Clear filters</button>
      </p>
      <div v-if="filtered.length" class="directory-table">
        <table aria-label="Students by most recent activity">
          <thead><tr><th>Student</th><th>Status</th><th>Last workshop</th><th>Terminals</th><th>Desktops</th><th>Last active</th><th>asciinema account</th></tr></thead>
          <tbody>
            <tr v-for="r in filtered" :key="r.email">
              <td class="identity">
                <a :href="studentHref(r.email)">
                  {{ r.name || r.email }}
                  <span v-if="r.name" class="muted">{{ r.email }}</span>
                </a>
              </td>
              <td data-label="Status"><span class="dot" :class="{ on: r.online }" aria-hidden="true"></span>{{ r.online ? 'Online' : 'Offline' }}</td>
              <td data-label="Last workshop">{{ r.practice || 'No selection' }}</td>
              <td data-label="Terminals">{{ r.streams }}</td>
              <td data-label="Desktops">{{ r.desktops }}</td>
              <td data-label="Last active"><time :datetime="r.last" :title="at(r.last)">{{ ago(r.last) }}</time></td>
              <td data-label="asciinema account">{{ r.asciinema || 'No account' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </section>
</template>

<style scoped>
.directory-tools { display: flex; align-items: flex-end; flex-wrap: wrap; gap: .75rem 1.5rem; margin-bottom: 1.2rem; }
.directory-search { display: grid; gap: .35rem; width: min(100%, 22rem); font-weight: 600; }
.directory-search input { width: 100%; }
.directory-online { display: flex; align-items: center; gap: .45rem; min-height: 2.5rem; cursor: pointer; }
.directory-online input { width: 1rem; height: 1rem; margin: 0; accent-color: var(--brand-primary); }
.filter-result { display: flex; align-items: center; gap: 1rem; flex-wrap: wrap; }
.directory-table { overflow-x: auto; }
.identity a, .identity span { display: block; white-space: normal; overflow-wrap: anywhere; }
.identity a { font-weight: 650; }
.identity span { font-size: .85em; font-weight: 400; }
@media (max-width: 700px) {
  .directory-table table, .directory-table tbody { display: block; }
  .directory-table thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .directory-table tr { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .65rem 1rem; border-top: 1px solid var(--line); padding: 1rem 0; }
  .directory-table td { display: block; padding: 0; border: 0; white-space: normal; overflow-wrap: anywhere; }
  .directory-table td::before { content: attr(data-label); display: block; color: var(--muted); font-size: .8em; }
  .directory-table .identity { grid-column: 1 / -1; }
  .directory-table .identity::before { display: none; }
}
</style>
