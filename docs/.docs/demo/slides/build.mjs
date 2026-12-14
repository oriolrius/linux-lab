// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Builds the HTML of every slide step and of the frame assets of the recorded
// scenes (footer bands, split frame, plates) from a video's script
// (../videos/<slug>/script.json), so that a change of the script text changes
// the pictures. The look is shared by all videos.
// What the script of the first video does not say lives here (LEGACY): the build
// steps of each slide (which element appears with which narrator line), the
// words of the task that are code, and the documentation section of each guide.
// A new video says them in its script (see SLIDE FIELDS below). render.mjs
// renders the pages; this module only makes strings.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { video } from "../tools/video.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const paths = {
  css: join(here, "slides.css"),
  icon: join(here, "..", "..", "public", "icon.svg"),
  victorMono: join(here, "..", "..", "public", "fonts"),
  // The fonts of oriolrius.me that the docs theme uses (Ubuntu, Yanone Kaffeesatz).
  oriolrius: join(here, "..", "..", "public", "fonts", "oriolrius"),
  // The oriolrius.me mark for a dark surface (white letters, orange frame).
  brand: join(here, "..", "..", "public", "brand", "logo-framed-white-orange-frame.svg"),
};

export const W = 1920;
export const H = 1080;

/**
 * The build steps of each slide. `show` lists the elements that the step adds
 * (step 0 is the slide as it appears); `line` is the index of the narrator
 * line at which the step appears; `at: "end"` asks the editor to reveal it as
 * that line ends.
 */
const LEGACY_BUILDS = {
  "s00-title": [{ show: ["mark", "heading", "sentence"], line: 0 }],
  "s01-the-first-hour": [{ show: ["heading", "b0", "b1", "b2"], line: 0 }],
  "s02-the-task": [
    { show: ["heading", "task"], line: 0 },
    { show: ["footnote"], line: 1 },
  ],
  "s12-what-the-class-gets": [
    { show: ["heading", "b0"], line: 0 },
    { show: ["b1"], line: 1 },
    { show: ["b2"], line: 1, at: "end" },
    { show: ["footnote"], line: 2 },
  ],
  "s13-try-one-workshop": [
    { show: ["heading", "b0"], line: 0 },
    { show: ["b1"], line: 1 },
  ],
};

/** The words of a task sentence that are code (drawn in the terminal font). */
const LEGACY_CODE_WORDS = { "s02-the-task": ["nginx", "Docker", "8080"] };

/** s02's task bar: what the class receives, and from whom. */
const LEGACY_TASK_BAR = { "s02-the-task": { left: "Containers workshop", right: "From Daniel" } };

/** s13: the documentation section of each guide (docs/0.teaching, docs/0.product). */
const GUIDE_SECTION = { "Your first lab": "Teaching", "Plan a pilot": "Product" };

/** A slide's note when the script gives none (shown from step 0). */
const LEGACY_NOTE = { "s13-try-one-workshop": "Both guides are on the Linux Lab documentation site." };

/** s01: the bullet that carries the slide's accent. */
const LEGACY_ACCENT_BULLET = { "s01-the-first-hour": 2 };

/** s12 and s13 of the first video: their layout ("style" in a new script). */
const LEGACY_STYLE = { "s12-what-the-class-gets": "points", "s13-try-one-workshop": "links" };

/**
 * SLIDE FIELDS. A script's `scene.slide` can say, in place of the tables above:
 *   style     "title", "task", "rows" (default), "points" (cells with a bar) or
 *             "links" (cells with a label over each bullet: `labels`)
 *   build     [ { show: ["heading", "b0", ...], line: 0, at?: "end" } ] (default:
 *             one step that shows every element at line 0)
 *   code      the words of a task sentence drawn in the terminal font
 *   taskBar   { left, right }: the bar over a task
 *   note      the note of a "links" slide when it has no footnote
 *   accent    the index of the bullet with the accent ("rows")
 *   labels    { "<bullet>": "<label>" } for "links" (default "Documentation")
 * The script's top-level `plates` adds plates: { "<key>": { heading, sentence, note } },
 * and `overlays` adds labels over the frame: { "<key>": { text } } (a badge at the top
 * right of the capture area, over the browser's tab strip or the split frame's top row;
 * marks.json shows it with an `overlay` mark).
 * The tables above are used only for the first video (linux-lab-demo).
 */
const LEGACY_VIDEO = "linux-lab-demo";
const legacy = (scene, table) => (scene.video === LEGACY_VIDEO ? table[scene.id] : undefined);

/** The script of a video (default: the first one). Each scene knows its video. */
export function loadScript(slug) {
  const script = video(slug).script();
  script.video = video(slug).slug;
  for (const scene of script.scenes) Object.defineProperty(scene, "video", { value: script.video });
  return script;
}

/** The elements of a slide, for its default build step. */
function elements(s) {
  if (s.style === "title") return ["mark", "heading", "sentence"];
  if (s.style === "task") return ["heading", "task", ...(s.footnote ? ["footnote"] : [])];
  return ["heading", ...(s.bullets ?? []).map((_, i) => `b${i}`), ...(s.footnote ? ["footnote"] : [])];
}

const esc = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Typographic apostrophes and quotes for display text. */
const typo = (s) =>
  String(s)
    .replace(/(\w)'(\w)/g, "$1’$2")
    .replace(/'/g, "’");

const text = (s) => esc(typo(s));

let iconCache;
function mark(cls = "mark") {
  iconCache ??= readFileSync(paths.icon, "utf8")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<title>[\s\S]*?<\/title>/, "")
    .replace(/\swidth="\d+"\s+height="\d+"/, "")
    .replace(/\srole="img"\s+aria-label="[^"]*"/, "")
    .trim();
  return `<span class="${cls}">${iconCache}</span>`;
}

let brandCache;
/** The oriolrius.me mark (title slide only). */
function brand(cls = "brand") {
  brandCache ??= readFileSync(paths.brand, "utf8")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\swidth="\d+"\s+height="\d+"/, "")
    .trim();
  return `<span class="${cls}">${brandCache}</span>`;
}

/** The surface of oriolrius.me in dark mode: the orange rule on top, the
 *  site's grid guides on the safe area and crosses at its corners. */
function surface({ guides = true, h = H } = {}) {
  const rule = `<i class="top-rule"></i>`;
  if (!guides) return rule;
  const xs = [120, W - 120];
  const ys = [90, h - 90];
  const lines =
    xs.map((x) => `<i class="guide v" style="left:${x}px"></i>`).join("") +
    ys.map((y) => `<i class="guide h" style="top:${y}px"></i>`).join("");
  const crosses = xs.flatMap((x) => ys.map((y) => `<i class="cross" style="left:${x + 0.5}px;top:${y + 0.5}px"></i>`)).join("");
  return rule + lines + crosses;
}

function page(body, { cls = "surface", title = "" } = {}) {
  return `<!doctype html>
<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<link rel="stylesheet" href="/slides.css"></head>
<body class="${cls}">${body}
<p class="mono" style="position:absolute;left:-9999px">probe</p></body></html>`;
}

/** Wraps the code words of a sentence in <code>. */
function withCode(sentence, words = []) {
  let html = text(sentence);
  for (const w of words) {
    html = html.replace(new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`), `<code>${esc(w)}</code>`);
  }
  return html;
}

const hide = (key, visible) => (visible.has(key) ? "" : " later");

function slideBody(scene, visible) {
  const s = scene.slide;
  const layout = s.style ?? legacy(scene, LEGACY_STYLE) ?? "rows";
  if (s.style === "title") {
    return `${surface()}<div class="title">
  ${mark("mark" + hide("mark", visible))}
  <h1 class="${hide("heading", visible).trim()}">${text(s.heading)}</h1>
  <p class="${hide("sentence", visible).trim()}">${text(s.sentence)}</p>
</div>${brand("brand title-brand")}`;
  }
  const heading = `<h1 class="${hide("heading", visible).trim()}">${text(s.heading)}</h1>`;
  let main = "";
  if (s.style === "task") {
    const bar = s.taskBar ?? legacy(scene, LEGACY_TASK_BAR);
    main = `<div class="task${hide("task", visible)}">
  ${bar ? `<div class="bar"><b>${text(bar.left)}</b><span>${text(bar.right)}</span></div>` : ""}
  <p>${withCode(s.sentence, s.code ?? legacy(scene, LEGACY_CODE_WORDS))}</p>
</div>`;
    if (s.footnote) main += `<p class="note${hide("footnote", visible)}">${boldLead(s.footnote)}</p>`;
  } else if (layout === "links") {
    const labels = s.labels ?? (scene.video === LEGACY_VIDEO ? GUIDE_SECTION : {});
    main = cells(s.bullets, visible, (b) => `<span class="label">${text(labels[b] ?? "Documentation")}</span><span class="text">${text(b)}</span>`, "link");
    const note = s.footnote ?? s.note ?? legacy(scene, LEGACY_NOTE);
    if (note) main += `<p class="note${hide("heading", visible)}">${boldLead(note)}</p>`;
  } else if (layout === "points") {
    main = cells(s.bullets, visible, (b) => `<span class="bar"></span><span class="text">${text(b)}</span>`, "point");
    if (s.footnote) main += `<p class="note${hide("footnote", visible)}">${boldLead(s.footnote)}</p>`;
  } else {
    const accent = s.accent ?? legacy(scene, LEGACY_ACCENT_BULLET);
    main = `<ul class="rows">${s.bullets
      .map((b, i) => `<li class="${i === accent ? "accent" : ""}${hide(`b${i}`, visible)}"><i class="tick"></i><span>${text(b)}</span></li>`)
      .join("")}</ul>`;
    if (s.footnote) main += `<p class="note${hide("footnote", visible)}">${boldLead(s.footnote)}</p>`;
  }
  return `${surface()}<div class="frame">${heading}${main}${mark("mark corner-mark")}</div>`;
}

/** A note keeps its text; nothing is bold unless the text has a lead-in before ": ". */
function boldLead(s) {
  const i = s.indexOf(": ");
  return i > 0 ? `<b>${text(s.slice(0, i + 1))}</b>${text(s.slice(i + 1))}` : text(s);
}

/** Grid cells with crosses on the outer corners, as the site's GridSystem draws them.
 *  The cell lines show from step 0; a step reveals a cell's content. */
function cells(items, visible, inner, kind) {
  const n = items.length;
  const crosses = [0, 100]
    .flatMap((x) => [0, 100].map((y) => `<i class="cross" style="left:${x}%;top:${y}%"></i>`))
    .join("");
  return `<div class="cells" style="grid-template-columns:repeat(${n},minmax(0,1fr))">${crosses}${items
    .map((b, i) => `<div class="cell ${kind}"><div class="${hide(`b${i}`, visible).trim()}">${inner(b)}</div></div>`)
    .join("")}</div>`;
}

/** Every slide step: { scene, step, file, revealAtLine, at?, html }. */
export function slideSteps(script) {
  const out = [];
  for (const scene of script.scenes.filter((s) => s.kind === "slide")) {
    const builds = scene.slide.build ?? legacy(scene, LEGACY_BUILDS) ?? [{ show: elements(scene.slide), line: 0 }];
    const lines = scene.lines.length;
    const visible = new Set();
    builds.forEach((b, step) => {
      if (b.line > Math.max(0, lines - 1)) throw new Error(`build.mjs: ${scene.id} step ${step} needs line ${b.line}, the scene has ${lines}`);
      b.show.forEach((k) => visible.add(k));
      out.push({
        scene: scene.id,
        step,
        file: `${scene.id}.${step}.png`,
        revealAtLine: b.line,
        ...(b.at ? { at: b.at } : {}),
        adds: b.show,
        html: page(slideBody(scene, visible), { title: `${scene.id}.${step}` }),
      });
    });
  }
  return out;
}


/**
 * The frame of a recorded scene (kinds console, backoffice and split): the
 * recording fills the capture area pixel for pixel, and the band under it
 * carries the production graphics.
 */
export const FRAME = {
  capture: { x: 0, y: 0, w: W, h: 1008 },
  band: { x: 0, y: 1008, w: W, h: H - 1008 },
};

const BAND = FRAME.band;
/** The three parts of the band: the chapter, the time-lapse note, whose screen. */
const ZONE = {
  chapter: { x: 0, y: BAND.y, w: 700, h: BAND.h },
  centre: { x: 700, y: BAND.y, w: 520, h: BAND.h },
  who: { x: W - 520, y: BAND.y, w: 520, h: BAND.h },
  // A labelled cut's note: the centre and the free part up to the name.
  note: { x: 700, y: BAND.y, w: 700, h: BAND.h },
};

/** The split view: two full-width strips, each a label row over a hole. */
export const SPLIT = (() => {
  const row = 48;
  const h = (FRAME.capture.h - 2 * row) / 2; // 456
  const a = { x: 0, y: row, w: W, h };
  const b = { x: 0, y: 2 * row + h, w: W, h };
  return {
    rows: [
      { who: "STUDENT", what: "the lab", x: 0, y: 0, w: W, h: row },
      { who: "TEACHER", what: "the backoffice", x: 0, y: a.y + h, w: W, h: row },
    ],
    holes: { a, b },
  };
})();

/** The roles in the band. The script says "Workshop student"; the band is short. */
const ROLE = { STUDENT: "Student", TEACHER: "Instructor" };

/** The plates: opaque pictures for the capture area, in the slide style. */
const LEGACY_PLATES = {
  signin: {
    heading: "School sign-in",
    sentence: "Lena signs in on her school's own page. The lab keeps no passwords.",
    note: "Not in this recording.",
  },
};

const px = (r) => `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`;
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);
/** A cut's label "<operation> · <elapsed>": the operation in bold. */
const noteHtml = (label) => {
  const i = label.lastIndexOf(" · ");
  return i < 0 ? `<b>${text(label)}</b>` : `<b>${text(label.slice(0, i))}</b> · ${text(label.slice(i + 3))}`;
};
/** The badge of an overlay: the top right of the capture area. */
const OVERLAY = { x: 1100, y: 4, w: 812, h: 42 };

/**
 * Every asset of the recorded scenes, as render.mjs makes and checks it:
 * { file, html, within, opaque, text }. `within` lists the rectangles the
 * asset may draw in (alpha is 0 everywhere else), `opaque` the rectangles where
 * alpha must be 255, `text` the rectangle that all its text must stay in.
 */
export function frameAssets(script, { notes = [] } = {}) {
  const out = [];
  const people = script.characters;
  for (const scene of script.scenes.filter((s) => s.kind !== "slide")) {
    out.push({
      file: `band-${scene.id}.png`,
      scene: scene.id,
      within: [BAND],
      opaque: [BAND],
      text: ZONE.chapter,
      html: page(`<div class="band" style="${px(BAND)}"><div class="band-chapter">${mark()}<span class="chapter">${text(scene.chapter)}</span></div></div>`, {
        cls: "overlay",
        title: scene.id,
      }),
    });
  }
  // A video without the student or without the instructor has no band and no split frame for them.
  for (const key of ["STUDENT", "TEACHER"].filter((k) => people[k]?.name)) {
    const name = people[key].name;
    out.push({
      file: `band-who-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`,
      who: key === "STUDENT" ? "student" : "instructor",
      within: [ZONE.who],
      opaque: [],
      text: ZONE.who,
      onBand: true,
      html: page(`<div class="band-who" style="${px(ZONE.who)}"><i class="rule"></i><span class="name">${text(name)}</span><span class="role">${text(ROLE[key])}</span></div>`, {
        cls: "overlay",
        title: name,
      }),
    });
  }
  // More recorded windows (record/director.mjs: "aina"): the script's `who`, { "<source>": { name, role } }.
  for (const [src, w] of Object.entries(script.who ?? {})) {
    out.push({
      file: `band-who-${String(w.name).toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`,
      who: src,
      within: [ZONE.who],
      opaque: [],
      text: ZONE.who,
      onBand: true,
      html: page(`<div class="band-who" style="${px(ZONE.who)}"><i class="rule"></i><span class="name">${text(w.name)}</span><span class="role">${text(w.role ?? "")}</span></div>`, {
        cls: "overlay",
        title: w.name,
      }),
    });
  }
  out.push({
    file: "band-timelapse.png",
    within: [ZONE.centre],
    opaque: [],
    text: ZONE.centre,
    onBand: true,
    html: page(`<div class="band-note" style="${px(ZONE.centre)}"><span class="ff"><i></i><i></i></span><span class="text"><b>Time-lapse:</b> the wait is shortened</span></div>`, {
      cls: "overlay",
      title: "timelapse",
    }),
  });
  // The notes of the labelled cuts of a take (marks.json: timelapse marks with a "label",
  // such as "Waiting for the assistant · 41 s"): in place of the plain time-lapse note.
  for (const [i, label] of [...new Set(notes)].entries()) {
    out.push({
      file: `note-${i}-${slug(label)}.png`,
      note: label,
      within: [ZONE.note],
      opaque: [],
      text: ZONE.note,
      onBand: true,
      html: page(`<div class="band-note" style="${px(ZONE.note)}"><span class="ff"><i></i><i></i></span><span class="text">${noteHtml(label)}</span></div>`, {
        cls: "overlay",
        title: label,
      }),
    });
  }
  for (const [key, o] of Object.entries(script.overlays ?? {})) {
    out.push({
      file: `overlay-${key}.png`,
      overlay: key,
      within: [OVERLAY],
      opaque: [],
      text: OVERLAY,
      html: page(`<div class="frame-badge" style="${px(OVERLAY)}"><i class="rule"></i><span>${text(o.text)}</span></div>`, {
        cls: "overlay",
        title: key,
      }),
    });
  }
  if (SPLIT.rows.every((r) => people[r.who]?.name)) {
    const rows = SPLIT.rows
      .map((r, i) => {
        const label = `${people[r.who].name}'s screen`;
        return `<div class="split-row${i ? " below" : ""}" style="${px(r)}"><i class="dot"></i><span><b>${text(label)}:</b> <span>${text(r.what)}</span></span></div>`;
      })
      .join("");
    out.push({
      file: "split-frame.png",
      within: SPLIT.rows,
      opaque: SPLIT.rows,
      text: FRAME.capture,
      html: page(rows, { cls: "overlay", title: "split" }),
    });
  }
  const plates = { ...(script.video === LEGACY_VIDEO ? LEGACY_PLATES : {}), ...script.plates };
  for (const [key, p] of Object.entries(plates)) {
    const cap = FRAME.capture;
    out.push({
      file: `plate-${key}.png`,
      plate: key,
      within: [cap],
      opaque: [cap],
      text: { x: 120, y: 90, w: cap.w - 240, h: cap.h - 180 },
      html: page(
        `<div class="capture-plate" style="${px(cap)}">${surface({ h: cap.h })}<div class="frame centred"><h1>${text(p.heading)}</h1><p class="sentence">${text(p.sentence)}</p><p class="note">${text(p.note)}</p>${mark("mark corner-mark")}</div></div>`,
        { cls: "overlay", title: key },
      ),
    });
  }
  return out;
}
