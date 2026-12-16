<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- On every slide of the instructor's browser while the deck is broadcast (client/CastPanel.vue):
     a small LIVE badge, with how many students watch. Nothing elsewhere, nothing in a build. -->
<script setup lang="ts">
import { useNav } from '@slidev/client'
import { computed, ref } from 'vue'
import { live, size, useLab } from './client/lab'

const { isPrintMode } = useNav()
const e = useLab('', ref(live))
const b = computed(() => e.state?.control && e.state.broadcast?.phase === 'live' ? e.state.broadcast : null)
</script>

<template>
  <div v-if="live && !isPrintMode && b" class="lab-badge" :style="{ '--lab-size': size }" role="status" :title="`Broadcast to ${b.group}: ${b.watching ?? '?'} watching of ${b.online ?? '?'} online`">
    <i aria-hidden="true" /> LIVE · {{ b.watching ?? '?' }}
  </div>
</template>

<style scoped>
.lab-badge {
  position: absolute; top: .6em; right: .8em; z-index: 100; display: inline-flex; align-items: center; gap: .4em;
  padding: .15em .6em; font-size: calc(var(--lab-size) * .6); font-weight: 700; letter-spacing: .04em; line-height: 1.4;
  color: #fff; background: rgb(0 0 0 / .55); border-radius: 1em; pointer-events: none;
}
.lab-badge i { width: .6em; height: .6em; border-radius: 50%; background: #e53935; }
</style>
