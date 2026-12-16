<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- The presentations (presentations.go): one run of a deck for a group, with its slides, its
     polls and the attendance sessions of its time. -->
<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import type { PastPresentation } from './types'
import { at, span } from './fmt'
import PollResult from './PollResult.vue'
import ClassAttendance from './ClassAttendance.vue'

const list = ref<PastPresentation[] | null>(null)
const error = ref('')
let timer: number | undefined
let gone = false

async function load() {
  clearTimeout(timer)
  try {
    const r = await fetch('/api/presentations', { cache: 'no-store' })
    if (!r.ok) throw new Error()
    list.value = (await r.json()).presentations
    error.value = ''
  } catch {
    error.value = list.value ? 'The presentations could not refresh. Showing the last update.' : 'The presentations could not load.'
  }
  if (!gone) timer = window.setTimeout(load, 10000)
}
async function remove(p: PastPresentation) {
  if (!confirm(`Delete the presentation of “${p.deck}” (${at(p.started)}), its slides and its poll results?`)) return
  const r = await fetch(`/api/presentations/${p.id}`, { method: 'DELETE' }).catch(() => null)
  await load()
  if (!r?.ok) error.value = r?.status === 409 ? 'It is live: stop its slides and close its polls first.' : 'The change was not saved.'
}
const peak = (p: PastPresentation) => Math.max(0, ...p.broadcasts.map(b => b.peak))
onMounted(load)
onUnmounted(() => { gone = true; clearTimeout(timer) })
</script>

<template>
  <div class="page-heading">
    <h1>Presentations</h1>
    <p class="muted">Each run of a deck for a group. Slides and polls of the same deck and group join one presentation until one hour without activity.</p>
  </div>
  <p v-if="error" class="err" role="alert">{{ error }}</p>
  <p v-if="!list && !error" class="muted" role="status">Loading the presentations…</p>
  <p v-else-if="list && !list.length" class="muted">No presentations yet.</p>
  <details v-for="p in list ?? []" :key="p.id" class="presentation">
    <summary>
      <b>{{ p.deck }}</b> · {{ p.group }} · <time :datetime="p.started">{{ at(p.started) }}</time> ({{ span(p.started, p.live ? undefined : p.last) }})
      <span v-if="p.live" class="tag ok">Live</span>
      <span class="muted"> · {{ p.polls.length }} {{ p.polls.length === 1 ? 'poll' : 'polls' }}<template v-if="p.broadcasts.length"> · slides, most watching {{ peak(p) }}</template></span>
    </summary>
    <div class="body">
      <ClassAttendance v-if="p.attendance.length" :sessions="p.attendance" />
      <table v-if="p.broadcasts.length">
        <thead><tr><th scope="col">Slides from</th><th scope="col">Length</th><th scope="col">Most watching</th></tr></thead>
        <tbody>
          <tr v-for="b in p.broadcasts" :key="b.id">
            <td><time :datetime="b.started">{{ at(b.started) }}</time></td>
            <td>{{ span(b.started, b.ended) }}</td>
            <td>{{ b.peak }}</td>
          </tr>
        </tbody>
      </table>
      <PollResult v-for="q in p.polls" :key="q.id" :poll="q" heading="h3" :deck="false" />
      <p v-if="!p.live"><button type="button" @click="remove(p)">Delete presentation</button></p>
    </div>
  </details>
</template>

<style scoped>
.presentation { margin-bottom: 12px; border: 1px solid var(--line); }
summary { padding: 10px 14px; }
.body { padding: 4px 14px 14px; }
.body table { margin-bottom: 16px; }
</style>
