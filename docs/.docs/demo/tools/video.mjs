// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Which video a tool works on. Each video has its own folder videos/<slug>/
// (script.json, script.md, take.mjs, an optional voices.json) and its own
// output folder /var/tmp/linuxlab-demo/<slug>/ (voice, slides, recording,
// video, final). Every tool takes `--video <slug>`; the default is the first
// video, so the old commands still work.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const DEMO = join(dirname(fileURLToPath(import.meta.url)), "..");
export const VIDEOS = join(DEMO, "videos");
export const DEFAULT_VIDEO = "linux-lab-demo";
/** The folder of the big files of all videos (rig.mjs and lib.mjs use the same variable). */
export const WORK = process.env.LLDEMO_WORK ?? "/var/tmp/linuxlab-demo";

/** The value of `--video SLUG` (or `--video=SLUG`) in argv, removed from it; else the default. */
export function videoOption(argv = process.argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--video") return argv.splice(i, 2)[1];
    if (argv[i].startsWith("--video=")) return argv.splice(i, 1)[0].slice(8);
  }
  return DEFAULT_VIDEO;
}

/** The paths of one video. Exits with a message when its folder or script is missing. */
export function video(slug = DEFAULT_VIDEO) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug ?? "")) fail(`"${slug}" is not a video slug (lower-case letters, digits and -)`);
  const dir = join(VIDEOS, slug);
  const scriptFile = join(dir, "script.json");
  if (!existsSync(scriptFile)) fail(`no ${scriptFile} (the videos: videos/<slug>/script.json)`);
  const out = join(WORK, slug);
  return {
    slug,
    dir,
    scriptFile,
    screenplayFile: join(dir, "script.md"),
    voicesFile: join(dir, "voices.json"),
    takeFile: join(dir, "take.mjs"),
    out,
    voice: join(out, "voice"),
    slides: join(out, "slides"),
    recording: join(out, "recording"),
    video: join(out, "video"),
    final: join(out, "final"),
    script: () => JSON.parse(readFileSync(scriptFile, "utf8")),
  };
}

function fail(msg) {
  console.error(`video.mjs: ${msg}`);
  process.exit(2);
}
