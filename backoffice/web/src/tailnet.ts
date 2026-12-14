// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The tailnet as the backoffice gives it (GET /api/tailnet, backoffice tailnet.go).
import { ref } from 'vue'

export interface TailnetNode {
  id: string; name: string; host: string; ipv4: string; ipv6: string; online: boolean
  lastSeen?: string; createdAt?: string; tags?: string[]; user: string; email: string
  expiry?: string; register?: string; approved?: string[]; available?: string[]
  keyId?: string; keyAt?: string; keyUntil?: string
}
export interface TailnetStudent { email: string; host: string; keys: number; lastKey?: string; savedAt?: string }
export interface TailnetData {
  enabled: boolean; nodes?: TailnetNode[]; students?: TailnetStudent[]; error?: string
  tag?: string; url?: string; domain?: string; keyTTL?: number; keysPerHour?: number
}

export function useTailnet() {
  const data = ref<TailnetData | null>(null)
  const error = ref('')
  async function load(signal?: AbortSignal) {
    try {
      const r = await fetch('/api/tailnet', { cache: 'no-store', credentials: 'same-origin', signal })
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      data.value = await r.json()
      error.value = data.value?.error ?? ''
    } catch (e) {
      if (!signal?.aborted) error.value = e instanceof Error ? e.message : String(e)
    }
  }
  return { data, error, load }
}

/** The node's MagicDNS name. */
export const fqdn = (n: { name: string }, domain?: string) => (domain ? `${n.name}.${domain}` : n.name)
