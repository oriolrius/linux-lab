// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// What the Groups and Import pages share: the calls of groups.go, and reading a list of
// students from pasted text or a file (CSV, TSV, or one student a line).
import { ref } from 'vue'
import type { Group, RosterStudent } from './types'

export interface NewStudent { email: string; name: string }

export const groups = ref<Group[] | null>(null)
export const students = ref<RosterStudent[]>([])
export const loadError = ref('')

export async function loadGroups() {
  try {
    const r = await fetch('/api/groups', { cache: 'no-store' })
    if (!r.ok) throw new Error()
    const d = await r.json()
    groups.value = d.groups
    students.value = d.students
    loadError.value = ''
  } catch {
    loadError.value = groups.value ? 'The groups could not refresh. Showing the last update.' : 'The groups could not load.'
  }
}

/** A change; the lists load again after it. Throws with the server's reason. */
export async function change<T = unknown>(method: string, path: string, body?: unknown): Promise<T | null> {
  const r = await fetch(path, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!r.ok) throw new Error((await r.text()).trim() || `HTTP ${r.status}`)
  const out = r.status === 204 ? null : (await r.json()) as T
  await loadGroups()
  return out
}

export const memberPath = (group: number, rest = '') => `/api/groups/${group}${rest}`
export const rosterPath = (email: string) => `/api/roster/${encodeURIComponent(email)}`

/** The server checks again; this one is for the preview. */
export const isEmail = (e: string) => /^[^\s@<>,;"|()[\]\\]+@[^\s@<>,;"|()[\]\\]+\.[^\s@<>,;"|()[\]\\]+$/.test(e)

/** The cells of a CSV or TSV line, with "quoted" cells. */
function cells(line: string, sep: string): string[] {
  const out: string[] = []
  let cur = '', quoted = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++ } else if (c === '"') quoted = false
      else cur += c
    } else if (c === '"' && !cur.trim()) quoted = true
    else if (c === sep) { out.push(cur.trim()); cur = '' } else cur += c
  }
  out.push(cur.trim())
  return out
}

const EMAIL = /^(e-?mail|email address|correo|correo electr[oó]nico|correu|correu electr[oò]nic|mail)$/i
const NAME = /^(name|full name|student|nombre completo|nom complet|alumno|alumne|estudiante)$/i
const FIRST = /^(first name|given name|first|nombre|nom)$/i
const LAST = /^(last name|surname|family name|last|apellidos?|cognoms?)$/i

/**
 * The students of a text: a CSV or TSV with a header (email, name, or first and last name;
 * in English, Spanish or Catalan), or one student a line, with the email and the name in any order.
 * Each row keeps its line, for the preview.
 */
export function parseStudents(text: string): (NewStudent & { line: number; raw: string })[] {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/)
  const first = lines.find(l => l.trim()) ?? ''
  const sep = ['\t', ';', ','].map(s => [s, cells(first, s).length] as const).sort((a, b) => b[1] - a[1])[0]!
  const head = sep[1] > 1 && !first.includes('@') ? cells(first, sep[0]) : null
  const col = (re: RegExp) => head?.findIndex(h => re.test(h.trim())) ?? -1
  const ci = { email: col(EMAIL), name: col(NAME), first: col(FIRST), last: col(LAST) }
  const out: (NewStudent & { line: number; raw: string })[] = []
  lines.forEach((raw, i) => {
    if (!raw.trim() || (head && raw === first)) return
    if (head && ci.email >= 0) {
      const c = cells(raw, sep[0])
      const name = ci.name >= 0 ? c[ci.name] : [c[ci.first], c[ci.last]].filter(Boolean).join(' ')
      out.push({ email: (c[ci.email] ?? '').toLowerCase(), name: (name ?? '').trim(), line: i + 1, raw })
      return
    }
    const email = raw.match(/[^\s<>,;"\t]+@[^\s<>,;"\t]+/)?.[0] ?? ''
    const name = raw.replace(email, '').replace(/[<>"]/g, '').split(/[,;\t]/).map(x => x.trim()).filter(Boolean).join(' ')
    out.push({ email: (email || raw.trim()).toLowerCase(), name, line: i + 1, raw })
  })
  return out
}
