<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- LLM usage: the students' Codewhale keys at LiteLLM (backoffice codewhale.go), all together and per student. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { studentHref } from './fmt'
import { count, tokens, usd, useLLM } from './llm'
import { brand } from './brand'

const range = ref(30)
const { data, error, load } = useLLM(() => range.value)
const request = new AbortController()
let timer: number | undefined
onMounted(() => {
  load(request.signal)
  timer = window.setInterval(() => load(request.signal), 60000)
})
onUnmounted(() => { clearInterval(timer); request.abort() })
watch(range, () => load(request.signal))

const used = computed(() => data.value?.students.filter(s => s.usage.requests > 0).length ?? 0)
const peak = computed(() => Math.max(1, ...(data.value?.days ?? []).map(d => d.tokens)))
const models = (m: Record<string, { tokens: number; requests: number }>) =>
  Object.entries(m).sort((a, b) => b[1].tokens - a[1].tokens || b[1].requests - a[1].requests)
// The brand pack may name the proxy's host.
const proxy = brand.litellmHost ? `LiteLLM (${brand.litellmHost})` : 'LiteLLM'
</script>

<template>
  <div class="page-heading">
    <h1>LLM usage</h1>
    <p class="muted">The students' Codewhale keys at {{ proxy }}. Each student gets a key at the first boot of the console.</p>
  </div>
  <p v-if="error" class="err" role="alert">{{ error }}</p>
  <p v-if="data && !data.enabled" class="muted">LiteLLM is off in this backoffice (no LITELLM_URL or no LITELLM_MODELS).</p>
  <template v-if="data?.enabled">
    <label class="range">Period
      <select v-model.number="range">
        <option :value="1">Today</option>
        <option :value="7">Last 7 days</option>
        <option :value="30">Last 30 days</option>
        <option :value="90">Last 90 days</option>
        <option :value="365">Last year</option>
      </select>
      <span class="muted small">{{ data.from }} – {{ data.to }} (UTC)</span>
    </label>

    <div class="cards" role="list" aria-label="Totals of all students">
      <div class="card" role="listitem"><div class="num">{{ count(data.total.requests) }}</div><div class="label">Requests</div></div>
      <div class="card" role="listitem"><div class="num">{{ tokens(data.total.tokens) }}</div><div class="label">Tokens ({{ tokens(data.total.promptTokens) }} in, {{ tokens(data.total.completionTokens) }} out)</div></div>
      <div class="card" role="listitem"><div class="num">{{ usd(data.total.spend) }}</div><div class="label">Cost</div></div>
      <div class="card" role="listitem"><div class="num">{{ used }} / {{ data.students.length }}</div><div class="label">Students who used it / with a key</div></div>
      <div class="card" role="listitem"><div class="num" :class="{ err: data.total.failed }">{{ count(data.total.failed) }}</div><div class="label">Failed requests</div></div>
    </div>

    <h2>By day</h2>
    <section aria-label="Usage by day">
      <p v-if="!data.days.length" class="muted">No use in this period.</p>
      <table v-else>
        <thead><tr><th>Day</th><th>Requests</th><th>Tokens</th><th class="grow"></th></tr></thead>
        <tbody><tr v-for="d in [...data.days].reverse()" :key="d.date">
          <td>{{ d.date }}</td><td>{{ count(d.requests) }}</td><td>{{ tokens(d.tokens) }}</td>
          <td><span class="bar" :style="{ width: `${(100 * d.tokens) / peak}%` }"></span></td>
        </tr></tbody>
      </table>
    </section>

    <h2>By student</h2>
    <section aria-label="Usage by student">
      <p v-if="!data.students.length" class="muted">No student has a key yet.</p>
      <div v-else class="table-wrap">
        <table>
          <thead><tr><th>Student</th><th>Requests</th><th>Tokens</th><th>Cost</th><th>Models</th><th>Last day used</th><th>Key</th></tr></thead>
          <tbody><tr v-for="s in data.students" :key="s.email">
            <td><a :href="studentHref(s.email)">{{ s.email }}</a></td>
            <td>{{ count(s.usage.requests) }}<small v-if="s.usage.failed" class="err"> ({{ s.usage.failed }} failed)</small></td>
            <td>{{ tokens(s.usage.tokens) }}</td>
            <td>{{ usd(s.usage.spend) }}</td>
            <td><span v-for="[m, u] in models(s.models)" :key="m" class="tag" :title="`${count(u.requests)} requests`">{{ m }} {{ tokens(u.tokens) }}</span></td>
            <td>{{ s.lastDay || '—' }}</td>
            <td>{{ s.active ? 'Active' : 'Revoked' }}</td>
          </tr></tbody>
        </table>
      </div>
    </section>
  </template>
</template>

<style scoped>
.range { display: flex; gap: 12px; align-items: center; margin-bottom: 16px; }
.bar { display: block; height: 10px; border-radius: 5px; background: var(--brand-primary); min-width: 2px; }
</style>
