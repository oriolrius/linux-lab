// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The deck as a student gets it: the build of a broadcast (node/server.ts slidevBuild), framed by
// the student's Linux Lab (web/src/components/Slides.tsx) with ?linuxlab=follow. It follows the
// instructor's slide and click, which come by postMessage from the lab, and nothing else moves it.
// The lab also sends the deck's polls for this student: LabPoll shows the one with its key, takes
// the student's answer and gives it to the lab, which sends it (toLab).
import { ref } from 'vue'

/** This page is a broadcast in a student's lab. */
export const follow = !import.meta.env.DEV && typeof window !== 'undefined' && window.parent !== window
  && new URLSearchParams(location.search).get('linuxlab') === 'follow'

export interface At { page: number; clicks: number }

/** A poll of this deck as the student's lab has it (web/src/polls.ts PollEntry). */
export interface FramePoll {
  id: number
  key: string
  /** How many answers the poll has: a slide with other answers does not take it. */
  answers: number
  multiple: boolean
  /** open: waits for the student; sending; sent; missed: it closed before an answer. */
  state: 'open' | 'sending' | 'sent' | 'missed'
  chosen: number[]
  closed: boolean
  correct: number[]
  error?: string
}

/** The polls of the deck that the lab sent last. */
export const framePolls = ref<FramePoll[]>([])

const ints = (v: unknown): number[] => (Array.isArray(v) ? v.filter(n => Number.isInteger(n) && n >= 0) : [])

function poll(v: any): FramePoll | null {
  if (!v || !Number.isInteger(v.id) || typeof v.key !== 'string' || !Number.isInteger(v.answers)) return null
  const state = ['open', 'sending', 'sent', 'missed'].includes(v.state) ? v.state : 'open'
  return {
    id: v.id, key: v.key, answers: v.answers, multiple: !!v.multiple, state, chosen: ints(v.chosen), closed: !!v.closed,
    correct: ints(v.correct), error: typeof v.error === 'string' ? v.error : undefined,
  }
}

/** A message of the lab: the instructor's slide and click, or the deck's polls. */
export function fromLab(e: MessageEvent): { at?: At; polls?: FramePoll[] } | null {
  const d = e.data
  if (e.source !== window.parent || e.origin !== location.origin || d?.target !== 'linuxlab') return null
  if (Array.isArray(d.polls)) return { polls: d.polls.map(poll).filter((p: FramePoll | null): p is FramePoll => !!p) }
  return Number.isInteger(d.page) && d.page >= 1 ? { at: { page: d.page, clicks: Number.isInteger(d.clicks) && d.clicks >= 0 ? d.clicks : 0 } } : null
}

/** Where the deck is: the slide (from 1), its click and clicks, the number of slides, the slides' titles. */
export interface Shown { page: number; clicks: number; clicksTotal: number; total: number; titles: string[] }

/** A message to the lab: ready (with what this addon does), an answer, a poll that shows, or where the deck is. */
export function toLab(m: { ready: true; polls: true } | { answer: { id: number; chosen: number[] } } | { pollSeen: number } | { shown: Shown }): void {
  if (follow) window.parent.postMessage({ target: 'linuxlab', ...m }, location.origin)
}
