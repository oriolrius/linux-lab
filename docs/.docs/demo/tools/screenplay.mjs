// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Writes the screenplay (script.md) of a video from its script data
// (videos/<slug>/script.json), so that the text that people read and the data
// that the tools use are the same.
//   node tools/screenplay.mjs [--video SLUG]            writes videos/<slug>/script.md
//   node tools/screenplay.mjs [--video SLUG] --check    exits 1 if script.md is not current
import { readFileSync, writeFileSync } from "node:fs";
import { video, videoOption } from "./video.mjs";

const V = video(videoOption());
const script = V.script();

const KIND = { slide: "slide", console: "the student's screen", backoffice: "the instructor's screen", split: "both screens" };
const name = (speaker) => script.characters[speaker]?.name?.toUpperCase() ?? speaker;
const words = (text) => text.trim().split(/\s+/).length;

const out = [];
out.push("<!--", "SPDX-License-Identifier: GPL-2.0-or-later", "Copyright (C) 2026 Oriol Rius", "", "Made from script.json by tools/screenplay.mjs. Change script.json, not this file.", "-->", "");
out.push(`# ${script.title}: ${script.subtitle}`, "");

const count = {};
for (const scene of script.scenes) for (const line of scene.lines) count[line.speaker] = (count[line.speaker] ?? 0) + words(line.text);
const total = Object.values(count).reduce((a, b) => a + b, 0);
const NUMBER = ["No", "One", "Two", "Three", "Four", "Five", "Six"];
const voices = Object.keys(script.characters).length;
out.push(`${NUMBER[voices] ?? voices} voice${voices === 1 ? "" : "s"}: ` + Object.keys(script.characters).map((c) => `**${name(c)}** (${script.characters[c].role.toLowerCase()}, ${count[c] ?? 0} words)`).join(", ") + `. ${total} words in all.`, "");

const say = (line) => {
  const spoken = line.say ? `  \n  _Spoken as: ${line.say}_` : "";
  return `**${name(line.speaker)}:** ${line.text}${spoken}`;
};

script.scenes.forEach((scene, index) => {
  out.push(`## ${index}. ${scene.chapter} (${KIND[scene.kind]})`, "");
  if (scene.direction) out.push(`_${scene.direction}_`, "");
  if (scene.slide) {
    const { heading, sentence, bullets, footnote } = scene.slide;
    out.push(`> **${heading}**`);
    if (sentence) out.push(">", `> ${sentence}`);
    for (const bullet of bullets ?? []) out.push(`> - ${bullet}`);
    if (footnote) out.push(">", `> _${footnote}_`);
    out.push("");
    for (const line of scene.lines) out.push(say(line), "");
    return;
  }
  (scene.screen ?? []).forEach((action, at) => {
    const who = name(action.who);
    out.push(`${at + 1}. **${who}** ${action.do}${action.timelapse ? " _(The recording shortens this wait.)_" : ""}`, "");
    if (action.type) out.push("   ```", `   ${action.type}`, "   ```", "");
    if (action.expect) out.push(`   _On screen: ${action.expect}_`, "");
    for (const line of scene.lines.filter((l) => l.during === at)) out.push(`   ${say(line).replace(/\n/g, "\n   ")}`, "");
  });
});

const text = out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
const target = V.screenplayFile;
if (process.argv.includes("--check")) {
  if (readFileSync(target, "utf8") !== text) {
    console.error(`${target} is not current: run node tools/screenplay.mjs --video ${V.slug}`);
    process.exit(1);
  }
} else {
  writeFileSync(target, text);
  console.log(`${target}: ${script.scenes.length} scenes, ${total} words`);
}
