<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- The polls that the decks launched: totals only, the backoffice does not know who answered what. -->
<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import type { Poll } from './types'
import PollResult from './PollResult.vue'

const polls = ref<Poll[] | null>(null)
const enabled = ref(true)
const error = ref('')
let timer: number | undefined
let gone = false

async function load() {
  clearTimeout(timer)
  try {
    const r = await fetch('/api/polls', { cache: 'no-store' })
    if (!r.ok) throw new Error()
    const d = await r.json()
    polls.value = d.polls
    enabled.value = d.enabled
    error.value = ''
  } catch {
    error.value = polls.value ? 'The polls could not refresh. Showing the last update.' : 'The polls could not load.'
  }
  if (!gone) timer = window.setTimeout(load, polls.value?.some(p => !p.closed) ? 1000 : 4000)
}
async function act(method: string, path: string) {
  const r = await fetch(path, { method }).catch(() => null)
  await load()
  if (!r?.ok) error.value = 'The change was not saved.'
}
const close = (p: Poll) => act('POST', `/api/polls/${p.id}/close`)
const remove = (p: Poll) => { if (confirm(`Delete this poll and its result?\n\n${p.question}`)) void act('DELETE', `/api/polls/${p.id}`) }
onMounted(load)
onUnmounted(() => { gone = true; clearTimeout(timer) })
</script>

<template>
  <div class="page-heading">
    <h1>Polls</h1>
    <p class="muted">Launched from a Slidev deck to a <a href="#/groups">group</a>. The answers are anonymous.</p>
  </div>
  <p v-if="error" class="err" role="alert">{{ error }}</p>
  <p v-if="!enabled" class="err">Polls are off: the server has no deck token (DECK_TOKEN_FILE).</p>
  <p v-if="!polls && !error" class="muted" role="status">Loading polls…</p>
  <p v-else-if="polls && !polls.length" class="muted">No polls yet. Launch one from a slide with &lt;LabPoll&gt;.</p>
  <PollResult v-for="p in polls ?? []" :key="p.id" :poll="p" @close="close(p)">
    <button v-if="p.closed" type="button" @click="remove(p)">Delete</button>
  </PollResult>
</template>
