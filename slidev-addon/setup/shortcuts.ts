// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// In a student's lab (client/follow.ts) the keys do not move the deck: the instructor does.
import type { NavOperations, ShortcutOptions } from '@slidev/types'
import { follow } from '../client/follow'

export default function linuxLabShortcuts(_nav: NavOperations, base: ShortcutOptions[]): ShortcutOptions[] {
  return follow ? base.map(s => ({ ...s, fn: () => {} })) : base
}
