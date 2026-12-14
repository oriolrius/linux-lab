// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Renders the slides and the frame assets of the recorded scenes of a demo
// video (../videos/<slug>/script.json) to PNG (1920x1080, scale 1) with Playwright's Chromium, checks the
// alpha of each frame asset, and writes manifest.json next to them.
//
//   node render.mjs [--video SLUG] [OUT_DIR] [--check CHECK_DIR]
//
// SLUG defaults to linux-lab-demo, OUT_DIR to /var/tmp/linuxlab-demo/<slug>/slides/. --check also writes each
// transparent frame asset composited on a dark and on a light test picture into
// CHECK_DIR, to look at them. The pages are served from a fake origin
// (http://slides.local/) so that the fonts load from local files only; the
// render stops if Ubuntu, Yanone Kaffeesatz or VictorMono did not load, or if a frame asset draws
// outside its region or is not opaque where it must be.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { chromium } from "playwright-core";
import { FRAME, H, SPLIT, W, frameAssets, loadScript, paths, slideSteps } from "./build.mjs";
import { DEMO, video, videoOption } from "../tools/video.mjs";

const args = process.argv.slice(2);
const V = video(videoOption(args));
const ci = args.indexOf("--check");
const checkDir = ci >= 0 ? args.splice(ci, 2)[1] : undefined;
const outDir = args[0] ?? `${V.slides}/`;
mkdirSync(outDir, { recursive: true });
if (checkDir) mkdirSync(checkDir, { recursive: true });

const ORIGIN = "http://slides.local";
const FONTS = {
  "/fonts/oriolrius/890f3f233284fb97.woff2": join(paths.oriolrius, "890f3f233284fb97.woff2"), // Ubuntu 400
  "/fonts/oriolrius/e930ce9108bce70f.woff2": join(paths.oriolrius, "e930ce9108bce70f.woff2"), // Ubuntu 500
  "/fonts/oriolrius/2a25badf90e3267d.woff2": join(paths.oriolrius, "2a25badf90e3267d.woff2"), // Ubuntu 700
  "/fonts/oriolrius/b6150cc1e537ffd2.woff2": join(paths.oriolrius, "b6150cc1e537ffd2.woff2"), // Yanone Kaffeesatz
  "/fonts/VictorMono-Lab.woff2": join(paths.victorMono, "VictorMono-Lab.woff2"),
  "/fonts/VictorMono-LabIcons.woff2": join(paths.victorMono, "VictorMono-LabIcons.woff2"),
};
const SAFE = { x: 120, y: 90, w: W - 240, h: H - 180 };

const script = loadScript(V.slug);
const steps = slideSteps(script);
// The labels of the take's shortened waits (marks.json of the video's recording, when it
// exists): render again after a take to make their notes.
const marksFile = join(V.recording, "marks.json");
const notes = existsSync(marksFile)
  ? JSON.parse(readFileSync(marksFile, "utf8")).marks.filter((m) => m.type === "timelapse" && typeof m.label === "string").map((m) => m.label)
  : [];
const assets = frameAssets(script, { notes });

const pages = new Map();
for (const s of steps) pages.set(`/${s.scene}.${s.step}.html`, s.html);
for (const a of assets) pages.set(`/${a.file}.html`, a.html);

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
await context.route("**/*", async (route) => {
  const url = new URL(route.request().url());
  if (url.origin !== ORIGIN) return route.abort(); // no network, no CDN
  const p = url.pathname;
  if (pages.has(p)) return route.fulfill({ contentType: "text/html; charset=utf-8", body: pages.get(p) });
  if (p === "/slides.css") return route.fulfill({ contentType: "text/css", body: readFileSync(paths.css) });
  if (FONTS[p]) return route.fulfill({ contentType: "font/woff2", body: readFileSync(FONTS[p]) });
  if (p.startsWith("/out/")) return route.fulfill({ contentType: "image/png", body: readFileSync(join(outDir, p.slice(5))) });
  return route.fulfill({ status: 404, body: "" });
});
const page = await context.newPage();

/** Loads a page, checks that both families rendered from their files, and
 *  warns when text does not fit its box or leaves the rectangle `box`. */
async function open(path, box = SAFE) {
  await page.goto(ORIGIN + path);
  const fonts = await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([document.fonts.load('400 60px "Ubuntu"'), document.fonts.load('500 60px "Ubuntu"'), document.fonts.load('700 60px "Ubuntu"'), document.fonts.load('600 60px "Yanone Kaffeesatz"'), document.fonts.load('400 60px "VictorMono Lab"')]);
    return [...document.fonts].map((f) => `${f.family}:${f.status}`);
  });
  for (const fam of ['"Ubuntu"', '"Yanone Kaffeesatz"', '"VictorMono Lab"']) {
    const name = fam.replace(/"/g, "");
    if (!fonts.some((f) => f === `${name}:loaded` || f === `"${name}":loaded`)) {
      throw new Error(`${path}: ${name} did not load (${fonts.join(", ")})`);
    }
  }
  // Text that does not fit its box is a layout bug.
  const clipped = await page.evaluate(() =>
    [...document.querySelectorAll("h1, p, li, .text, .chapter, .name, .role, .split-row, .bar")]
      .filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflow !== "visible")
      .map((e) => e.textContent.trim().slice(0, 40)),
  );
  if (clipped.length) console.warn(`${path}: clipped: ${clipped.join(" | ")}`);
  const outside = await page.evaluate((box) => {
    const bad = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const n = walker.currentNode;
      if (!n.textContent.trim() || n.parentElement.closest(".later") || n.parentElement.style.left === "-9999px") continue;
      const r = document.createRange();
      r.selectNodeContents(n);
      const b = r.getBoundingClientRect();
      if (b.left < box.x || b.right > box.x + box.w || b.top < box.y || b.bottom > box.y + box.h) {
        bad.push(`${n.textContent.trim().slice(0, 30)} @${Math.round(b.left)},${Math.round(b.top)}-${Math.round(b.right)},${Math.round(b.bottom)}`);
      }
    }
    return bad;
  }, box);
  if (outside.length) console.warn(`${path}: text outside ${box.x},${box.y} ${box.w}x${box.h}: ${outside.join(" | ")}`);
}

/** Reads a written PNG back and checks its alpha: 0 outside `within`, 255 over
 *  `opaque`. Returns the bounding box of its visible pixels. */
async function checkAlpha(a) {
  const r = await page.evaluate(
    async ({ file, within, opaque, W, H }) => {
      const img = new Image();
      img.src = `/out/${file}?${Date.now()}`;
      await img.decode();
      const c = new OffscreenCanvas(W, H);
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, W, H).data;
      const inside = (rs, x, y) => rs.some((q) => x >= q.x && x < q.x + q.w && y >= q.y && y < q.y + q.h);
      let stray = 0, holes = 0;
      let x0 = W, y0 = H, x1 = -1, y1 = -1;
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const al = d[(y * W + x) * 4 + 3];
          if (al) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
          if (al && !inside(within, x, y)) stray++;
          if (al !== 255 && inside(opaque, x, y)) holes++;
        }
      }
      return { size: [img.naturalWidth, img.naturalHeight], stray, holes, box: x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } };
    },
    { file: a.file, within: a.within, opaque: a.opaque, W, H },
  );
  const problems = [];
  if (r.size[0] !== W || r.size[1] !== H) problems.push(`size ${r.size.join("x")}`);
  if (r.stray) problems.push(`${r.stray} visible pixels outside its region`);
  if (r.holes) problems.push(`${r.holes} pixels not opaque where it must be`);
  if (problems.length) throw new Error(`${a.file}: ${problems.join(", ")}`);
  return r.box;
}

const manifest = { width: W, height: H, script: `docs/.docs/demo/${relative(DEMO, V.scriptFile)}`, slides: {} };

for (const s of steps) {
  await open(`/${s.scene}.${s.step}.html`);
  await page.screenshot({ path: join(outDir, s.file), omitBackground: false });
  (manifest.slides[s.scene] ??= []).push({ file: s.file, revealAtLine: s.revealAtLine, ...(s.at ? { at: s.at } : {}), adds: s.adds });
  console.log(s.file);
}

for (const a of assets) {
  await open(`/${a.file}.html`, a.text);
  await page.screenshot({ path: join(outDir, a.file), omitBackground: true });
}
for (const a of assets) {
  const b = await checkAlpha(a);
  console.log(`${a.file}  visible ${b.x},${b.y} ${b.w}x${b.h}`);
}

const recorded = {
  bands: Object.fromEntries(assets.filter((a) => a.scene).map((a) => [a.scene, a.file])),
  who: Object.fromEntries(assets.filter((a) => a.who).map((a) => [a.who, a.file])),
  timelapse: "band-timelapse.png",
  ...(assets.some((a) => a.file === "split-frame.png") ? { split: { file: "split-frame.png", holes: SPLIT.holes } } : {}),
  plates: Object.fromEntries(assets.filter((a) => a.plate).map((a) => [a.plate, a.file])),
  ...(assets.some((a) => a.note) ? { notes: Object.fromEntries(assets.filter((a) => a.note).map((a) => [a.note, a.file])) } : {}),
  ...(assets.some((a) => a.overlay) ? { overlays: Object.fromEntries(assets.filter((a) => a.overlay).map((a) => [a.overlay, a.file])) } : {}),
};
// The background as rendered: one pixel of the first slide, away from guides and motes.
const bg = await page.evaluate(async (file) => {
  const img = new Image();
  img.src = `/out/${file}?${Date.now()}`;
  await img.decode();
  const g = new OffscreenCanvas(1, 1).getContext("2d");
  g.drawImage(img, -5, -500);
  return "#" + [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((v) => v.toString(16).padStart(2, "0")).join("");
}, steps[0]?.file ?? assets.find((a) => a.plate)?.file);
manifest.frame = { capture: FRAME.capture, band: FRAME.band, background: bg };
manifest.recorded = recorded;

writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(join(outDir, "manifest.json"), `background ${bg}`);

if (checkDir) {
  // Two test pictures: a dark terminal and a light web page, full of text.
  const dark = `<div style="position:absolute;inset:0;background:#000;color:#ededed;font:20px/28px monospace;padding:24px;overflow:hidden">${"user@lab ~/hello $ docker ps --format table<br>CONTAINER ID   IMAGE          PORTS     NAMES<br>3f2a9c1b77de   nginx:alpine   80/tcp    hello<br>".repeat(14)}</div>`;
  const light = `<div style="position:absolute;inset:0;background:#fff;color:#111;font:22px/32px sans-serif;padding:24px;overflow:hidden"><h2>Welcome to the lab</h2>${"<p>Choose a workshop, read the recording notice and start. The quick brown fox jumps over the lazy dog.</p>".repeat(16)}</div>`;
  const band = assets.find((a) => a.scene).file;
  const img = (f) => `<img src="/out/${f}" style="position:absolute;inset:0">`;
  for (const a of assets.filter((x) => !x.plate)) {
    for (const [tone, bg] of [["dark", dark], ["light", light]]) {
      // Labels of the band go on top of a band, as in the video.
      const layers = (a.onBand ? img(band) : "") + img(a.file);
      pages.set(`/check-${tone}.html`, `<!doctype html><html><body style="margin:0;width:${W}px;height:${H}px;position:relative">${bg}${layers}</body></html>`);
      await page.goto(`${ORIGIN}/check-${tone}.html`);
      await page.waitForLoadState("load");
      await page.screenshot({ path: join(checkDir, a.file.replace(/\.png$/, `.${tone}.png`)) });
    }
  }
  console.log(`checks in ${checkDir}`);
}

await browser.close();
