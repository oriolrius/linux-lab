<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- The attendance sessions shown with a presentation: their counts, and a link to each. -->
<script setup lang="ts">
import type { ClassAttendance } from './types'

defineProps<{ sessions: ClassAttendance[] }>()
const states = [['present', 'present'], ['late', 'late'], ['absent', 'absent'], ['excused', 'excused']] as const
</script>

<template>
  <ul class="attendance">
    <li v-for="a in sessions" :key="a.id">
      <a :href="`#/attendance/${a.id}`">{{ a.name }}</a>:
      <template v-for="([k, l], i) in states" :key="k"><template v-if="i">, </template><b class="num">{{ a.counts?.[k] ?? 0 }}</b> {{ l }}</template>
    </li>
  </ul>
</template>

<style scoped>
.attendance { margin: 0 0 12px; padding-left: 20px; }
</style>
