<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- A student's Codewhale key at LiteLLM and its usage (backoffice codewhale.go), with Revoke. -->
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { at } from './fmt'
import { count, revokeKey, tokens, usd, useLLM } from './llm'

const props = defineProps<{ email: string }>()
const { data, error, load } = useLLM(() => 365)
const request = new AbortController()
const busy = ref(false)
let timer: number | undefined
onMounted(() => {
  load(request.signal)
  timer = window.setInterval(() => load(request.signal), 60000)
})
onUnmounted(() => { clearInterval(timer); request.abort() })

const me = computed(() => data.value?.students.find(s => s.email === props.email.toLowerCase()))
const last7 = computed(() => {
  const since = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10)
  return (me.value?.days ?? []).filter(d => d.date >= since).reduce((n, d) => n + d.tokens, 0)
})

async function revoke() {
  if (!confirm(`Revoke the LiteLLM key of ${props.email}? Codewhale stops working in the student's console until its next boot, which makes a new key.`)) return
  busy.value = true
  try { await revokeKey(props.email); await load(request.signal) } catch (e) { error.value = e instanceof Error ? e.message : String(e) } finally { busy.value = false }
}
</script>

<template>
  <template v-if="data?.enabled">
    <h2>Coding agent (LiteLLM)</h2>
    <section aria-label="Coding agent">
      <p v-if="error" class="err small" role="alert">{{ error }}</p>
      <p v-if="!me" class="muted">No key yet. The student's console makes one at its next boot.</p>
      <template v-else>
        <dl class="profile-facts">
          <div><dt>Key</dt><dd>{{ me.active ? me.alias : 'Revoked' }}<small v-if="me.active" class="muted block">Made {{ at(me.created) }}</small></dd></div>
          <div><dt>Requests (last year)</dt><dd>{{ count(me.usage.requests) }}<small v-if="me.usage.failed" class="err"> ({{ me.usage.failed }} failed)</small></dd></div>
          <div><dt>Tokens (last year)</dt><dd>{{ tokens(me.usage.tokens) }}<small class="muted block">{{ tokens(last7) }} in the last 7 days</small></dd></div>
          <div><dt>Cost</dt><dd>{{ usd(me.usage.spend) }}</dd></div>
          <div><dt>Last day used</dt><dd>{{ me.lastDay || '—' }}</dd></div>
        </dl>
        <p>
          <span v-for="(u, m) in me.models" :key="m" class="tag" :title="`${count(u.requests)} requests`">{{ m }} {{ tokens(u.tokens) }}</span>
        </p>
        <p v-if="me.active"><button type="button" :disabled="busy" @click="revoke">{{ busy ? 'Revoking…' : 'Revoke key' }}</button></p>
      </template>
    </section>
  </template>
</template>
