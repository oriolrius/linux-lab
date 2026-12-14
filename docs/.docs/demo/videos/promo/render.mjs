#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Renders the picture of the promo video frame by frame: headless Chromium
// (Playwright of ../../slides, whose browser build is installed) loads scenes.html from a fake origin (no network:
// the fonts, the page and the clip frames come from local files), and for each
// frame calls window.frame(i) and takes a 1920x1080 screenshot. The PNGs go
// straight into ffmpeg (nothing big on disk). Several pages render contiguous
// parts at the same time; the parts are joined without re-encoding.
// The browser rig of the tours shares this machine: run it under
// flock /var/tmp/linuxlab-demo/stack.lock.
//
//   node render.mjs [--workers 6]                 # video/picture.mp4
//   node render.mjs --png DIR --every 60          # one PNG every 60 frames (contact sheet)
//   node render.mjs --png DIR --frames 0,449,450  # single frames
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "../../slides/node_modules/playwright-core/index.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEMO = join(HERE, "..", "..");
const WORK = join(process.env.LLDEMO_WORK ?? "/var/tmp/linuxlab-demo", "promo");
const FONTS = join(DEMO, "..", "public", "fonts");
const ORIGIN = "http://promo.local";

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i < 0 ? d : args[i + 1]; };
const workers = Number(opt("--workers", "6"));
const pngDir = opt("--png");
const every = Number(opt("--every", "0"));
const list = opt("--frames");

const TL = JSON.parse(readFileSync(join(WORK, "timeline.json"), "utf8"));
const N = TL.frames;

const browser = await chromium.launch();
async function openPage() {
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.abort();
    const p = decodeURIComponent(url.pathname);
    const file = (f, type) => route.fulfill({ contentType: type, body: readFileSync(f) });
    if (p === "/" || p === "/scenes.html") return file(join(HERE, "scenes.html"), "text/html; charset=utf-8");
    if (p === "/scenes.css") return file(join(HERE, "scenes.css"), "text/css");
    if (p === "/scenes.js") return file(join(HERE, "scenes.js"), "text/javascript");
    if (/^\/fonts\/[\w/.-]+\.woff2$/.test(p) && !p.includes("..")) return file(join(FONTS, p.slice(7)), "font/woff2");
    if (/^\/clips\/[A-Z0-9]+\/\d{4}\.jpg$/.test(p)) return file(join(WORK, p), "image/jpeg");
    return route.fulfill({ status: 404, body: "" });
  });
  const page = await context.newPage();
  page.on("pageerror", (e) => { console.error(`page error: ${e.message}`); process.exitCode = 1; });
  await page.goto(`${ORIGIN}/scenes.html`);
  await page.evaluate((tl) => { window.TL = tl; }, TL);
  const fonts = await page.evaluate(() => window.ready);
  if (fonts.filter((f) => f.endsWith(":loaded")).length < 3) throw new Error(`Ubuntu did not load: ${fonts.join(", ")}`);
  return page;
}
const shot = async (page, i) => { await page.evaluate((k) => window.frame(k), i); return page.screenshot({ type: "png" }); };

if (pngDir) {
  mkdirSync(pngDir, { recursive: true });
  const frames = list ? list.split(",").map(Number) : Array.from({ length: Math.ceil(N / every) }, (_, k) => k * every);
  const page = await openPage();
  for (const i of frames) writeFileSync(join(pngDir, `f${String(i).padStart(5, "0")}.png`), await shot(page, i));
  console.log(`${frames.length} PNGs in ${pngDir}`);
} else {
  const out = join(WORK, "video");
  mkdirSync(out, { recursive: true });
  const per = Math.ceil(N / workers);
  const parts = [];
  const t0 = Date.now();
  await Promise.all(Array.from({ length: workers }, async (_, w) => {
    const a = w * per;
    const b = Math.min(N, a + per);
    if (a >= b) return;
    const file = join(out, `part${w}.mp4`);
    parts[w] = file;
    const ff = spawn("ffmpeg", ["-v", "error", "-y", "-f", "image2pipe", "-framerate", String(TL.fps), "-c:v", "png", "-i", "-",
      "-c:v", "libx264", "-preset", "slow", "-crf", "10", "-pix_fmt", "yuv420p", "-r", String(TL.fps), file], { stdio: ["pipe", "inherit", "inherit"] });
    const done = new Promise((res, rej) => ff.on("close", (c) => (c === 0 ? res() : rej(new Error(`ffmpeg ${c}`)))));
    const page = await openPage();
    for (let i = a; i < b; i++) {
      const png = await shot(page, i);
      if (!ff.stdin.write(png)) await new Promise((r) => ff.stdin.once("drain", r));
      if ((i - a) % 300 === 0) console.log(`worker ${w}: frame ${i} (${a}–${b - 1})`);
    }
    ff.stdin.end();
    await done;
  }));
  const listFile = join(out, "parts.txt");
  writeFileSync(listFile, parts.filter(Boolean).map((f) => `file '${f}'`).join("\n") + "\n");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", join(out, "picture.mp4")]);
  for (const f of parts.filter(Boolean)) rmSync(f);
  console.log(`picture.mp4: ${N} frames in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
await browser.close();
