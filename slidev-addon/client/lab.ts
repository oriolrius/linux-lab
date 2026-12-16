// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// What the components share: the state of each poll (node/server.ts), read
// each second while its slide shows, and the instructor's calls.
import { slideWidth } from '@slidev/client'
import { computed, getCurrentScope, onScopeDispose, reactive, watch, type Ref } from 'vue'
import type { State } from '../node/server'

export type { Answer, Broadcast, Group, Poll, State } from '../node/server'

const PERIOD = 1000
/** Live polls need the Slidev server: a built deck shows the question only. */
export const live = import.meta.env.DEV

/** The text size, from the deck's canvas: a theme for a 1920 px canvas has other sizes than one for 980 px. */
export const size = computed(() => `${slideWidth.value * 0.018}px`)

export interface Entry { state: State | null; failed: string; users: number; timer?: ReturnType<typeof setTimeout> }
const entries = new Map<string, Entry>()

function entry(key: string): Entry {
  let e = entries.get(key)
  if (!e) entries.set(key, e = reactive({ state: null, failed: '', users: 0 }) as Entry)
  return e
}

async function read(key: string) {
  const e = entry(key)
  try {
    const r = await fetch(`/__linuxlab/state?${new URLSearchParams({ key })}`, { cache: 'no-store', signal: AbortSignal.timeout(15_000) })
    if (!r.ok) throw new Error()
    e.state = await r.json()
    e.failed = ''
  } catch {
    e.failed = 'The Slidev server does not answer'
  }
}

function run(key: string) {
  const e = entry(key)
  clearTimeout(e.timer)
  if (!e.users) return
  void read(key).then(() => {
    clearTimeout(e.timer)
    if (e.users) e.timer = setTimeout(run, PERIOD, key)
  })
}

/** The state of the poll `key` ("" for the group only), read while `active`. */
export function useLab(key: string, active: Ref<boolean>): Entry {
  const e = entry(key)
  if (!live) return e
  let on = false
  const set = (v: boolean) => {
    if (v === on) return
    on = v
    e.users += v ? 1 : -1
    if (v ? e.users === 1 : e.users === 0) run(key)
  }
  watch(active, set, { immediate: true })
  if (getCurrentScope()) onScopeDispose(() => set(false))
  return e
}

/** A call of the instructor; then every slide that shows reads its state again. */
export async function lab(what: 'group' | 'launch' | 'close' | 'broadcast' | 'stop', body: unknown): Promise<void> {
  const r = await fetch(`/__linuxlab/${what}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000),
  })
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `The Slidev server answered ${r.status}`)
  await Promise.all([...entries].filter(([, e]) => e.users).map(([key]) => read(key)))
}
