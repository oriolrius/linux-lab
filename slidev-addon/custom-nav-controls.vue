<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- A button in Slidev's navigation bar, in the instructor's browser only (the control link):
     it opens the deck's Linux Lab controls (client/CastPanel.vue): the group, show the slides,
     update, stop. It shows a red dot and how many students watch while the slides are live.
     The panel has Slidev's z-menu class, so the bar stays while it is open. -->
<script setup lang="ts">
import { useNav } from '@slidev/client'
import { computed, onBeforeUnmount, ref } from 'vue'
import { live, useLab } from './client/lab'
import CastPanel from './client/CastPanel.vue'

const { isPrintMode } = useNav()
const e = useLab('', ref(live))
const open = ref(false)
const el = ref<HTMLElement>()
const outside = (ev: PointerEvent) => { if (!el.value?.contains(ev.target as Node)) open.value = false }
addEventListener('pointerdown', outside, true)
onBeforeUnmount(() => removeEventListener('pointerdown', outside, true))
const b = computed(() => e.state?.broadcast ?? null)
const title = computed(() => b.value?.phase === 'live' ? `Linux Lab: live to ${b.value.group}, ${b.value.watching ?? '?'} watching` : 'Linux Lab: show the slides to a group')
</script>

<template>
  <div v-if="live && !isPrintMode && e.state?.control" ref="el" class="lab-nav">
    <button type="button" class="slidev-icon-btn lab-nav__btn" :title="title" :aria-expanded="open" @click="open = !open">
      <span class="sr-only">{{ title }}</span>
      <svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path fill="currentColor" d="M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-6v2h3v2H7v-2h3v-2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm0 2v9h16V6H4Z" /></svg>
      <span v-if="b?.phase === 'live'" class="lab-nav__live" aria-hidden="true"><i />{{ b.watching ?? '' }}</span>
    </button>
    <div v-if="open" class="lab-nav__panel z-menu" @keydown.stop>
      <div class="lab-nav__head">Linux Lab</div>
      <CastPanel :e="e" />
    </div>
  </div>
</template>

<style scoped>
.lab-nav { position: relative; display: flex; }
.lab-nav__btn { display: inline-flex; align-items: center; gap: .25em; }
.lab-nav__live { display: inline-flex; align-items: center; gap: .2em; font-size: .6em; font-weight: 700; }
.lab-nav__live i { width: .7em; height: .7em; border-radius: 50%; background: #e53935; }
.lab-nav__panel {
  position: absolute; bottom: calc(100% + .5rem); left: 0; z-index: 100; width: max-content; max-width: min(30rem, calc(100vw - 1rem));
  padding: .75rem .9rem; font-size: .85rem; text-align: left; color: #1b1b1b;
  background: #fff; border: 1px solid rgb(128 128 128 / .35); border-radius: .4rem; box-shadow: 0 8px 24px rgb(0 0 0 / .25);
}
:global(html.dark) .lab-nav__panel { color: #eee; background: #1b1b1b; }
.lab-nav__head { margin-bottom: .5rem; font-weight: 700; }
</style>
