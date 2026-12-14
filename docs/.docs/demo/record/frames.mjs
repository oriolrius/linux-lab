// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Extracts review frames from an assembled video (the draft) at the times the recording
// brief asks for, from the assembler's timeline: 1 s after the start of each recorded
// scene, the middle of each line in a recorded scene, 0.5 s after each view change, the
// middle of each plate, and the last frame of each recorded scene.
//
//   node frames.mjs [--video SLUG] [--file FILE] [--timeline FILE] [--out DIR]
//
// SLUG defaults to linux-lab-demo; FILE to /var/tmp/linuxlab-demo/<slug>/video/<slug>.draft.mp4,
// the timeline to the draft's timeline.draft.json next to it, DIR to <slug>/recording/frames.
// (An old `--video FILE`, a path, still works as --file.)
// Writes DIR/<time>-<what>.jpg and DIR/index.json (time, what, file).
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { video, videoOption } from "../tools/video.mjs";

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const legacyFile = /[/.]/.test(arg("--video", "")) ? arg("--video") : null;
if (legacyFile) argv.splice(argv.indexOf("--video"), 2);
const V = video(videoOption(argv));
const VIDEO = arg("--file", legacyFile ?? join(V.video, `${V.slug}.draft.mp4`));
const TL = JSON.parse(readFileSync(arg("--timeline", join(V.video, "timeline.draft.json")), "utf8"));
const OUT = arg("--out", join(V.recording, "frames"));

const recorded = TL.scenes.filter((s) => s.kind !== "slide");
const want = [];
const add = (t, what) => want.push({ t: Math.round(t * 1000) / 1000, what });
for (const s of recorded) {
	const short = s.id.split("-")[0];
	add(s.start + 1, `${short}-start+1s`);
	add(s.end - (s.fadeOut ? 0.6 : 1 / TL.fps), `${short}-end`); // before a fade to black
	let prev = null;
	for (const [i, g] of (s.segments ?? []).entries()) {
		const v = JSON.stringify(g.view?.layout === "split" ? "split" : g.view?.source ?? g.type);
		if (i > 0 && v !== prev) add(g.start + 0.5, `${short}-view${i}-${JSON.parse(v)}`);
		if (g.type === "timelapse") add((g.start + g.end) / 2, `${short}-timelapse`);
		prev = v;
	}
	for (const p of s.plates ?? []) add((p.start + p.end) / 2, `${short}-plate-${p.key}`);
}
for (const l of TL.lines) if (recorded.some((s) => s.id === l.scene)) add((l.start + l.end) / 2, `line-${l.id.replace(/^(s\d+)-.*\.(\d+)$/, "$1.$2")}`);
want.sort((a, b) => a.t - b.t);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const index = [];
for (const w of want) {
	const file = `${w.t.toFixed(2).padStart(7, "0")}-${w.what}.jpg`;
	execFileSync("ffmpeg", ["-v", "error", "-ss", String(w.t), "-i", VIDEO, "-frames:v", "1", "-q:v", "3", "-y", join(OUT, file)]);
	index.push({ ...w, file });
}
writeFileSync(join(OUT, "index.json"), JSON.stringify(index, null, 1) + "\n");
console.log(`${index.length} frames in ${OUT}`);
