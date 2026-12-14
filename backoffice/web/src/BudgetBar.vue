<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<script setup lang="ts">
import { computed } from 'vue'
import { level, money } from './aws'

const props = defineProps<{ cost: number; max: number }>()
const share = computed(() => (props.max > 0 ? props.cost / props.max : NaN))
const tone = computed(() => level(share.value))
</script>

<template>
  <div class="budget" :class="tone">
    <span class="budget-text"><strong>{{ money(cost) }}</strong> <span class="muted">of {{ money(max) }}</span></span>
    <span v-if="Number.isFinite(share)" class="budget-track" role="meter" :aria-valuenow="Math.round(share * 100)" aria-valuemin="0" aria-valuemax="100"
      :aria-label="`${Math.round(share * 100)}% of the budget spent`">
      <span class="budget-fill" :style="{ width: Math.min(100, share * 100) + '%' }"></span>
    </span>
    <small v-if="Number.isFinite(share)" class="budget-pct">{{ Math.round(share * 100) }}%</small>
  </div>
</template>

<style scoped>
.budget { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 4px 8px; min-width: 9rem; }
.budget-text { grid-column: 1 / -1; white-space: nowrap; }
.budget-track { height: 6px; background: var(--soft); border: 1px solid var(--line); overflow: hidden; }
.budget-fill { display: block; height: 100%; background: var(--ok); }
.warn .budget-fill { background: var(--warn); }
.bad .budget-fill { background: var(--bad); }
.bad .budget-pct, .bad strong { color: var(--bad); }
.budget-pct { font-variant-numeric: tabular-nums; color: var(--muted); }
</style>
