<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- The class now (presentations.go): each live presentation with its slides and who watches
     them, its polls, and the attendance session open for its group. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { Broadcast, LivePresentation, Poll } from './types'
import { at, span } from './fmt'
import PollResult from './PollResult.vue'
import SlideAudience from './SlideAudience.vue'
import SlidePreview from './SlidePreview.vue'
import ClassAttendance from './ClassAttendance.vue'

const live = ref<LivePresentation[] | null>(null)
const enabled = ref(true)
const error = ref('')
const now = ref(Date.now())
let timer: number | undefined
let gone = false

async function load() {
  clearTimeout(timer)
  try {
    const r = await fetch('/api/class/now', { cache: 'no-store' })
    if (!r.ok) throw new Error()
    const d = await r.json()
    live.value = d.live
    enabled.value = d.enabled
    error.value = ''
  } catch {
    error.value = live.value ? 'The class could not refresh. Showing the last update.' : 'The class could not load.'
  }
  now.value = Date.now()
  // An open poll or live slides: each second, so the preview follows the instructor.
  const busy = live.value?.some(p => p.broadcast || p.polls.some(q => !q.closed))
  if (!gone) timer = window.setTimeout(load, busy ? 1000 : live.value?.length ? 2000 : 5000)
}
async function act(method: string, path: string) {
  const r = await fetch(path, { method }).catch(() => null)
  await load()
  if (!r?.ok) error.value = 'The change was not saved.'
}
const stop = (b: Broadcast) => { if (confirm(`Stop the slides of “${b.deck}”? They close in the students' labs.`)) void act('POST', `/api/slides/${b.id}/stop`) }
const close = (p: Poll) => act('POST', `/api/polls/${p.id}/close`)
const watching = computed(() => live.value?.reduce((n, p) => n + (p.broadcast?.students.filter(s => s.state === 'watching').length ?? 0), 0) ?? 0)
onMounted(load)
onUnmounted(() => { gone = true; clearTimeout(timer) })
</script>

<template>
  <div class="page-heading">
    <h1>Now</h1>
    <p class="muted">The decks that show slides or have an open poll now. Start them from the Slidev deck: the button in its navigation bar.</p>
  </div>
  <p v-if="error" class="err" role="alert">{{ error }}</p>
  <p v-if="!enabled" class="err">Slides and polls are off: the server has no deck token (DECK_TOKEN_FILE).</p>
  <p v-if="!live && !error" class="muted" role="status">Loading the class…</p>
  <p v-else-if="live && !live.length" class="muted">No deck is live now. The <a href="#/presentations">presentations</a> show the past ones.</p>
  <p v-else-if="live" class="sr-only" role="status">{{ watching }} students watch the slides</p>

  <section v-for="p in live ?? []" :key="p.id" class="presentation" :aria-label="p.deck">
    <header>
      <h2>{{ p.deck }}</h2>
      <span class="tag ok">Live</span>
    </header>
    <p class="muted">{{ p.group }} · since <time :datetime="p.started">{{ at(p.started) }}</time> ({{ span(p.started, undefined, now) }})</p>

    <ClassAttendance v-if="p.attendance.length" :sessions="p.attendance" />

    <template v-if="p.broadcast">
      <header>
        <h3>Slides</h3>
        <span class="grow"></span>
        <button type="button" class="live" @click="stop(p.broadcast)">Stop slides</button>
      </header>
      <SlidePreview :broadcast="p.broadcast" />
      <SlideAudience :broadcast="p.broadcast" :now="now" />
    </template>
    <p v-else class="muted">The slides do not show now.</p>

    <template v-if="p.polls.length">
      <h3 class="polls-heading">Polls</h3>
      <PollResult v-for="q in p.polls" :key="q.id" :poll="q" heading="h3" :deck="false" @close="close(q)" />
    </template>
  </section>
</template>

<style scoped>
h2 { font-size: 22px; overflow-wrap: anywhere; }
h3 { font-size: 18px; }
header { margin-bottom: 4px; }
.presentation { margin-bottom: 40px; }
.presentation > p { margin: 0 0 12px; }
.polls-heading { margin: 20px 0 8px; }
</style>
