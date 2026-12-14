#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// The narration of the promo video: one line per scene of storyboard.json, read by
// the NARRATOR of ../../voice/voices.json (the four tours use the same voice).
// Writes lines.json and a voices file (the shared cast plus this folder's
// voices.json "lines": a seed for a line that check.mjs flags), then runs
// ../../voice/tts.mjs and ../../voice/check.mjs. VoiceStudio takes one request at
// a time, and other sessions share it: both steps run under
// flock /var/tmp/linuxlab-demo/voicestudio.lock.
//
//   node voice.mjs [--check-only]
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEMO = join(HERE, "..", "..");
const OUT = join(process.env.LLDEMO_WORK ?? "/var/tmp/linuxlab-demo", "promo", "voice");
const LOCK = "/var/tmp/linuxlab-demo/voicestudio.lock";
mkdirSync(OUT, { recursive: true });

const board = JSON.parse(readFileSync(join(HERE, "storyboard.json"), "utf8"));
const lines = board.scenes.map((s) => ({ id: s.id, speaker: "NARRATOR", text: s.narration }));
writeFileSync(join(OUT, "lines.json"), JSON.stringify(lines, null, 2) + "\n");

const shared = JSON.parse(readFileSync(join(DEMO, "voice", "voices.json"), "utf8"));
const own = JSON.parse(readFileSync(join(HERE, "voices.json"), "utf8"));
const voices = { ...shared, lines: { ...(shared.lines ?? {}), ...(own.lines ?? {}) } };
writeFileSync(join(OUT, "voices.json"), JSON.stringify(voices, null, 2) + "\n");

const run = (args) => execFileSync("flock", [LOCK, process.execPath, ...args], { stdio: "inherit" });
if (!process.argv.includes("--check-only")) {
  // --video linux-lab-demo only satisfies tts.mjs's slug check; --voices and --out
  // replace everything it would take from that video.
  run([join(DEMO, "voice", "tts.mjs"), join(OUT, "lines.json"), "--voices", join(OUT, "voices.json"), "--out", OUT]);
}
run([join(DEMO, "voice", "check.mjs"), OUT]);
