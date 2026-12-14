// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// The director's core, shared by the takes of all videos (README.md here): the options,
// the clock and the marks, the voice lines (say, sayThen), the views and scenes, the
// typing and the prompt waits, the setup of the rig (the recorded windows and the
// background students), the capture, the sync proof, marks.json and take.json.
//
// The scenes of one video live in ../videos/<slug>/take.mjs: it imports this module and
// calls run({ scenes, ... }). Start a take with record/take.mjs:
//
//   node take.mjs [--video SLUG]          a full take: reset the stack, fresh profiles, capture
//   node take.mjs --rehearse              the same without capture and without a stack reset
//   node take.mjs --rehearse --from SCENE [--to SCENE]
//                                         scenes before --from run fast (no voice waits), the
//                                         rest at the real pace; --keep-lena reuses her machine
//   node take.mjs --help                  the options and the recorded scenes of the video
//   options: --seed N, --shots DIR (rehearsal: a picture of each window at each line),
//            --no-reset (keep the backoffice's data), --keep-lena (rehearsal: her machine
//            with the image already pulled; a visible clean-up runs in her tab), --out DIR
//
// Outputs (a take): OUT/master.mkv, OUT/marks.json, OUT/take.json, OUT/master.ffmpeg.log;
// OUT defaults to /var/tmp/linuxlab-demo/<slug>/recording. A rehearsal writes
// OUT/rehearsal.json (marks and times on its own clock).
//
// The live bindings below (lena, dan, lp, dp, tty, FAST, voiceFree) are read by the scenes;
// they change only here (setTty sets Lena's terminal tab).
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, statSync, copyFileSync } from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { join } from "node:path";
import * as L from "./lib.mjs";
import * as R from "./rig.mjs";
import { xconnect } from "./xflash.mjs";
import { findFlash } from "./sync.mjs";
import { DEMO, video, videoOption } from "../tools/video.mjs";

// ---------------------------------------------------------------- options

const argv = process.argv.slice(2);
export const V = video(videoOption(argv));
const flag = (k) => argv.includes(k);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const HELP = flag("--help") || flag("-h");
export const REHEARSE = flag("--rehearse");
const CAPTURE = !REHEARSE;
const SEED = Number(opt("--seed", 20261211));
export const OUT = opt("--out", V.recording);
// The background students' profiles in RAM too (rig.mjs SCRATCH).
process.env.LLDEMO_PROFILES ??= join(R.SCRATCH, "profiles");
const SHOTS = opt("--shots", null);
const RESET = !flag("--no-reset");
export const KEEP_LENA = flag("--keep-lena");
const here = new URL(".", import.meta.url).pathname;
export const SCRIPT = V.script();
const readIf = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null);
/** The voice manifest and the slides manifest of the video (null when not made yet). */
export const VOICE = readIf(join(V.voice, "manifest.json"));
export const SLIDES = readIf(join(V.slides, "manifest.json"));
export const SCENE_IDS = SCRIPT.scenes.filter((s) => s.kind !== "slide").map((s) => s.id);
const FROM = opt("--from", SCENE_IDS[0]);
const TO = opt("--to", SCENE_IDS.at(-1));

export const LAB = `https://${R.HOSTS.lab.name}/`;
export const BO = `https://${R.HOSTS.backoffice.name}/`;
export const LENA = L.persona("lena");
/** The X display and the CDP port of each recorded window. */
export const D = { student: 91, instructor: 92, aina: 93 };
const CDP = { student: 9341, instructor: 9342, aina: 9343 };
const FONT = 18;

// ---------------------------------------------------------------- clock, log, marks

export const now = R.now;
let T0 = now();
export const rel = (w) => Math.round((w - T0)) / 1000;
export const marks = [];
export const take = { video: V.slug, seed: SEED, mode: REHEARSE ? "rehearsal" : "take", started: new Date().toISOString(), steps: [], lines: {}, scenes: {}, measured: {} };
export const log = (...a) => console.log(`[${((now() - T0) / 1000).toFixed(2).padStart(7)}]`, ...a);
export function step(name, extra = {}, w = now()) {
	take.steps.push({ name, t: rel(w), ...extra });
	log(name, Object.keys(extra).length ? JSON.stringify(extra) : "");
}
export let FAST = false;
/**
 * A mark on the master's timeline. Scene and view marks go down to the frame at or before
 * them, so the scene starts on that frame. Returns the mark's time (null in a fast part).
 */
export function mark(m, w = now()) {
	if (FAST) return null;
	let t = rel(w);
	if (m.type === "scene" || m.type === "view") t = Math.floor(Math.floor(t * 30 + 1e-6) / 30 * 1000) / 1000;
	marks.push({ t, ...m });
	return t;
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
export const pause = (ms) => (FAST ? Promise.resolve() : sleep(ms));
export const until = (w) => (FAST ? Promise.resolve() : sleep(w - now()));

// Seeded randomness (mulberry32): typing rhythm and pointer paths repeat for one seed.
let rs = SEED >>> 0;
export const rand = () => { rs = (rs + 0x6d2b79f5) >>> 0; let t = rs; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// ---------------------------------------------------------------- voice lines

export const secs = (id) => { const l = VOICE?.lines[id]; if (!l) throw new Error(`no voice line ${id}`); return l.seconds; };
export const lineId = (scene, i) => `${scene}.${i}`;
/** The wall ms when the next line may start: the last line's end + 0.4 s. */
export let voiceFree = 0;
export const GAP = 420;
/**
 * Starts voice line `id` (a line mark) as soon as the last line allows, and not before
 * `atLeast` (wall ms). Returns { start, end } (wall ms).
 */
export async function say(id, { atLeast = 0 } = {}) {
	if (FAST) return { start: now(), end: now() };
	await until(Math.max(voiceFree, atLeast));
	const start = now();
	mark({ type: "line", id }, start);
	take.lines[id] = { t: rel(start), seconds: secs(id) };
	const end = start + secs(id) * 1000;
	voiceFree = end + GAP;
	log(`LINE ${id} (${secs(id)} s)`);
	shoot(`line-${id}`, 1000);
	return { start, end };
}
/**
 * Holds the voice until wall ms `w` (the next line starts at w + GAP at the earliest): for a
 * line that a scene places in a time-lapse mark itself, whose sound runs on after the
 * time-lapse ends.
 */
export function holdVoice(w) { if (!FAST) voiceFree = Math.max(voiceFree, w + GAP); }
/** Starts a line so that an action can follow it after `lead` ms, and the action not before `notBefore`. */
export async function sayThen(id, { lead = 450, notBefore = 0 } = {}) {
	const l = await say(id, { atLeast: notBefore - lead });
	await pause(lead);
	return l;
}

// ---------------------------------------------------------------- the windows

/** The recorded windows: Lena's (student), Daniel's (instructor) and Aina's (aina, a second student), with their pointers. */
export let lena, dan, lp, dp, aina, ap;
let flashers = {}, cap = null, bg = [];
/** A background student of this take by first name or user name: { context, page, persona } (null if none). */
export const backgroundStudent = (name) => bg.find((b) => b.persona.username === name || b.persona.first.toLowerCase() === name.toLowerCase()) ?? null;
/** The recorded windows of this take, left to right in the master (setup's `windows`). */
let WINDOWS = ["student", "instructor"];
/** Lena's terminal tab number. */
export let tty = null;
export const setTty = (n) => { tty = n; };
let view = null;

export function setView(v, w = now()) {
	view = v;
	mark({ type: "view", ...v }, w);
	step(`view ${v.layout} ${v.source ?? ""}`);
}
export const full = (source, w) => setView({ layout: "full", source }, w);

/** Starts a scene. Returns the time of its mark (null in a fast part). */
export function scene(id) {
	const t = mark({ type: "scene", id });
	take.scenes[id] = { start: rel(now()) };
	step(`SCENE ${id}`);
	return t;
}

/** Pictures of the recorded windows for a rehearsal (SHOTS dir), `delay` ms later. */
export function shoot(name, delay = 0) {
	if (!SHOTS || FAST) return;
	setTimeout(() => {
		for (const who of WINDOWS) {
			const d = D[who];
			const c = spawn("ffmpeg", ["-loglevel", "error", "-y", "-f", "x11grab", "-draw_mouse", "1", "-video_size", `${R.W}x${R.H}`, "-i", `:${d}`,
				"-frames:v", "1", join(SHOTS, `${name}.${who}.png`)], { stdio: "ignore", env: { ...process.env, DISPLAY: `:${d}` } });
			c.on("error", () => {});
		}
	}, delay);
}

// ---------------------------------------------------------------- typing

/** Types `text` at about 11.5 characters a second (seeded variation), no Enter. */
export async function typeText(page, text, { cps = 11.5 } = {}) {
	const base = 1000 / (FAST ? 60 : cps);
	for (const ch of text) {
		const t = now();
		await page.keyboard.type(ch);
		let d = base * (0.7 + 0.6 * rand());
		if (ch === " ") d *= 1.25;
		await sleep(d - (now() - t));
	}
}

/** Lena's (or any) terminal text after `since` characters. */
export const termText = (page, n) => L.termText(page, n);
export const PROMPT = /(\$|#)\s*$/;
/** Waits (50 ms polls) until terminal n shows a prompt after `since` chars. Returns wall ms. */
export async function promptAfter(page, n, since, timeout = 600_000) {
	const t0 = now();
	for (;;) {
		const t = (await termText(page, n)).slice(since);
		const lines = t.split("\n").map((l) => l.trimEnd()).filter(Boolean);
		if (lines.length && PROMPT.test(lines.at(-1))) return now();
		if (now() - t0 > timeout) throw new Error(`no prompt after ${timeout} ms: ${lines.slice(-3).join(" | ")}`);
		await sleep(50);
	}
}

/**
 * Types a command in Lena's terminal tab, a short pause, Enter, and waits for the prompt.
 * Returns { tType, tEnter, tOut, output } (wall ms).
 */
export async function lenaCmd(text, { timeout } = {}) {
	const tType = now();
	await typeText(lena.page, text);
	await pause(350 + 200 * rand());
	const since = (await termText(lena.page, tty)).length;
	const tEnter = now();
	await lena.page.keyboard.press("Enter");
	const tOut = await promptAfter(lena.page, tty, since, timeout);
	const output = (await termText(lena.page, tty)).slice(since);
	step(`cmd "${text}"`, { typing: rel(tType), enter: rel(tEnter), prompt: rel(tOut), ms: Math.round(tOut - tEnter) });
	return { tType, tEnter, tOut, output };
}

/** Daniel types in Lena's terminal through the player (control on), then Enter; waits for her prompt. */
export async function danCmd(text) {
	await dan.page.locator("dialog.terminal-dialog[open] .screen").focus();
	const tType = now();
	await typeText(dan.page, text);
	await pause(350 + 200 * rand());
	const since = (await termText(lena.page, tty)).length;
	const tEnter = now();
	await dan.page.keyboard.press("Enter");
	const tOut = await promptAfter(lena.page, tty, since, 60_000);
	step(`daniel cmd "${text}"`, { typing: rel(tType), enter: rel(tEnter), prompt: rel(tOut) });
	return { tType, tEnter, tOut };
}

// ---------------------------------------------------------------- setup

/** The class of the first video: four students online in the background, in mixed workshops. */
export const CLASS = [
	{ name: "aina", practice: "Linux shell" },
	{ name: "marc", practice: "Networking" },
	{ name: "yuki", practice: "Containers" },
	{ name: "omar", practice: "Linux shell" },
];
/** Common browsers for the background students (the backoffice shows the user agent; the default says "HeadlessChrome"). */
export const UA = {
	win: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36",
	mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36",
	linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36",
};

/**
 * The rig: the stack reset, the displays, the background students (headless), then the
 * recorded windows. `windows`: "student" (Lena), "instructor" (Daniel), "aina" (Aina Puig, a
 * second student: her own Chrome, lab.campus.example on her port; she starts on a new tab, or
 * `startAina(aina, ap)`). Daniel starts
 * on the Live overview scrolled to the table, Lena on a new tab (`studentUrl`); a video can
 * pass its own `startInstructor(dan, dp)` or `startStudent(lena, lp)`.
 */
async function setup({ windows, background, studentUrl = "chrome://newtab", startInstructor, startStudent, startAina }) {
	mkdirSync(OUT, { recursive: true });
	if (SHOTS) mkdirSync(SHOTS, { recursive: true });
	if (RESET) {
		step("stack reset");
		execFileSync(join(DEMO, "stack/down.sh"), ["--reset"], { stdio: "inherit" });
		execFileSync(join(DEMO, "stack/up.sh"), [], { stdio: "inherit" });
	}
	for (const w of windows) if (!(await R.portFree(CDP[w]))) throw new Error(`port ${CDP[w]} is in use`);
	for (const w of windows) await R.startXvfb(D[w]);
	for (const w of windows) flashers[w] = await xconnect(D[w]);

	// The class: students online in the background (headless, their own ports).
	for (const s of background) {
		const b = await L.launch(s.name, { fresh: true, hideBrand: true, ...(s.userAgent ? { userAgent: s.userAgent } : {}) });
		await L.openLab(b.page, b.persona.url, { practice: s.practice });
		bg.push(b);
	}
	for (const b of bg) await L.waitForLab(b.page);
	if (background.length) step("background students online", { workshops: background.map((s) => s.practice) });

	if (windows.includes("instructor")) {
		// Daniel: the Live overview, scrolled to the table.
		dan = await R.startChrome("daniel", D.instructor, CDP.instructor, { fresh: true, url: "about:blank" });
		dp = new R.Pointer(D.instructor, dan.page, rand);
		await R.closeFlagBar(dan, dp);
		if (startInstructor) await startInstructor(dan, dp);
		else {
			await dan.page.goto(`${BO}#/`, { waitUntil: "domcontentloaded" });
			await L.openOverview(dan.page, BO, { online: bg.length });
			await dan.page.bringToFront();
			await dp.calibrate();
			await scrollOverview();
			await dp.park(R.W - 40, 760, 0.3);
		}
	}

	if (windows.includes("student")) {
		// Lena: a new tab, nothing else.
		lena = await R.startChrome("lena", D.student, CDP.student, { fresh: !KEEP_LENA, fontSize: FONT, noInstall: true, url: studentUrl });
		lp = new R.Pointer(D.student, lena.page, rand);
		await R.closeFlagBar(lena, lp);
		if (startStudent) await startStudent(lena, lp);
		else if (dp) {
			lp.ox = dp.ox; lp.oy = dp.oy; // the same window layout on both displays
			await lp.park(R.W - 90, R.H - 120, 0.3);
		} else {
			// No instructor window to copy the layout from: calibrate on the start page (the
			// first scene calibrates again on the lab page).
			await lp.calibrate().catch((e) => step("pointer calibration on the start page failed", { error: String(e.message ?? e) }));
			await lp.park(R.W - 90, R.H - 120, 0.3);
		}
	}
	if (windows.includes("aina")) {
		if (background.some((s) => /^aina/i.test(s.name))) throw new Error("Aina is a recorded window: not in background too");
		aina = await R.startChrome("aina", D.aina, CDP.aina, { fresh: true, fontSize: FONT, noInstall: true, url: "chrome://newtab" });
		ap = new R.Pointer(D.aina, aina.page, rand);
		await R.closeFlagBar(aina, ap);
		if (startAina) await startAina(aina, ap);
		else {
			const ref = dp ?? lp;
			if (ref) { ap.ox = ref.ox; ap.oy = ref.oy; } else await ap.calibrate().catch(() => {});
			await ap.park(R.W - 90, R.H - 120, 0.3);
		}
	}
	take.versions = versions();
	const p = dp ?? lp ?? ap;
	take.pointerOrigin = { x: p.ox, y: p.oy };
	step("setup done", { pointerOrigin: take.pointerOrigin });
}

/** Scrolls Daniel's overview so that "Online students" and its table fill the window. */
export async function scrollOverview() {
	await dan.page.evaluate(() => {
		const h = [...document.querySelectorAll("h2")].find((e) => /Online students/.test(e.textContent));
		if (h) scrollTo(0, scrollY + h.getBoundingClientRect().top - 18);
	});
}

function versions() {
	const v = (cmd, args) => { try { return execFileSync(cmd, args).toString().trim().split("\n")[0]; } catch { return null; } };
	return {
		chrome: v(R.CHROME, ["--version"]), ffmpeg: v("ffmpeg", ["-version"]), node: process.version,
		playwright: JSON.parse(readFileSync(join(here, "node_modules/playwright-core/package.json"), "utf8")).version,
		xvfb: v("dpkg-query", ["-W", "-f", "${Version}", "xvfb"]), xdotool: (() => { try { return R.xdo(D[WINDOWS[0]], ["version"]); } catch { return null; } })(),
		stack: execFileSync("docker", ["ps", "--filter", "name=lldemo-", "--format", "{{.Names}}={{.Image}}"]).toString().trim().split("\n").sort(),
	};
}

// ---------------------------------------------------------------- helpers for scenes

/** The geometry (device px) of Chrome's native <select> popup window on a display, or null. */
export function popupGeometry(display) {
	const out = execFileSync("xwininfo", ["-root", "-children"], { env: { ...process.env, DISPLAY: `:${display}` } }).toString();
	for (const line of out.split("\n")) {
		const m = line.match(/^\s+0x[0-9a-f]+ \(has no name\): \(\)\s+(\d+)x(\d+)\+(-?\d+)\+(-?\d+)/);
		if (m && Number(m[1]) > 200 && Number(m[2]) > 60) return { w: Number(m[1]), h: Number(m[2]), x: Number(m[3]), y: Number(m[4]) };
	}
	return null;
}

/** The CSS box of the last occurrence of `text` in an element's text nodes, or null. */
export async function textBox(page, sel, text) {
	return page.evaluate(([sel, text]) => {
		const root = document.querySelector(sel);
		if (!root) return null;
		const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		let found = null;
		for (let n = tw.nextNode(); n; n = tw.nextNode()) {
			const i = n.textContent.indexOf(text);
			if (i >= 0) found = [n, i];
		}
		if (!found) return null;
		const r = document.createRange();
		r.setStart(found[0], found[1]);
		r.setEnd(found[0], found[1] + text.length);
		const b = r.getBoundingClientRect();
		return { x: b.x, y: b.y, w: b.width, h: b.height };
	}, [sel, text]);
}

/**
 * The split view's crops: the last rows of Lena's terminal (a) and of Daniel's player (b),
 * each for a hole of 1920 x 456, with the letters at the same height and the text's left
 * edges at the same place. Device px of each source.
 */
export async function splitCrops() {
	const holes = SLIDES.recorded.split.holes;
	// Text rows of an element: from the boxes of its text (no DOM assumptions): the left
	// edge, the bottom of the last row, and the row pitch.
	const rows = (page, sel) => page.evaluate((sel) => {
		const root = document.querySelector(sel);
		const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		const tops = new Set();
		let left = Infinity, bottom = 0;
		for (let n = tw.nextNode(); n; n = tw.nextNode()) {
			if (!n.textContent.trim()) continue;
			const r = document.createRange();
			r.selectNodeContents(n);
			for (const b of r.getClientRects()) {
				if (b.width === 0 || b.height === 0) continue;
				tops.add(Math.round(b.top * 4) / 4);
				left = Math.min(left, b.left);
				bottom = Math.max(bottom, b.bottom);
			}
		}
		const t = [...tops].sort((x, y) => x - y);
		const d = t.slice(1).map((x, i) => x - t[i]).filter((x) => x > 4).sort((x, y) => x - y);
		const box = root.getBoundingClientRect();
		return { left, bottom, pitch: d[Math.floor(d.length / 2)], box: { x: box.x, y: box.y, w: box.width, h: box.height } };
	}, sel);
	const a = await rows(lena.page, `#term-${tty}`);
	const b = await rows(dan.page, "dialog.terminal-dialog[open] .ap-term");
	const dev = (p, g) => ({ left: p.ox + g.left * R.SCALE, bottom: p.oy + g.bottom * R.SCALE, pitch: g.pitch * R.SCALE, boxBottom: p.oy + (g.box.y + g.box.h) * R.SCALE });
	const A = dev(lp, a), B = dev(dp, b);
	const k = A.pitch / B.pitch; // scale of b's pixels in the output
	const pad = 14; // below the last row
	const cropA = { x: 0, y: Math.round(Math.min(A.boxBottom, A.bottom + pad) - holes.a.h), w: holes.a.w, h: holes.a.h };
	cropA.y = Math.max(0, Math.min(R.H - cropA.h, cropA.y));
	const wB = Math.round(holes.b.w / k), hB = Math.round(holes.b.h / k);
	// The same output position for the left text edge and for the last row's bottom.
	const outLeft = A.left - cropA.x, outBottom = A.bottom - cropA.y;
	const cropB = { x: Math.round(B.left - outLeft / k), y: Math.round(B.bottom - outBottom / k), w: wB, h: hB };
	cropB.x = Math.max(0, Math.min(R.W - wB, cropB.x));
	cropB.y = Math.max(0, Math.min(R.H - hB, cropB.y));
	return { a: cropA, b: cropB, rows: { a: A, b: B }, scaleB: Math.round(k * 1000) / 1000 };
}

// ---------------------------------------------------------------- the take

/** Total time (s) in which every task of the host waited for I/O (/proc/pressure/io, "full"). */
function ioStall() {
	try { return Number(/full .*total=(\d+)/.exec(readFileSync("/proc/pressure/io", "utf8"))[1]) / 1e6; } catch { return null; }
}

async function main(config) {
	await setup(config);
	const io0 = ioStall();
	if (CAPTURE) {
		// Captured in RAM (rig.mjs SCRATCH), moved to OUT after the stop.
		mkdirSync(R.SCRATCH, { recursive: true });
		cap = await R.startCapture(join(R.SCRATCH, "master.mkv"), WINDOWS.map((w) => D[w]));
		T0 = cap.t0;
		take.captureT0 = cap.t0;
		step("capture started");
		await sleep(2000);
		take.sync = { start: await flash() };
		await sleep(800);
	} else T0 = now();
	const fromI = SCENE_IDS.indexOf(FROM), toI = SCENE_IDS.indexOf(TO);
	for (const [i, sid] of SCENE_IDS.entries()) {
		if (i > toI) break;
		FAST = i < fromI;
		await config.scenes[sid]();
		if (!FAST) take.scenes[sid].end = rel(now());
	}
	FAST = false;
	if (io0 != null) take.ioStallS = Math.round((ioStall() - io0) * 100) / 100;
	if (CAPTURE) {
		await sleep(600);
		take.sync.end = await flash();
		await sleep(1200);
		const ex = await cap.stop();
		step("capture stopped", ex);
		moveCapture();
	}
}

/** Moves the master and its ffmpeg log from SCRATCH to OUT (once). */
function moveCapture() {
	if (!cap || cap.moved) return;
	for (const f of ["master.mkv", "master.ffmpeg.log"]) {
		const src = join(R.SCRATCH, f);
		if (!existsSync(src)) continue;
		copyFileSync(src, join(OUT, f));
		rmSync(src);
	}
	cap.logFile = join(OUT, "master.ffmpeg.log");
	cap.moved = true;
}

async function flash() {
	const times = await Promise.all(WINDOWS.map((w) => flashers[w].flash()));
	const out = Object.fromEntries(WINDOWS.map((w, i) => [w, rel(times[i])]));
	step("sync flash", out);
	return out;
}

/** After a take: the flashes in the file, the video's own changes of the marks, marks.json. */
function finish(config) {
	const master = join(OUT, "master.mkv");
	const sorted = [...marks].sort((a, b) => a.t - b.t);
	// The video's own changes of the sorted marks (the first video: the s05 time-lapse).
	config.adjustMarks?.(sorted);
	const marksFile = {
		version: 1,
		recording: { file: "master.mkv", fps: 30, width: R.W * WINDOWS.length, height: R.H },
		sources: Object.fromEntries(WINDOWS.map((w, i) => [w, { x: i * R.W, y: 0, w: R.W, h: R.H }])),
		marks: sorted.sort((a, b) => a.t - b.t),
	};
	if (CAPTURE) {
		// Sync proof: the first magenta frame of each source near each flash.
		const proof = {};
		for (const k of ["start", "end"]) {
			proof[k] = {};
			for (const [i, src] of WINDOWS.entries()) {
				const x = i * R.W;
				const exp = take.sync[k][src];
				const f = findFlash(master, x, R.W, exp);
				proof[k][src] = { logged: exp, frame: f?.frame ?? null, frameTime: f ? Math.round(f.t * 1000) / 1000 : null, offsetFrames: f ? Math.round((f.t - exp) * 30 * 100) / 100 : null };
			}
		}
		take.sync.proof = proof;
		take.capture = R.captureStats(cap.logFile);
		take.capture.file = { bytes: statSync(master).size, ...probe(master) };
		writeFileSync(join(OUT, "marks.json"), JSON.stringify(marksFile, null, 1) + "\n");
		writeFileSync(join(OUT, "take.json"), JSON.stringify({ ...take, marks: marksFile.marks.length }, null, 1) + "\n");
		console.log("SYNC", JSON.stringify(proof));
	} else {
		writeFileSync(join(OUT, "rehearsal.json"), JSON.stringify({ ...take, marksFile }, null, 1) + "\n");
	}
}

function probe(file) {
	const j = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-count_packets", "-show_entries", "stream=pix_fmt,width,height,r_frame_rate,nb_read_packets:format=duration", "-of", "json", file]).toString());
	const s = j.streams[0];
	return { pixFmt: s.pix_fmt, width: s.width, height: s.height, rate: s.r_frame_rate, frames: Number(s.nb_read_packets), duration: Number(j.format.duration) };
}

function usage(config) {
	console.log(`node take.mjs [--video SLUG] [--rehearse] [--from SCENE] [--to SCENE] [--seed N] [--shots DIR]
             [--no-reset] [--keep-lena] [--out DIR]

video ${V.slug} (${V.takeFile})
  windows     ${config.windows.join(", ")} (left to right in the master)
  background  ${config.background.map((s) => `${s.name} (${s.practice})`).join(", ") || "none"}
  output      ${OUT}
  voice       ${join(V.voice, "manifest.json")}${VOICE ? "" : " (missing)"}
  slides      ${join(V.slides, "manifest.json")}${SLIDES ? "" : " (missing)"}
recorded scenes:`);
	for (const id of SCENE_IDS) console.log(`  ${id}${config.scenes[id] ? "" : "   (no scene function)"}`);
}

/**
 * Runs the take of a video. config:
 *   scenes       { "<scene id>": async () => {...} } for every recorded scene of the script
 *   windows      the recorded windows, left to right ("aina": a third, Aina's): ["student", "instructor"] (default),
 *                ["student"] or ["instructor"]
 *   background   the students that run headless in the background: [{ name, practice, userAgent? }]
 *                (default: none; CLASS is the class of the first video)
 *   studentUrl, startInstructor(dan, dp), startStudent(lena, lp): see setup
 *   adjustMarks(sorted)   changes the sorted marks before marks.json is written
 */
export async function run(config) {
	config = { windows: ["student", "instructor"], background: [], ...config };
	WINDOWS = config.windows;
	if (!WINDOWS.length || WINDOWS.some((w) => !D[w])) throw new Error(`windows: "student" and/or "instructor", not ${JSON.stringify(WINDOWS)}`);
	if (HELP) { usage(config); process.exit(0); }
	const missing = SCENE_IDS.filter((id) => !config.scenes[id]);
	if (missing.length) throw new Error(`${V.takeFile}: no scene function for ${missing.join(", ")}`);
	if (!SCENE_IDS.includes(FROM) || !SCENE_IDS.includes(TO)) throw new Error(`--from/--to: one of ${SCENE_IDS.join(", ")}`);
	if (CAPTURE && (FROM !== SCENE_IDS[0] || TO !== SCENE_IDS.at(-1))) throw new Error("a take with capture records all scenes: use --rehearse for --from/--to");
	if (!VOICE) throw new Error(`no voice manifest: ${join(V.voice, "manifest.json")} (make the voices first)`);
	if (!SLIDES) throw new Error(`no slides manifest: ${join(V.slides, "manifest.json")} (render the slides first)`);

	let failed = null;
	try {
		await main(config);
	} catch (e) {
		failed = e;
		console.error("TAKE FAILED:", e);
		take.error = String(e?.stack ?? e);
		if (cap?.alive()) await cap.stop();
		moveCapture();
	}
	try { finish(config); } catch (e) { console.error("finish:", e); take.error = (take.error ?? "") + "\nfinish: " + e; }
	if (failed && CAPTURE) writeFileSync(join(OUT, "take.json"), JSON.stringify(take, null, 1) + "\n");
	for (const b of bg) await b.context.close().catch(() => {});
	for (const c of [lena, dan, aina]) await c?.browser?.close().catch(() => {});
	R.killAll();
	process.exit(failed ? 1 : 0);
}
