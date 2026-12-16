<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- One poll with its totals and a bar for each answer. The answers are anonymous. -->
<script setup lang="ts">
import type { Poll } from './types'
import { at } from './fmt'

const props = defineProps<{ poll: Poll; heading?: 'h2' | 'h3'; deck?: boolean }>()
const emit = defineEmits<{ close: []; remove: [] }>()
const share = (i: number) => (props.poll.answered ? Math.round((props.poll.counts[i]! / props.poll.answered) * 100) : 0)
</script>

<template>
  <section class="poll" :aria-label="poll.question">
    <header>
      <component :is="heading ?? 'h2'">{{ poll.question }}</component>
      <span class="tag" :class="{ ok: !poll.closed }">{{ poll.closed ? 'Closed' : 'Open' }}</span>
      <span class="grow"></span>
      <button v-if="!poll.closed" type="button" class="live" @click="emit('close')">Close poll</button>
      <slot />
    </header>
    <p class="muted">{{ poll.group }}<template v-if="deck !== false"> · {{ poll.deck }}</template> · <time :datetime="poll.opened">{{ at(poll.opened) }}</time><template v-if="poll.multiple"> · several answers</template></p>
    <p class="totals"><b class="num">{{ poll.answered }}</b> answered of <b>{{ poll.sent }}</b> who got it</p>
    <ul>
      <li v-for="(a, i) in poll.answers" :key="i">
        <span class="bar" :style="{ width: `${share(i)}%` }" aria-hidden="true"></span>
        <span class="text">{{ a.text }} <span v-if="poll.correct.includes(i)" class="tag ok">Correct</span></span>
        <span class="n">{{ share(i) }}% ({{ poll.counts[i] }})</span>
      </li>
    </ul>
  </section>
</template>

<style scoped>
h2 { font-size: 22px; overflow-wrap: anywhere; }
h3 { font-size: 18px; overflow-wrap: anywhere; }
header { margin-bottom: 4px; }
p { margin: 0 0 8px; }
.totals { margin-bottom: 12px; }
ul { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
li { position: relative; display: flex; justify-content: space-between; gap: 16px; padding: 8px 12px; border: 1px solid var(--line); }
.bar { position: absolute; inset: 0 auto 0 0; background: var(--brand-accent-soft); transition: width .4s ease-out; }
.text, .n { position: relative; overflow-wrap: anywhere; }
.n { flex: none; font-variant-numeric: tabular-nums; font-weight: 600; }
</style>
