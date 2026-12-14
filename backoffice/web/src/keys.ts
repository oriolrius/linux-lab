// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius

// The bytes a terminal (xterm) sends for a key, for the instructor's control
// of a student's terminal (Player.vue, control.go). Normal cursor keys mode.

const CSI = '\x1b['

const named: Record<string, string> = {
  Enter: '\r', Backspace: '\x7f', Tab: '\t', Escape: '\x1b',
  ArrowUp: CSI + 'A', ArrowDown: CSI + 'B', ArrowRight: CSI + 'C', ArrowLeft: CSI + 'D',
  Home: CSI + 'H', End: CSI + 'F', Insert: CSI + '2~', Delete: CSI + '3~', PageUp: CSI + '5~', PageDown: CSI + '6~',
  F1: '\x1bOP', F2: '\x1bOQ', F3: '\x1bOR', F4: '\x1bOS', F5: CSI + '15~', F6: CSI + '17~', F7: CSI + '18~',
  F8: CSI + '19~', F9: CSI + '20~', F10: CSI + '21~', F11: CSI + '23~', F12: CSI + '24~',
}

/** The bytes for `e`, or null: not a key for the terminal (a modifier alone, a browser shortcut). */
export function keyBytes(e: KeyboardEvent): string | null {
  if (e.isComposing || e.metaKey) return null
  if (e.key === 'Tab' && e.shiftKey) return CSI + 'Z'
  let s = named[e.key]
  if (s === undefined) {
    if (e.key.length !== 1) return null // Shift, Control, Dead, ...
    s = e.key
    // AltGr (Windows reports it as Ctrl+Alt) gives the character itself: @ # [ ] { } ...
    if (e.getModifierState('AltGraph') || (e.ctrlKey && e.altKey)) return s
    if (e.ctrlKey) {
      const c = s.toUpperCase().charCodeAt(0)
      if (c >= 64 && c <= 95) s = String.fromCharCode(c - 64) // Ctrl+A..Z, [ \ ] ^ _
      else if (s === ' ' || s === '2') s = '\0'
      else if (s === '/') s = '\x1f'
      else if (s === '?') s = '\x7f'
      else return null
    }
  }
  return e.altKey && !e.ctrlKey ? '\x1b' + s : s
}
