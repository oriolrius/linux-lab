#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Speech-to-text check of the FINAL mix (voice with the ducked music): the sound
// of final/promo.mp4 cut into one slice per narration line (its time in
// timeline.json, 0.15 s of margin), plus the whole track as one more line. The
// slices and a manifest in the form of tts.mjs go to stt/, and
// ../../voice/check.mjs (VoiceStudio's Whisper, under the VoiceStudio lock)
// compares what it hears with the narration. Long-form Whisper drops words, so
// the per-slice numbers are the verdict and the whole-track one is a guide.
//
//   node stt.mjs
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const WORK = join(process.env.LLDEMO_WORK ?? "/var/tmp/linuxlab-demo", "promo");
const DIR = join(WORK, "stt");
const tl = JSON.parse(readFileSync(join(WORK, "timeline.json"), "utf8"));
const mp4 = join(WORK, "final", "promo.mp4");
rmSync(DIR, { recursive: true, force: true });
mkdirSync(DIR, { recursive: true });

const lines = {};
const cut = (id, from, len, text) => {
  const file = `${id}.wav`;
  execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", from.toFixed(3), "-t", len.toFixed(3), "-i", mp4, "-ac", "1", "-ar", "48000", "-c:a", "pcm_s16le", join(DIR, file)]);
  lines[id] = { id, speaker: "NARRATOR", file, text, seconds: len };
};
for (const s of tl.scenes) cut(s.id, Math.max(0, s.voice.at - 0.15), s.voice.seconds + 0.3, s.narration);
cut("zz-full-track", 0, tl.duration, tl.scenes.map((s) => s.narration).join(" "));
writeFileSync(join(DIR, "manifest.json"), JSON.stringify({ lines }, null, 2) + "\n");

try {
  execFileSync("flock", ["/var/tmp/linuxlab-demo/voicestudio.lock", process.execPath, join(HERE, "..", "..", "voice", "check.mjs"), DIR, "--max-pace", "99"], { stdio: "inherit" });
} catch { process.exitCode = 1; }
const check = JSON.parse(readFileSync(join(DIR, "check.json"), "utf8"));
const slices = check.filter((r) => r.id !== "zz-full-track");
const words = (t) => t.split(/\s+/).filter(Boolean).length;
const total = slices.reduce((n, r) => n + words(r.text), 0);
const errs = slices.reduce((n, r) => n + r.wer * words(r.text), 0);
console.log(`final mix: WER ${(errs / total).toFixed(3)} over ${slices.length} slices (${total} words); whole track ${check.find((r) => r.id === "zz-full-track").wer}`);
