<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- The students of a live broadcast (slides.go): watching, online without the slides, offline. -->
<script setup lang="ts">
import type { LiveBroadcast, SlideStudent } from './types'
import { ago, studentHref } from './fmt'

const props = defineProps<{ broadcast: LiveBroadcast; now: number }>()
const count = (s: SlideStudent['state']) => props.broadcast.students.filter(x => x.state === s).length
const label = { watching: 'Watching', online: 'Lab open, no slides', offline: 'Offline' } as const
const dot = { watching: 'on', online: 'idle', offline: '' } as const
</script>

<template>
  <div class="cards">
    <div class="card"><div class="num">{{ count('watching') }}</div><div class="label">Watching</div></div>
    <div class="card"><div class="num">{{ count('online') }}</div><div class="label">Lab open, no slides</div></div>
    <div class="card"><div class="num">{{ count('offline') }}</div><div class="label">Offline</div></div>
    <div class="card"><div class="num">{{ broadcast.peak }}</div><div class="label">Most at once</div></div>
  </div>
  <table v-if="broadcast.students.length">
    <thead><tr><th scope="col">Student</th><th scope="col">State</th><th scope="col">Since</th></tr></thead>
    <tbody>
      <tr v-for="s in broadcast.students" :key="s.email">
        <td><a :href="studentHref(s.email)">{{ s.name || s.email }}</a><span v-if="s.name" class="muted"> · {{ s.email }}</span></td>
        <td><span class="dot" :class="dot[s.state]" aria-hidden="true"></span>{{ label[s.state] }}</td>
        <td>{{ s.since ? ago(s.since, now) : '—' }}</td>
      </tr>
    </tbody>
  </table>
  <p v-else class="muted">No student of the group has the lab open.</p>
</template>

<style scoped>
.cards { margin-bottom: 16px; }
</style>
