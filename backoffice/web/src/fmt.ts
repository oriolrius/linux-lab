// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
const df = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
})
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'always' })

function timestamp(value?: string) {
  return value && !value.startsWith('0001') ? Date.parse(value) : NaN
}

export function at(value?: string) {
  const ms = timestamp(value)
  return Number.isFinite(ms) ? df.format(ms) : '—'
}

export function ago(value?: string, now = Date.now()) {
  const seconds = Math.floor(Math.max(0, now - timestamp(value)) / 1000)
  if (!Number.isFinite(seconds)) return '—'
  if (seconds < 5) return 'Just now'
  if (seconds < 60) return relative.format(-seconds, 'second')
  if (seconds < 3600) return relative.format(-Math.floor(seconds / 60), 'minute')
  if (seconds < 86400) return relative.format(-Math.floor(seconds / 3600), 'hour')
  return relative.format(-Math.floor(seconds / 86400), 'day')
}

export function secs(s: number) {
  if (!Number.isFinite(s)) return '—'
  s = Math.max(0, Math.round(s))
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m} min ${s % 60} s` : `${Math.floor(m / 60)} h ${m % 60} min`
}

export function span(from?: string, to?: string, now = Date.now()) {
  return secs(((to ? timestamp(to) : now) - timestamp(from)) / 1000)
}

export function browser(ua: string) {
  const name = /Edg(?:A|iOS)?\//.test(ua) ? 'Edge' : /Firefox|FxiOS/.test(ua) ? 'Firefox'
    : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : ''
  const os = /iPad|iPhone/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS'
    : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  return [name, os].filter(Boolean).join(' · ') || ua || '—'
}
export const termLabel = (term: number, name: string) => (term === 0 ? 'Console' : name || `Terminal ${term}`)
export const studentHref = (email: string) => `#/students/${encodeURIComponent(email)}`
