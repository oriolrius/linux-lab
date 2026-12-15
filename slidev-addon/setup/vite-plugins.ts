// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// Slidev calls this with its options for each deck it serves: the part of the
// addon that runs in the Slidev server (node/server.ts).
import { linuxLab } from '../node/server.ts'

export default (options: Parameters<typeof linuxLab>[0]) => [linuxLab(options)]
