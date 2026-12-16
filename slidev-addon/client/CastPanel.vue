<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- The broadcast of the deck to the students' Linux Lab: the group, then Show slides. The deck is
     built (slidev build, without the speaker notes) and opens in the Web window of each student
     of the group, on this slide; then it follows the instructor's slides and clicks, and the
     students cannot move it. Update uploads a new build, with the deck's edits. The navigation
     bar has it (custom-nav-controls.vue), and a slide can show it (LabBroadcast). -->
<script setup lang="ts">
import { useNav } from '@slidev/client'
import { computed, ref } from 'vue'
import { lab, type Entry } from './lab'
import GroupSelect from './GroupSelect.vue'

const props = defineProps<{ e: Entry }>()
const { currentSlideNo, clicks } = useNav()
const busy = ref(false)
const error = ref('')
const b = computed(() => props.e.state?.broadcast ?? null)
const working = computed(() => b.value?.phase === 'building' || b.value?.phase === 'uploading')
const onAir = computed(() => b.value?.phase === 'live')

async function act(what: 'broadcast' | 'stop') {
  busy.value = true
  error.value = ''
  try { await lab(what, { page: currentSlideNo.value, clicks: clicks.value }) } catch (x) { error.value = (x as Error).message } finally { busy.value = false }
}
</script>

<template>
  <div class="lab-cast" @click.stop @keydown.stop>
    <span v-if="onAir" class="lab-cast__live" role="status">
      <i aria-hidden="true" /> Live to <b>{{ b!.group }}</b> · {{ b!.watching ?? '?' }} watching of {{ b!.online ?? '?' }} online · slide {{ b!.page }}
    </span>
    <span v-else-if="working" role="status">{{ b!.phase === 'building' ? 'Building the deck…' : 'Uploading it…' }}</span>
    <GroupSelect v-if="!working && !onAir" :e="e" inline />
    <button type="button" :disabled="busy || working || (!e.state?.group && !onAir)" @click="act('broadcast')">
      {{ onAir ? 'Update (new build)' : 'Show slides' }}
    </button>
    <button v-if="b" type="button" :disabled="busy" @click="act('stop')">
      {{ onAir ? 'Stop' : b.phase === 'failed' ? 'Clear' : 'Cancel' }}
    </button>
    <span v-if="error || b?.error || e.failed || e.state?.error" role="alert" class="lab-cast__error">{{ error || b?.error || e.failed || e.state?.error }}</span>
  </div>
</template>

<style scoped>
.lab-cast { --lab: var(--slidev-theme-primary, #ff6600); display: flex; flex-wrap: wrap; align-items: center; gap: .5em 1em; line-height: 1.3; }
.lab-cast__live { display: inline-flex; align-items: center; gap: .45em; }
.lab-cast__live i { width: .7em; height: .7em; border-radius: 50%; background: #e53935; animation: lab-cast-pulse 1.6s infinite; }
.lab-cast__error { color: #c62828; }
.lab-cast button {
  font: inherit; font-weight: 600; padding: .35em 1em; cursor: pointer;
  color: inherit; background: color-mix(in srgb, var(--lab) 18%, transparent); border: 1px solid var(--lab); border-radius: .3em;
}
.lab-cast button:hover:not(:disabled) { background: color-mix(in srgb, var(--lab) 35%, transparent); }
.lab-cast button:disabled { opacity: .45; cursor: default; }
@keyframes lab-cast-pulse { 50% { opacity: .35 } }
</style>
