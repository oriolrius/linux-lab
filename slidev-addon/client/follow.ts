// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The deck as a student gets it: the build of a broadcast (node/server.ts slidevBuild), framed by
// the student's Linux Lab (web/src/components/Slides.tsx) with ?linuxlab=follow. It follows the
// instructor's slide and click, which come by postMessage from the lab, and nothing else moves it.

/** This page is a broadcast in a student's lab. */
export const follow = !import.meta.env.DEV && typeof window !== 'undefined' && window.parent !== window
  && new URLSearchParams(location.search).get('linuxlab') === 'follow'

export interface At { page: number; clicks: number }

/** A message of the lab: the instructor's slide and click. */
export function fromLab(e: MessageEvent): At | null {
  const d = e.data
  if (e.source !== window.parent || e.origin !== location.origin || d?.target !== 'linuxlab') return null
  return Number.isInteger(d.page) && d.page >= 1 ? { page: d.page, clicks: Number.isInteger(d.clicks) && d.clicks >= 0 ? d.clicks : 0 } : null
}
