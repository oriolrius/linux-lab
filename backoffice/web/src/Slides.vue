<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- The slides that the decks broadcast (slides.go): the live ones, with each student of the
     group (watching, online without the slides, offline), and the ones that ended. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { Broadcast, LiveBroadcast, SlideStudent } from './types'
import { ago, at, span, studentHref } from './fmt'

const live = ref<LiveBroadcast[] | null>(null)
const ended = ref<Broadcast[]>([])
const enabled = ref(true)
const error = ref('')
const now = ref(Date.now())
let timer: number | undefined
let gone = false

async function load() {
  clearTimeout(timer)
  try {
    const r = await fetch('/api/slides', { cache: 'no-store' })
    if (!r.ok) throw new Error()
    const d = await r.json()
    live.value = d.live
    ended.value = d.ended
    enabled.value = d.enabled
    error.value = ''
  } catch {
    error.value = live.value ? 'The slides could not refresh. Showing the last update.' : 'The slides could not load.'
  }
  now.value = Date.now()
  if (!gone) timer = window.setTimeout(load, live.value?.length ? 2000 : 6000)
}
async function act(method: string, path: string) {
  const r = await fetch(path, { method }).catch(() => null)
  await load()
  if (!r?.ok) error.value = 'The change was not saved.'
}
const stop = (b: Broadcast) => { if (confirm(`Stop the broadcast of “${b.deck}”? The slides close in the students' labs.`)) void act('POST', `/api/slides/${b.id}/stop`) }
const remove = (b: Broadcast) => act('DELETE', `/api/slides/${b.id}`)
const count = (b: LiveBroadcast, s: SlideStudent['state']) => b.students.filter(x => x.state === s).length
const label = { watching: 'Watching', online: 'Lab open, no slides', offline: 'Offline' } as const
const dot = { watching: 'on', online: 'idle', offline: '' } as const
const total = computed(() => live.value?.reduce((n, b) => n + count(b, 'watching'), 0) ?? 0)
onMounted(load)
onUnmounted(() => { gone = true; clearTimeout(timer) })
</script>

<template>
  <div class="page-heading">
    <h1>Slides</h1>
    <p class="muted">Broadcast from a Slidev deck with &lt;LabBroadcast&gt; to a <a href="#/groups">group</a>. The students' labs follow the instructor's slide.</p>
  </div>
  <p v-if="error" class="err" role="alert">{{ error }}</p>
  <p v-if="!enabled" class="err">Slides are off: the server has no deck token (DECK_TOKEN_FILE).</p>
  <p v-if="!live && !error" class="muted" role="status">Loading the slides…</p>
  <p v-else-if="live && !live.length" class="muted">No deck is broadcast now.</p>
  <p v-else-if="live" class="sr-only" role="status">{{ total }} students watch</p>

  <section v-for="b in live ?? []" :key="b.id" :aria-label="b.deck">
    <header>
      <h2>{{ b.deck }}</h2>
      <span class="tag ok">Live</span>
      <span class="grow"></span>
      <button type="button" class="live" @click="stop(b)">Stop broadcast</button>
    </header>
    <p class="muted">{{ b.group }} · since <time :datetime="b.started">{{ at(b.started) }}</time> ({{ span(b.started, undefined, now) }}) · slide {{ b.page }}<template v-if="b.clicks">, click {{ b.clicks }}</template></p>
    <div class="cards">
      <div class="card"><div class="num">{{ count(b, 'watching') }}</div><div class="label">Watching</div></div>
      <div class="card"><div class="num">{{ count(b, 'online') }}</div><div class="label">Lab open, no slides</div></div>
      <div class="card"><div class="num">{{ count(b, 'offline') }}</div><div class="label">Offline</div></div>
      <div class="card"><div class="num">{{ b.peak }}</div><div class="label">Most at once</div></div>
    </div>
    <table v-if="b.students.length">
      <thead><tr><th scope="col">Student</th><th scope="col">State</th><th scope="col">Since</th></tr></thead>
      <tbody>
        <tr v-for="s in b.students" :key="s.email">
          <td><a :href="studentHref(s.email)">{{ s.name || s.email }}</a><span v-if="s.name" class="muted"> · {{ s.email }}</span></td>
          <td><span class="dot" :class="dot[s.state]" aria-hidden="true"></span>{{ label[s.state] }}</td>
          <td>{{ s.since ? ago(s.since, now) : '—' }}</td>
        </tr>
      </tbody>
    </table>
    <p v-else class="muted">No student of the group has the lab open.</p>
  </section>

  <template v-if="ended.length">
    <h2 class="history-heading">Ended</h2>
    <table>
      <thead><tr><th scope="col">Deck</th><th scope="col">Group</th><th scope="col">Started</th><th scope="col">Length</th><th scope="col">Most watching</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>
        <tr v-for="b in ended" :key="b.id">
          <td>{{ b.deck }}</td>
          <td>{{ b.group }}</td>
          <td><time :datetime="b.started">{{ at(b.started) }}</time></td>
          <td>{{ span(b.started, b.ended) }}</td>
          <td>{{ b.peak }}</td>
          <td><button type="button" @click="remove(b)">Delete</button></td>
        </tr>
      </tbody>
    </table>
  </template>
</template>

<style scoped>
h2 { font-size: 22px; overflow-wrap: anywhere; }
header { margin-bottom: 4px; }
section { margin-bottom: 32px; }
section > p { margin: 0 0 12px; }
.cards { margin-bottom: 16px; }
.history-heading { margin-top: 16px; }
</style>
