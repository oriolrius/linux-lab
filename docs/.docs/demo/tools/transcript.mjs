// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Writes the transcript of a video into its docs page from its script data
// (videos/<slug>/script.json), between the two marker lines, so that a change
// of the script updates the page. The page is the script's "page" (a path
// from docs/, for example "0.product/1.demo.md").
//   node tools/transcript.mjs [--video SLUG]            rewrites the part between the markers
//   node tools/transcript.mjs [--video SLUG] --check    exits 1 if the page is not current
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEMO, video, videoOption } from "./video.mjs";

const V = video(videoOption());
const script = V.script();
if (!script.page) {
  console.error(`transcript.mjs: ${V.scriptFile} has no "page" (the docs page of the video, a path from docs/)`);
  process.exit(1);
}
const page = join(DEMO, "..", "..", script.page);

const START = "<!-- transcript:start (made by .docs/demo/tools/transcript.mjs from script.json: do not edit) -->";
const END = "<!-- transcript:end -->";

const title = (word) => word.charAt(0) + word.slice(1).toLowerCase();
const name = (speaker) => script.characters[speaker]?.name ?? title(speaker);

const out = [];
for (const scene of script.scenes) {
  const lines = (scene.lines ?? []).filter((line) => line.text?.trim());
  if (!lines.length) continue;
  out.push(`### ${scene.chapter}`, "");
  for (const line of lines) out.push(`**${name(line.speaker)}:** ${line.text.trim()}`, "");
}
const body = `${START}\n\n${out.join("\n").trimEnd()}\n\n${END}`;

const text = readFileSync(page, "utf8");
const from = text.indexOf("<!-- transcript:start");
const to = text.indexOf(END);
if (from < 0 || to < from) {
  console.error(`transcript.mjs: the markers are missing in ${page}`);
  process.exit(1);
}
const next = text.slice(0, from) + body + text.slice(to + END.length);
if (process.argv.includes("--check")) {
  if (next !== text) {
    console.error(`transcript.mjs: the transcript in ${script.page} is not current. Run node tools/transcript.mjs --video ${V.slug}.`);
    process.exit(1);
  }
} else if (next !== text) {
  writeFileSync(page, next);
  console.log("transcript.mjs: updated", page);
}
