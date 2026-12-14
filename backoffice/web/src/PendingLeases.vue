<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<!-- Lease requests waiting for review, with Approve and Deny (ISB POST /leases/{id}/review). -->
<script setup lang="ts">
import { ref } from 'vue'
import type { LeaseView } from './types'
import { money, post } from './aws'
import { ago, at, studentHref } from './fmt'

defineProps<{ leases: LeaseView[]; showStudent?: boolean }>()
const emit = defineEmits<{ changed: [] }>()
const busy = ref<Record<string, string>>({})
const message = ref('')
const failed = ref(false)

async function review(l: LeaseView, action: 'Approve' | 'Deny') {
  const who = l.name || l.email
  if (!confirm(`${action} the lease request of ${who} for "${l.template}"?`)) return
  busy.value = { ...busy.value, [l.leaseId]: action }
  message.value = ''
  try {
    await post('/api/aws/leases/review', { leaseId: l.leaseId, action })
    failed.value = false
    message.value = `${action === 'Approve' ? 'Approved' : 'Denied'}: ${who}, ${l.template}.` +
      (action === 'Approve' ? ' ISB gives the account in a few minutes; the backoffice then looks for your access to it.' : '')
    emit('changed')
  } catch (e) {
    failed.value = true
    message.value = `${action} failed: ${(e as Error).message}`
  } finally {
    const { [l.leaseId]: _, ...rest } = busy.value
    busy.value = rest
  }
}
</script>

<template>
  <p v-if="message" :class="failed ? 'err' : 'ok-msg'" role="status">{{ message }}</p>
  <p v-if="!leases.length" class="muted">No lease requests wait for review.</p>
  <div v-else class="table-wrap">
    <table aria-label="Lease requests waiting for review">
      <thead><tr><th v-if="showStudent">Student</th><th>Lease template</th><th>Budget</th><th>Duration</th><th>Requested</th><th>Comments</th><th><span class="sr-only">Actions</span></th></tr></thead>
      <tbody>
        <tr v-for="l in leases" :key="l.leaseId">
          <td v-if="showStudent" class="identity">
            <a v-if="l.workshop" :href="studentHref(l.email)">{{ l.name || l.email }}</a>
            <span v-else>{{ l.name || l.email }}</span>
            <small v-if="l.name" class="muted">{{ l.email }}</small>
            <small v-if="l.workshop" class="tag">Workshop student</small>
          </td>
          <td>{{ l.template }} <small v-if="l.templateMine" class="tag">Your template</small></td>
          <td>{{ money(l.maxSpend) }}</td>
          <td>{{ l.hours ? `${Math.round(l.hours / 24)} days` : '—' }}</td>
          <td><time :datetime="l.created" :title="at(l.created)">{{ ago(l.created) }}</time></td>
          <td class="comments">{{ l.comments || '—' }}</td>
          <td class="actions">
            <button type="button" class="live" :disabled="!!busy[l.leaseId]" @click="review(l, 'Approve')">{{ busy[l.leaseId] === 'Approve' ? 'Approving…' : 'Approve' }}</button>
            <button type="button" :disabled="!!busy[l.leaseId]" @click="review(l, 'Deny')">{{ busy[l.leaseId] === 'Deny' ? 'Denying…' : 'Deny' }}</button>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.table-wrap { overflow-x: auto; }
.identity a, .identity span, .identity small { display: block; overflow-wrap: anywhere; }
.comments { max-width: 18rem; overflow-wrap: anywhere; }
.actions { white-space: nowrap; }
.actions button + button { margin-left: 6px; }
.ok-msg { color: var(--ok); }
</style>
