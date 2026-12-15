<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- The polls that the decks launched: totals only, the backoffice does not know who answered what. -->
<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import type { Poll } from './types'
import { at } from './fmt'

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
const share = (p: Poll, i: number) => (p.answered ? Math.round((p.counts[i]! / p.answered) * 100) : 0)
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
  <section v-for="p in polls ?? []" :key="p.id" :aria-label="p.question">
    <header>
      <h2>{{ p.question }}</h2>
      <span class="tag" :class="{ ok: !p.closed }">{{ p.closed ? 'Closed' : 'Open' }}</span>
      <span class="grow"></span>
      <button v-if="!p.closed" type="button" class="live" @click="close(p)">Close poll</button>
      <button v-else type="button" @click="remove(p)">Delete</button>
    </header>
    <p class="muted">{{ p.group }} · {{ p.deck }} · <time :datetime="p.opened">{{ at(p.opened) }}</time><template v-if="p.multiple"> · several answers</template></p>
    <p class="totals"><b class="num">{{ p.answered }}</b> answered of <b>{{ p.sent }}</b> who got it</p>
    <ul>
      <li v-for="(a, i) in p.answers" :key="i">
        <span class="bar" :style="{ width: `${share(p, i)}%` }" aria-hidden="true"></span>
        <span class="text">{{ a.text }} <span v-if="p.correct.includes(i)" class="tag ok">Correct</span></span>
        <span class="n">{{ share(p, i) }}% ({{ p.counts[i] }})</span>
      </li>
    </ul>
  </section>
</template>

<style scoped>
h2 { font-size: 22px; overflow-wrap: anywhere; }
header { margin-bottom: 4px; }
p { margin: 0 0 8px; }
.totals { margin-bottom: 12px; }
ul { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
li { position: relative; display: flex; justify-content: space-between; gap: 16px; padding: 8px 12px; border: 1px solid var(--line); }
.bar { position: absolute; inset: 0 auto 0 0; background: var(--brand-accent-soft); transition: width .4s ease-out; }
.text, .n { position: relative; overflow-wrap: anywhere; }
.n { flex: none; font-variant-numeric: tabular-nums; font-weight: 600; }
</style>
