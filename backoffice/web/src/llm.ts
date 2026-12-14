// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The students' LiteLLM usage (backoffice codewhale.go, GET /api/llm), for the LLM page and the student page.
import { ref } from 'vue'

export interface LLMUsage {
  requests: number; failed: number; promptTokens: number; completionTokens: number; cacheReadTokens: number; tokens: number; spend: number
}
export interface LLMDay extends LLMUsage { date: string }
export interface LLMStudent {
  email: string; alias?: string; created?: string; active: boolean; lastDay?: string
  usage: LLMUsage; models: Record<string, LLMUsage>; days: LLMDay[]
}
export interface LLMReport {
  enabled: boolean; from?: string; to?: string; total: LLMUsage; days: LLMDay[]; students: LLMStudent[]; error?: string
}

const nf = new Intl.NumberFormat('en-GB')
const cf = new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 1 })
export const count = (n?: number) => (n === undefined ? '—' : nf.format(n))
export const tokens = (n?: number) => (n === undefined ? '—' : n < 10000 ? nf.format(n) : cf.format(n))
export const usd = (n?: number) => (n === undefined ? '—' : `$${n.toFixed(n && n < 1 ? 4 : 2)}`)

/** Loads the report of the last `days` days into `data` (error text into `error`). */
export function useLLM(days: () => number) {
  const data = ref<LLMReport | null>(null)
  const error = ref('')
  async function load(signal?: AbortSignal) {
    try {
      const r = await fetch(`/api/llm?days=${days()}`, { cache: 'no-store', credentials: 'same-origin', signal })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      data.value = await r.json()
      error.value = data.value?.error ?? ''
    } catch (e) {
      if (!signal?.aborted) error.value = e instanceof Error ? e.message : String(e)
    }
  }
  return { data, error, load }
}

/** Revokes the student's key; the student's next boot makes a new one. */
export async function revokeKey(email: string): Promise<void> {
  const r = await fetch(`/api/llm/keys/${encodeURIComponent(email)}`, { method: 'DELETE', credentials: 'same-origin' })
  if (!r.ok && r.status !== 404) throw new Error(`HTTP ${r.status}`)
}
