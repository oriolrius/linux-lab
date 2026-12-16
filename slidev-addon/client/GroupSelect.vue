<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- The deck's group: one choice for its slides and all its polls (node/server.ts). -->
<script setup lang="ts">
import { computed, ref } from 'vue'
import { lab, type Entry } from './lab'

/** inline: the parent shows the state's error itself. */
const props = defineProps<{ e: Entry; inline?: boolean; disabled?: boolean }>()
const error = ref('')
const groups = computed(() => props.e.state?.groups ?? [])
async function choose(ev: Event) {
  const id = Number((ev.target as HTMLSelectElement).value)
  error.value = ''
  try { await lab('group', { id }) } catch (x) { error.value = (x as Error).message }
}
</script>

<template>
  <span class="lab-group" @click.stop @keydown.stop>
    <label>
      Group
      <select :value="e.state?.group?.id ?? ''" :disabled="disabled" @change="choose">
        <option value="" disabled>Choose a group…</option>
        <option v-for="g in groups" :key="g.id" :value="g.id">{{ g.name }} ({{ g.online }}{{ g.id ? ` of ${g.students}` : '' }} online)</option>
      </select>
    </label>
    <span v-if="error || (!props.inline && (e.failed || e.state?.error))" role="alert">{{ error || e.failed || e.state?.error }}</span>
  </span>
</template>

<style scoped>
.lab-group { display: inline-flex; flex-wrap: wrap; align-items: center; gap: .6em; }
.lab-group label { display: inline-flex; align-items: center; gap: .5em; }
.lab-group select {
  font: inherit; color: inherit; background: transparent; padding: .3em .6em; max-width: 100%;
  border: 1px solid color-mix(in srgb, currentColor 40%, transparent); border-radius: .3em;
}
.lab-group option { color: #161616; background: #fff; }
</style>
