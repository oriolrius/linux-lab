// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Writes the voice lines of a demo video (videos/<slug>/script.json) as the list that
// voice/tts.mjs reads: [ { id, speaker, text } ]. The id of a line is
// "<sceneId>.<index of the line in its scene>": the recording (marks.json)
// and the assembly use the same ids. A line with "say" is spoken as that
// text; the captions always show "text".
//   node tools/lines.mjs [--video SLUG] [OUT_FILE]      default: standard output
import { writeFileSync } from "node:fs";
import { video, videoOption } from "./video.mjs";

const script = video(videoOption()).script();

const lines = [];
for (const scene of script.scenes) {
  (scene.lines ?? []).forEach((line, index) => {
    lines.push({ id: `${scene.id}.${index}`, speaker: line.speaker, text: (line.say ?? line.text).trim() });
  });
}

const json = `${JSON.stringify(lines, null, 2)}\n`;
const out = process.argv[2];
if (out) {
  writeFileSync(out, json);
  console.error(`lines.mjs: ${lines.length} lines to ${out}`);
} else {
  process.stdout.write(json);
}
