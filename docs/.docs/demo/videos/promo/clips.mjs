#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Cuts the clips of the promo video out of the finished tour videos: for each
// clip of timeline.json, the frames from "in" (inclusive) to "out" (exclusive)
// at 30 fps, cropped exactly and scaled (lanczos) to the footage size of its
// card. One JPEG per frame in /var/tmp/linuxlab-demo/promo/clips/<ref>/, which
// render.mjs shows frame by frame. Then every frame of every crop goes through
// tesseract and the text is searched for names that must not appear (clip
// safety); the result is ocr-report.json, and the exit code is 1 on a hit.
//
//   node clips.mjs [--no-ocr | --ocr-only]
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..", "..", "..", "..");
const WORK = join(process.env.LLDEMO_WORK ?? "/var/tmp/linuxlab-demo", "promo");
// Names that no clip may show: the stack's internals (the gateway's product, the stack's
// private addresses and tailnet names), then LLDEMO_FORBIDDEN (regular expressions separated
// by commas: the names of the footage's brand, its real hosts, the makers of its models and
// the stack's subnet of that day; they are not in the repository).
const FORBIDDEN = new RegExp(["litellm", "10\\.47\\.0\\.", "100\\.64\\.", "lab-exit", "ts\\.campus",
  ...(process.env.LLDEMO_FORBIDDEN ?? "").split(",").map((s) => s.trim()).filter(Boolean)].join("|"), "gi");
if (!process.env.LLDEMO_FORBIDDEN) console.warn("clips: LLDEMO_FORBIDDEN is not set: the text check does not look for a brand's names");
const run = promisify(execFile);

const tl = JSON.parse(readFileSync(join(WORK, "timeline.json"), "utf8"));
const ocrOnly = process.argv.includes("--ocr-only");
const noOcr = process.argv.includes("--no-ocr");

function cut(c) {
  const dir = join(WORK, "clips", c.ref);
  const { x, y, width, height } = c.crop;
  const { w, h } = c.card.footage;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", String(c.in), "-i", join(REPO, c.src), "-frames:v", String(c.frames), "-an",
    "-vf", `crop=${width}:${height}:${x}:${y},scale=${w}:${h}:flags=lanczos`, "-q:v", "2", join(dir, "%04d.jpg")]);
  const n = readdirSync(dir).length;
  if (n !== c.frames) throw new Error(`${c.ref}: ${n} frames, expected ${c.frames}`);
  console.log(`${c.ref}: ${n} frames ${w}x${h} from ${c.src} ${c.in}–${c.out}`);
}

// OCR from the unscaled crop at 2x (the card copy can be smaller), every frame.
async function ocr(c) {
  const dir = join(WORK, "ocr", c.ref);
  const { x, y, width, height } = c.crop;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", String(c.in), "-i", join(REPO, c.src), "-frames:v", String(c.frames), "-an",
    "-vf", `crop=${width}:${height}:${x}:${y},scale=iw*2:ih*2`, join(dir, "%04d.png")]);
  const files = readdirSync(dir).sort();
  const hits = [];
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const f = files[next++];
      const { stdout } = await run("tesseract", [join(dir, f), "-", "--psm", "11"], { env: { ...process.env, OMP_THREAD_LIMIT: "1" } });
      const m = stdout.match(FORBIDDEN);
      if (m) hits.push(`${f}: ${[...new Set(m)].join(", ")}`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, cpus().length - 4) }, worker));
  rmSync(dir, { recursive: true, force: true });
  console.log(`${c.ref}: OCR of ${files.length} frames: ${hits.length ? hits.sort().join("; ") : "clean"}`);
  return { ref: c.ref, frames: files.length, hits: hits.sort() };
}

const clips = tl.scenes.map((s) => s.clip).filter(Boolean);
if (!ocrOnly) clips.forEach(cut);
if (!noOcr) {
  const report = [];
  for (const c of clips) report.push(await ocr(c));
  writeFileSync(join(WORK, "ocr-report.json"), JSON.stringify(report, null, 2) + "\n");
  if (report.some((r) => r.hits.length)) process.exitCode = 1;
}
