#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// The timeline of the promo video: storyboard.json plus the real lengths of the
// narration (the voice manifest of voice.mjs) in, timeline.json, promo.vtt and
// promo.chapters.json out. Every later step (clips.mjs, render.mjs, mix.mjs)
// reads timeline.json, so the timing and the layout are decided here only.
//
// Timing: a scene keeps its storyboard length unless its line needs more; then
// the scene's hold grows (the voice keeps its natural speed). The line starts
// LEAD s after the cut and ends at least TAIL s before the next one.
//
// Layout: each clip sits in a browser card (32 px tab rail + footage) fitted
// into its region of the stage at most 2x. The footage is pre-scaled by
// clips.mjs to the exact size computed here. Annotations are given in source
// crop pixels (measured with tesseract boxes on the crop frames) and scaled here.
//
//   node timeline.mjs
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const WORK = join(process.env.LLDEMO_WORK ?? "/var/tmp/linuxlab-demo", "promo");
export const FPS = 30;
const LEAD = 0.25;
const TAIL = 0.45;
const RAIL = 32;
const STAGE = { x: 96, y: 96, w: 1728, h: 744 };
const col = (n) => 96 + (n - 1) * 146; // left edge of grid column n (122 px + 24 px gutter)
const span = (a, b) => ({ x: col(a), w: col(b) + 122 - col(a) });

// Per scene: the region of its clip and its marks (crop pixels). "at" is seconds
// from the cut; "held" means at the end of the clip (its last frame stays).
const SHOTS = {
  "p02-debian": { marks: [{ kind: "underline", x1: 24, x2: 922, y: 452, at: 0.6 }] },
  "p05-class": { marks: [{ kind: "underline", x1: 72, x2: 228, y: 330, at: 1.2 }] },
  "p06-terminal": { marks: [{ kind: "ring", x: 1441, y: 8, w: 207, h: 80, at: 0.6 }] },
  "p07-control": { marks: [{ kind: "underline", x1: 755, x2: 1250, y: 142, at: "held" }] },
  "p09-assistant": { region: { ...STAGE, h: STAGE.h - 200 } },
  "p10-usage": { marks: [{ kind: "underline", x1: 430, x2: 748, y: 82, at: "held" }] },
  "p11-replay": { region: { ...STAGE, ...span(1, 8) } },
  "p12-network": { clipFrom: 4 },
  "p13-disk": { clipUntil: 4 },
};

export function fitCard(crop, region) {
  const s = Math.min(2, region.w / crop.width, (region.h - RAIL) / crop.height);
  const fw = Math.round(crop.width * s);
  const fh = Math.round(crop.height * s);
  return {
    scale: s,
    x: Math.round(region.x + (region.w - fw) / 2),
    y: Math.round(region.y + (region.h - fh - RAIL) / 2),
    w: fw,
    h: fh + RAIL,
    footage: { w: fw, h: fh },
  };
}

function build() {
  const board = JSON.parse(readFileSync(join(HERE, "storyboard.json"), "utf8"));
  const manifest = JSON.parse(readFileSync(join(WORK, "voice", "manifest.json"), "utf8"));
  const scenes = [];
  let t = 0;
  for (const s of board.scenes) {
    const line = manifest.lines[s.id];
    if (!line) throw new Error(`no voice line for ${s.id}: run voice.mjs`);
    const planned = s.end - s.start;
    const need = LEAD + line.seconds + TAIL;
    // Whole frames, so that a cut is always on a frame.
    const frames = Math.ceil(Math.max(planned, need) * FPS);
    const start = t;
    const dur = frames / FPS;
    const shot = SHOTS[s.id] ?? {};
    const sc = {
      id: s.id,
      start: +start.toFixed(4),
      end: +(start + dur).toFixed(4),
      frame0: Math.round(start * FPS),
      frames,
      planned,
      caption: s.caption,
      narration: s.narration,
      voice: { file: join(WORK, "voice", line.file ?? `${s.id}.wav`), at: +(start + LEAD).toFixed(4), seconds: line.seconds },
      type: s.visual.type,
    };
    const c = s.visual.clip;
    if (c) {
      const card = fitCard(c.crop, shot.region ?? STAGE);
      const len = c.out - c.in;
      const from = shot.clipFrom ?? c.scene_offset ?? 0;
      sc.clip = {
        ref: c.ref,
        src: c.src,
        in: c.in,
        out: c.out,
        crop: c.crop,
        frames: Math.round(len * FPS),
        from, // seconds after the cut when the clip appears
        until: shot.clipUntil ?? null, // seconds after the cut when it goes (null: to the end)
        card,
        marks: (shot.marks ?? []).map((m) => {
          const at = m.at === "held" ? Math.min(from + len, dur - 0.8) : m.at;
          const k = card.scale;
          const ox = card.x;
          const oy = card.y + RAIL;
          return m.kind === "underline"
            ? { kind: m.kind, at, x1: ox + m.x1 * k, x2: ox + m.x2 * k, y: oy + m.y * k }
            : { kind: m.kind, at, x: ox + m.x * k, y: oy + m.y * k, w: m.w * k, h: m.h * k };
        }),
      };
      if (from + len > dur + 1e-6) throw new Error(`${s.id}: clip longer than its scene`);
    }
    scenes.push(sc);
    t = start + dur;
  }
  const duration = +t.toFixed(4);
  const out = { fps: FPS, width: 1920, height: 1080, duration, frames: Math.round(duration * FPS), rail: RAIL, stage: STAGE, scenes };
  mkdirSync(join(WORK, "final"), { recursive: true });
  writeFileSync(join(WORK, "timeline.json"), JSON.stringify(out, null, 2) + "\n");
  writeFileSync(join(WORK, "final", "promo.vtt"), vtt(scenes));
  writeFileSync(join(WORK, "final", "promo.chapters.json"), JSON.stringify(chapters(scenes, duration), null, 2) + "\n");
  return out;
}

// One cue per sentence; a long line shares its voice time by characters.
function vtt(scenes) {
  const ts = (x) => {
    const ms = Math.round(x * 1000);
    const h = String(Math.floor(ms / 3600000)).padStart(2, "0");
    const m = String(Math.floor(ms / 60000) % 60).padStart(2, "0");
    const s = String(Math.floor(ms / 1000) % 60).padStart(2, "0");
    return `${h}:${m}:${s}.${String(ms % 1000).padStart(3, "0")}`;
  };
  const cues = [];
  for (const s of scenes) {
    const parts = s.narration.match(/[^.!?]+[.!?]+/g)?.map((p) => p.trim()) ?? [s.narration];
    const total = parts.reduce((n, p) => n + p.length, 0);
    let a = s.voice.at;
    for (const p of parts) {
      const b = a + (s.voice.seconds * p.length) / total;
      cues.push(`${ts(a)} --> ${ts(Math.min(b, s.end))}\n${wrap(p)}`);
      a = b;
    }
  }
  return `WEBVTT\n\n${cues.map((c, i) => `${i + 1}\n${c}`).join("\n\n")}\n`;
}
function wrap(text, max = 42) {
  if (text.length <= max) return text;
  const words = text.split(" ");
  let best = 1;
  let bestDiff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const d = Math.abs(words.slice(0, i).join(" ").length - words.slice(i).join(" ").length);
    if (d < bestDiff) { bestDiff = d; best = i; }
  }
  return `${words.slice(0, best).join(" ")}\n${words.slice(best).join(" ")}`;
}

const CHAPTERS = [
  ["p01-boot", "Linux in a browser tab"],
  ["p05-class", "Help a student in class"],
  ["p09-assistant", "AI help, recordings and the class network"],
  ["p13-disk", "Save the work, watch the budget"],
  ["p15-school", "Run it at your school"],
];
function chapters(scenes, duration) {
  return {
    duration,
    chapters: CHAPTERS.map(([id, title]) => ({ id, title, start: scenes.find((s) => s.id === id).start })),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const tl = build();
  for (const s of tl.scenes) console.log(`${s.id.padEnd(15)} ${s.start.toFixed(2).padStart(6)}–${s.end.toFixed(2).padStart(6)}  voice ${s.voice.seconds.toFixed(2)} s  (planned ${s.planned} s)`);
  console.log(`duration ${tl.duration.toFixed(2)} s, ${tl.frames} frames`);
}
