// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// Hash routes: #/ (live overview), #/students, #/students/<email>, #/groups, #/groups/<id>, #/groups/import[?group=<id>], #/attendance, #/attendance/<id>, #/class (#/slides: the same), #/presentations, #/polls, #/aws, #/aws/<account id>, #/llm, #/tailnet, #/kurento; ?watch=<id> or ?rec=<id> opens the terminal player over any
// of them (&say=1: with the message box ready, for the coding agent's terminal), ?desk=<id> (live) or ?video=<session id>-<clip id> (a recorded clip) the desktop player.
import { ref } from 'vue'

export type PlayerKind = 'watch' | 'rec' | 'desk' | 'video'
export interface Route { path: string[]; watch?: number; rec?: number; desk?: number; video?: string; say?: boolean }

function parse(): Route {
  const h = location.hash.replace(/^#\/?/, '')
  const [p, q] = h.split('?')
  const params = new URLSearchParams(q ?? '')
  const n = (k: string) => (params.get(k) ? Number(params.get(k)) : undefined)
  return { path: p.split('/').filter(Boolean).map(decodeURIComponent), watch: n('watch'), rec: n('rec'), desk: n('desk'), video: params.get('video') || undefined, say: params.get('say') === '1' }
}

export const route = ref(parse())
addEventListener('hashchange', () => { route.value = parse() })

/** The current page with the player for a terminal or desktop (live) or a recording, or without it. */
export function withPlayer(kind?: PlayerKind, id?: number | string, say = false) {
  const base = location.hash.split('?')[0] || '#/'
  location.hash = kind && id ? `${base.replace(/^#/, '')}?${kind}=${id}${say ? '&say=1' : ''}` : base.replace(/^#/, '')
}
