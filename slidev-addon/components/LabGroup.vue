<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- The group that gets the deck's polls: one choice for all of them. LabPoll has it
     among its controls; a slide can show it alone, for example the first one. -->
<script setup lang="ts">
import { useIsSlideActive, useNav } from '@slidev/client'
import { computed, ref } from 'vue'
import { lab, live, size, useLab } from '../client/lab'

/** inline: in a LabPoll, which shows the state's error itself. */
const props = defineProps<{ inline?: boolean }>()

const { isPrintMode } = useNav()
const active = useIsSlideActive()
const e = useLab('', active)
const error = ref('')
const groups = computed(() => e.state?.groups ?? [])
async function choose(ev: Event) {
  const id = Number((ev.target as HTMLSelectElement).value)
  error.value = ''
  try { await lab('group', { id }) } catch (x) { error.value = (x as Error).message }
}
</script>

<template>
  <span v-if="live && !isPrintMode && e.state?.control" class="lab-group" :style="{ '--lab-size': size }" @click.stop @keydown.stop>
    <label>
      Group
      <select :value="e.state.group?.id ?? ''" @change="choose">
        <option value="" disabled>Choose a group…</option>
        <option v-for="g in groups" :key="g.id" :value="g.id">{{ g.name }} ({{ g.online }}{{ g.id ? ` of ${g.students}` : '' }} online)</option>
      </select>
    </label>
    <span v-if="error || (!props.inline && (e.failed || e.state.error))" role="alert">{{ error || e.failed || e.state.error }}</span>
  </span>
</template>

<style scoped>
.lab-group { display: inline-flex; align-items: center; gap: .6em; font-size: calc(var(--lab-size) * .75); line-height: 1.3; }
.lab-group label { display: inline-flex; align-items: center; gap: .5em; }
.lab-group select {
  font: inherit; color: inherit; background: transparent; padding: .3em .6em;
  border: 1px solid color-mix(in srgb, currentColor 40%, transparent); border-radius: .3em;
}
.lab-group option { color: #161616; background: #fff; }
</style>
