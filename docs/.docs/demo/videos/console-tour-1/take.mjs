// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// The scenes of "Linux Lab: Your first session" (script.json here), in one continuous take
// of Lena's window and Daniel's (scene s03, Get help). Lena joins her Containers workshop,
// installs the editor from the catalogue, builds a small course site and serves it from a
// container, opens the public student guide in the Web window, asks her assistant about an
// error, gets help from Daniel, and finds her work again after a cold reload.
// The core (clock, marks, voice lines, setup, capture, sync proof) is
// ../../record/director.mjs (../../record/README.md).
//
//   cd docs/.docs/demo/record && node take.mjs --video console-tour-1 --keep-lena --no-reset [options]
//
// Lena's Chrome profile must be the warm profile of the take (her page booted once off
// camera: the course image cached, Node.js installed for her assistant, no l3afpad, no
// tree, no ~/field-guide): restore it into $LLDEMO_SCRATCH/chrome/lena before the take and
// pass --keep-lena. The stack must be fresh (down.sh --reset, up.sh), with the class data
// (record/prepare-class.mjs) and aws/step.sh reset console.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import * as L from "../../record/lib.mjs";
import * as R from "../../record/rig.mjs";
import {
	BO, D, FAST, GAP, LAB, holdVoice, LENA, OUT, SCENE_IDS, dan, dp, full, lena, lineId, lp, mark, marks, now, pause, promptAfter,
	rand, rel, run, say, sayThen, scene, secs, setTty, setView, shoot, sleep, splitCrops, step, take, termText, textBox, typeText,
	until, voiceFree,
} from "../../record/director.mjs";

const S = Object.fromEntries(SCENE_IDS.map((id) => [id.slice(0, 3), id]));
const PLAYER = "dialog.terminal-dialog[open]";
const warn = (w) => { take.warnings = [...(take.warnings ?? []), w]; console.warn("WARN", w); };

/** The handout that Lena drops on her exercise shell (script.json s02, action 2). */
const HANDOUT = "<h1>Field guide</h1>\n<p>Notes for the Containers class.</p>\n";
/** The question that Lena types into Codewhale (script.json s03, action 2). */
const QUESTION = 'Docker says "No such container: guid". What did I get wrong?';
/** The page of the public student guide (script.json s02, action 10). */
const GUIDE = "https://linuxlab.oriolrius.me/teaching/first-lab";

// Lena's page, demo only: the "campus" desktop theme ("Campus" in Settings; the rig's
// hideBrand hides the logo, photo and fonts of the deployment's brand pack) with the
// default wallpaper; one CPU (the Kubernetes tile is dim only then); the
// sandbox card folded (no lease in this file); Settings'
// photo grid hidden (its thumbnails would fail to load here).
const LENA_INIT = `(() => {
  try {
    if (!localStorage.getItem("kw.desktop-theme")) localStorage.setItem("kw.desktop-theme", "campus");
    if (!localStorage.getItem("kw.desktop")) localStorage.setItem("kw.desktop", JSON.stringify({ wallpaper: { kind: "default" } }));
    const s = JSON.parse(localStorage.getItem("kw.settings") || "{}");
    if (s.cpus !== "1") { s.cpus = "1"; localStorage.setItem("kw.settings", JSON.stringify(s)); }
    localStorage.setItem("kw.campus-aws-folded", "1");
  } catch {}
  const css = '#pane-desktop div:has(> button[aria-label^="Photo by"]) { display: none !important; }';
  const add = () => { const s = document.createElement("style"); s.id = "lldemo-console-tour"; s.textContent = css; (document.head || document.documentElement).append(s); };
  if (document.head) add(); else document.addEventListener("DOMContentLoaded", add);
})();`;

// ---------------------------------------------------------------- helpers

const P = () => lena.page;
/** The terminals of Lena's page. */
const terms = () => P().evaluate(() => window.KW.windows.list());
/** The windows of Lena's desktop (the window manager's list). */
const wins = () => P().evaluate(() => window.KW.wm.list().map((w) => ({ id: w.id, title: w.title, app: w.app, x: w.x, y: w.y, w: w.w, h: w.h, state: w.state, min: w.minimized })));
/** The box (CSS px) of a window's element, by window id. */
/** A terminal's element: the console (0) is #term, the others #term-N (wterms.ts). */
const termSel = (n) => (Number(n) === 0 ? "#term" : `#term-${n}`);
const css = (id) => `#win-${id.replace(/([^a-zA-Z0-9_-])/g, "\\$1")}`;
const box = (id) => P().locator(css(id)).boundingBox();
const park = (x = R.W - 70, y = R.H - 150, dur) => lp.park(x, y, FAST ? 0.1 : dur);
const select = (n) => P().evaluate((n) => window.KW.windows.select(n), n);

/** A drag with the real X pointer of Lena's display: press, move (eased), release. CSS px. */
async function drag(from, to, { dur = 0.9, hold = 350 } = {}) {
	await lp.move(from.x, from.y);
	await pause(150);
	R.xdo(D.student, ["mousedown", "1"]);
	await pause(120);
	await lp.move(from.x + (to.x - from.x) * 0.08, from.y + (to.y - from.y) * 0.08, FAST ? 0.05 : 0.15);
	await lp.move(to.x, to.y, FAST ? 0.1 : dur);
	await pause(hold);
	R.xdo(D.student, ["mouseup", "1"]);
}

/** Types a command in terminal n, Enter, waits for the prompt. Returns { tType, tEnter, tOut, output }. */
async function cmd(n, text, { timeout = 120_000, cps } = {}) {
	const tType = now();
	await typeText(P(), text, cps ? { cps } : undefined);
	await pause(350 + 200 * rand());
	const since = (await termText(P(), n)).length;
	const tEnter = now();
	await P().keyboard.press("Enter");
	const tOut = await promptAfter(P(), n, since, timeout);
	const output = (await termText(P(), n)).slice(since);
	step(`cmd ${n} "${text}"`, { typing: rel(tType), enter: rel(tEnter), prompt: rel(tOut), ms: Math.round(tOut - tEnter) });
	return { tType, tEnter, tOut, output };
}

/** A shortened wait: a time-lapse mark from `a` to `b` (wall ms) shown in `dur` s with a label "<what> · <elapsed>". */
function lapse(a, b, what, { dur = 2, lines = [] } = {}) {
	if (FAST) return null;
	const t = Math.round(rel(a) * 1000) / 1000, to = Math.round(rel(b) * 1000) / 1000;
	if (to - t < dur + 1) return null;
	const label = `${what} · ${fmtS(to - t)}`;
	const m = { t, type: "timelapse", to, dur, label, lines };
	marks.push(m);
	take.lapses = [...(take.lapses ?? []), { t, to, dur, label }];
	step("time-lapse", { t, to, label });
	return m;
}
const fmtS = (s) => (s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${String(Math.round(s % 60)).padStart(2, "0")} s`);
/** An overlay (a badge of script.json "overlays") from `a` to `b` (wall ms). */
function overlay(key, a, b) {
	if (FAST) return;
	marks.push({ t: Math.round(rel(a) * 1000) / 1000, type: "overlay", overlay: key, to: Math.round(rel(b) * 1000) / 1000 });
}

/** Waits (polling) until fn() is truthy; returns its value. */
async function waitFor(fn, { timeout = 60_000, every = 200, what = "condition" } = {}) {
	const t0 = now();
	for (;;) {
		const v = await fn();
		if (v) return v;
		if (now() - t0 > timeout) throw new Error(`timeout: ${what}`);
		await sleep(every);
	}
}

/** The ask dialog of the page (ui.ask): its OK button by name. */
const askButton = (name) => P().locator("dialog[open]").getByRole("button", { name, exact: true });

/** The lines (the take's measured facts) for notes.md. */
const measured = (k, v) => { take.measured[k] = v; step(`measured ${k}`, typeof v === "object" ? v : { v }); };

// ---------------------------------------------------------------- the start of the windows

/** Lena: the lab page at the welcome form (her machine boots behind it), pointer calibrated. */
async function startStudent(chrome, pointer) {
	await chrome.context.addInitScript({ content: LENA_INIT });
	await chrome.page.goto(LAB, { waitUntil: "domcontentloaded", timeout: 60_000 });
	const seat = chrome.page.locator("dialog.kw-welcome:has(#kw-seat-title)");
	const dlg = chrome.page.locator("dialog.kw-welcome:has(#kw-welcome-title)");
	await seat.or(dlg).first().waitFor({ state: "visible", timeout: 120_000 });
	if (await seat.isVisible()) {
		await seat.getByRole("button", { name: "Use this window" }).click();
		await dlg.waitFor({ state: "visible", timeout: 60_000 });
	}
	await dlg.locator("p.note").waitFor({ state: "visible" });
	// The machine boots behind the form: its prompt, then the assistant's tab.
	await chrome.page.waitForFunction(() => !!window.KW?.windows, null, { timeout: 120_000 });
	await L.waitForPrompt(chrome.page, { n: 0, timeout: 120_000 });
	await chrome.page.waitForFunction(() => window.KW.windows.list().some((t) => t.name === "codewhale"), null, { timeout: 240_000 }).catch(() => step("no codewhale tab before the take"));
	await chrome.page.waitForFunction(() => !!window.KW?.wm?.get?.("terminal-1"), null, { timeout: 60_000 });
	await L.placeTerminal(chrome.page, { x: 230, y: 8, w: 1040, h: 470 });
	await chrome.page.evaluate(() => document.fonts.ready);
	take.pointerOriginLab = await pointer.calibrate();
	await pointer.park(R.W - 90, R.H - 120, 0.3);
	step("welcome form ready", { practice: await dlg.locator('select[name="practice"]').inputValue() });
}

/** Daniel: the backoffice's Live overview, scrolled to the online students. */
async function startInstructor(chrome, pointer) {
	await chrome.page.goto(`${BO}#/`, { waitUntil: "domcontentloaded" });
	await chrome.page.getByRole("heading", { level: 1, name: "Live overview" }).waitFor({ timeout: 30_000 });
	await chrome.page.bringToFront();
	await pointer.calibrate();
	await pointer.park(R.W - 40, 760, 0.3);
}

// ---------------------------------------------------------------- s00 Join

async function s00() {
	const id = S.s00;
	scene(id);
	full("student");
	const t0 = now();
	const dlg = P().locator("dialog.kw-welcome:has(#kw-welcome-title)");
	// The plate in place of the school's sign-in, while the narrator's first line plays.
	const l0 = await say(lineId(id, 0), { atLeast: t0 + 800 });
	if (!FAST) marks.push({ t: Math.round(rel(t0) * 1000) / 1000, type: "plate", plate: "demo", dur: Math.round((l0.end - t0) / 1000 * 1000) / 1000 + 0.3 });
	await until(l0.end + 300);
	// Line 1: Lena; the pointer on her name and address.
	const l1 = await sayThen(lineId(id, 1), { lead: 600 });
	await lp.moveTo(dlg.locator("dl.who dd").first(), { fx: 0.6, fy: 0.9, dy: 6 });
	await until(l1.end - 200);
	// Action 2: the workshop already chosen, then the recording notice.
	const l2 = await sayThen(lineId(id, 2), { lead: 700 });
	await lp.moveTo(dlg.locator('select[name="practice"]'), { fx: 0.35, fy: 1.0, dy: 8 });
	await until(l2.start + secs(lineId(id, 2)) * 620);
	await lp.moveTo(dlg.locator("p.note"), { fx: 0.85, fy: 1.0, dy: 6 });
	const l3 = await say(lineId(id, 3));
	await until(l3.end + 200);
	// Action 3: Start.
	const start = dlg.locator('button[type="submit"]');
	await lp.moveTo(start, { fx: 0.45, fy: 0.55 });
	await pause(300);
	const before = await termText(P(), 0);
	await lp.click(60);
	const tStart = now();
	step("Start");
	await dlg.waitFor({ state: "detached", timeout: 30_000 });
	const tGone = now();
	await L.waitForPrompt(P(), { n: 0, timeout: 60_000 });
	measured("startToPrompt", { clickToFormGone: Math.round(tGone - tStart), promptBefore: /\$\s*$/.test(before.trimEnd()) });
	await park(R.W - 70, R.H - 150, 0.4);
	// The console in front (the assistant's tab may have come forward at boot).
	const cw = (await terms()).find((t) => t.name === "codewhale");
	if (cw?.current) { await lp.clickOn(P().locator("#term-tab-0"), { fx: 0.5, fy: 0.5 }); await park(R.W - 70, R.H - 150, 0.4); }
	else await select(0);
	// The boot summary, only while its lines play (v1.20.1 writes it once, before the network
	// and the assistant settle: the pointer stays on the two recording services).
	await sayThen(lineId(id, 4), { notBefore: tStart + 1200, lead: 500 });
	const pos = await textBox(P(), "#term-0", "asciinema");
	if (pos) await lp.move(pos.x + pos.w + 14, pos.y + pos.h * 0.6, 0.6);
	const l5 = await sayThen(lineId(id, 5), { lead: 500 });
	const pk = await textBox(P(), "#term-0", "Kurento");
	if (pk) await lp.move(pk.x + pk.w + 14, pk.y + pk.h * 0.6, 0.6);
	await until(l5.end + 200);
	// Action 4: the time from Start to the prompt (an edit caption), the boot behind the form.
	const tCap = now();
	const l6 = await sayThen(lineId(id, 6), { lead: 300 });
	const pb = await textBox(P(), "#term-0", "Booted in");
	if (pb) await lp.move(pb.x + pb.w + 60, pb.y + pb.h * 0.6, 0.6);
	const l7 = await say(lineId(id, 7));
	await until(l7.end - 300);
	overlay("boot", tCap, now() + 300);
	// The assistant's tab and its input, briefly.
	if (cw) await lp.clickOn(P().locator(`#term-tab-${cw.n}`), { fx: 0.5, fy: 0.5 });
	await park(R.W - 70, R.H - 150);
	await until(l7.end + 900);
	// Action 5: her name, the account menu.
	const who = P().locator("#campus-who");
	await sayThen(lineId(id, 8), { lead: 1600 });
	await lp.moveTo(P().locator(".campus-rec"), { fx: 0.5, fy: 1.0, dy: 6 });
	await pause(900);
	await lp.clickOn(who, { fx: 0.4, fy: 0.5 });
	await P().locator("#campus-account").waitFor({ state: "visible", timeout: 10_000 });
	await lp.moveTo(P().locator("#campus-account .campus-acct-facts"), { fx: 0.95, fy: 1.0, dy: 10 });
	await until(voiceFree + 600);
	R.xdo(D.student, ["key", "Escape"]);
	await pause(500);
	// Action 6: the assistant's tab (in front), then the console: the kernel and the system.
	const l9 = await sayThen(lineId(id, 9), { lead: 900 });
	await lp.moveTo(P().locator(cw ? `#term-tab-${cw.n}` : "#term-tab-0"), { fx: 0.5, fy: 1.0, dy: 8 });
	await until(l9.start + secs(lineId(id, 9)) * 450);
	await lp.clickOn(P().locator("#term-tab-0"), { fx: 0.5, fy: 0.5 });
	await park(R.W - 70, R.H - 150);
	await pause(300);
	await P().keyboard.press("Control+L"); // a clear screen for the two checks
	await pause(400);
	const r = await cmd(0, "uname -r && cat /etc/os-release");
	if (!/7\.3/.test(r.output) || !/Debian GNU\/Linux 13/.test(r.output)) warn(`uname/os-release: ${r.output.slice(0, 200)}`);
	const l10 = await say(lineId(id, 10), { atLeast: r.tOut + 700 });
	const kr = await textBox(P(), "#term-0", "7.3");
	if (kr) await lp.move(kr.x + kr.w + 30, kr.y + kr.h * 0.6, 0.6);
	await until(l10.end + 500);
}

/** Opens the launcher from the Dock (a real click), then a click in its search field: the first
 * real press after the Dock's goes to the launcher's backdrop (closing it) otherwise. */
async function openLauncher() {
	await lp.clickOn(P().locator("#dock-launcher"));
	await P().locator("#launcher").waitFor({ state: "visible", timeout: 10_000 });
	await sleep(400);
	await lp.clickOn(P().locator("#launcher input").first(), { fx: 0.35, fy: 0.5 });
	await sleep(300);
}

// ---------------------------------------------------------------- s01 The apps of the course

/** Opens a launcher folder (a real click) and returns the folder's tile of `app`. */
async function folder(name) {
	const open = P().locator("#launcher-folder");
	const want = { desktop: "Desktop", linux: "Linux" }[name] ?? name;
	// The launcher may be closed (an Escape too many), or come back with a folder open:
	// the right one stays, another closes first.
	if (!(await P().locator("#launcher").isVisible().catch(() => false))) await openLauncher();
	if (await open.isVisible().catch(() => false)) {
		if ((await open.getAttribute("aria-label")) === want) { await sleep(400); return; }
		// Another folder: it may be closing already (an Escape just before); a second Escape closes the launcher.
		if (!(await open.waitFor({ state: "hidden", timeout: 1500 }).then(() => true, () => false))) R.xdo(D.student, ["key", "Escape"]);
		await sleep(400);
		if (!(await P().locator("#launcher").isVisible().catch(() => false))) {
			await openLauncher();
		}
	}
	for (let i = 0; ; i++) {
		await lp.clickOn(P().locator(`#launcher [data-folder="${name}"]`), { fx: 0.5, fy: 0.4 });
		if (await open.waitFor({ state: "visible", timeout: 3000 }).then(() => true, () => false)) break;
		if (i === 2) throw new Error(`the launcher's ${name} folder does not open`);
		warn(`folder ${name}: a second click`);
		if (!(await P().locator("#launcher").isVisible().catch(() => false))) await openLauncher();
		await sleep(500);
	}
	if ((await open.getAttribute("aria-label")) !== want) warn(`folder ${name}: ${await open.getAttribute("aria-label")}`);
	// Real time, also in fast mode: a click while the folder grows hits the tile beside.
	await sleep(600);
}
const tile = (app) => P().locator(`#launcher-folder [data-app="${app}"]`).first();

async function s01() {
	const id = S.s01;
	await until(voiceFree + 200);
	scene(id);
	// Action 1: Launcher, the system apps and the ten groups (one scroll for the last row).
	const l0 = await sayThen(lineId(id, 0), { lead: 900 });
	await openLauncher();
	await park(R.W - 120, 640, 0.5);
	await until(l0.end - 600);
	const l1 = await sayThen(lineId(id, 1), { lead: 400 });
	await lp.move(960 / R.SCALE * 1, 520 / R.SCALE * 1, 0.5);
	for (let i = 0; i < 4; i++) { R.xdo(D.student, ["click", "5"]); await pause(120); }
	await pause(400);
	await lp.moveTo(P().locator('#launcher [data-app="system"]').first(), { fx: 0.5, fy: 0.95, dy: 8 });
	await until(l1.end + 400);
	// Scroll back up for the folder.
	await lp.move(640, 330, 0.4);
	for (let i = 0; i < 4; i++) { R.xdo(D.student, ["click", "4"]); await pause(100); }
	await pause(400);
	// Action 2: Desktop, l3afpad, the installer and its log.
	const l2 = await sayThen(lineId(id, 2), { lead: 1200 });
	await folder("desktop");
	const before = (await wins()).map((w) => w.id);
	await lp.clickOn(tile("l3afpad"), { fx: 0.5, fy: 0.45 });
	const tClick = now();
	step("l3afpad");
	const inst = await waitFor(async () => (await wins()).find((w) => !before.includes(w.id) && /install/i.test(`${w.id} ${w.title}`)), { timeout: 20_000, what: "installer window" });
	step("installer", inst);
	await pause(700);
	// The package log: open it when it is folded.
	const logToggle = P().locator(`${css(inst.id)} summary, ${css(inst.id)} button:has-text("log"), ${css(inst.id)} button:has-text("Log")`).first();
	if (await logToggle.isVisible().catch(() => false)) {
		const logEl = P().locator(`${css(inst.id)} [id$="-log"]`).first();
		if (!(await logEl.isVisible().catch(() => false))) await lp.clickOn(logToggle, { fx: 0.3, fy: 0.5 });
	}
	await park(R.W - 70, R.H - 150, 0.4);
	await until(l2.end + 200);
	const tShown = now();
	shoot("s01-installer");
	// The editor's window (Wayland): its title has l3afpad or "Untitled".
	const isEditor = (w) => !before.includes(w.id) && w.id !== inst.id && /l3afpad|untitled/i.test(`${w.title} ${w.app ?? ""} ${w.id}`);
	// Line 3 (narrator) plays at the start of the shortened wait.
	const l3at = now() + 400;
	const ed = await waitFor(async () => (await wins()).find(isEditor), { timeout: 300_000, every: 300, what: "the editor's window" });
	const tEd = now();
	measured("editorInstall", { fromClickS: Math.round(tEd - tClick) / 1000, window: ed });
	take.editorWin = ed.id;
	// The wait from line 3's start, less 6 s of real time, goes in a time-lapse with line 3 in it.
	const lp3 = lapse(tShown + 1200, tEd - 1500, "Editor packages", { dur: 2.5, lines: [] });
	if (lp3) lp3.lines.push({ id: lineId(id, 3), at: 0.2 });
	else await say(lineId(id, 3), { atLeast: l3at });
	if (lp3) holdVoice(tEd - 1500 + Math.max(0, secs(lineId(id, 3)) - (lp3.dur - 0.2)) * 1000);
	await pause(1800);
	// Action 3: focus the editor, the launcher's Desktop folder: the running dot.
	const eb = await box(ed.id);
	if (eb) { await lp.move(eb.x + eb.width * 0.5, eb.y + eb.height * 0.6, 0.6); await lp.click(); }
	await pause(500);
	const l4 = await sayThen(lineId(id, 4), { lead: 2000, notBefore: voiceFreeNow() });
	await openLauncher();
	await folder("desktop");
	await lp.moveTo(tile("l3afpad"), { fx: 0.5, fy: 1.0, dy: 8 });
	await until(l4.end + 400);
	// Action 4: Linux, htop in its own Terminal window.
	R.xdo(D.student, ["key", "Escape"]);
	await sleep(400);
	const l5 = await sayThen(lineId(id, 5), { lead: 1400 });
	await folder("linux");
	const before2 = (await wins()).map((w) => w.id);
	await lp.clickOn(tile("htop"), { fx: 0.5, fy: 0.45 });
	const ht = await waitFor(async () => (await wins()).find((w) => !before2.includes(w.id)), { timeout: 20_000, what: "htop's window" });
	measured("htop", ht);
	take.htopWin = ht.id;
	await park(R.W - 70, R.H - 150, 0.4);
	await until(l5.end + 200);
	const l6 = await say(lineId(id, 6));
	await until(l6.end + 200);
	// Back to the Linux folder: the dim Kubernetes tile and its tip (the launcher's footer, while
	// the pointer is on the tile). The folder opens first (it can take seconds): in takes 1 and 2
	// the tip came after its line and showed for 0 to 0.3 s.
	// The launcher's search, not the Linux folder: in take 4 two clicks on the folder closed the
	// launcher (17 s of retries on camera).
	await openLauncher();
	await xtype("kube");
	await sleep(700);
	const k = P().locator('#launcher [data-app="k3s"]').first();
	await k.waitFor({ timeout: 5000 }).catch(() => warn("no Kubernetes tile in the search"));
	measured("k3s", { dim: await k.getAttribute("aria-disabled", { timeout: 5000 }).catch(() => null), tip: await k.getAttribute("title", { timeout: 5000 }).catch(() => null) });
	const l7 = await sayThen(lineId(id, 7), { lead: 600 });
	await lp.moveTo(k, { fx: 0.5, fy: 0.5 });
	const tTip = now();
	await until(Math.max(l7.end + 900, tTip + 4000));
	R.xdo(D.student, ["key", "Escape"]);
	await pause(300);
	R.xdo(D.student, ["key", "Escape"]);
	await pause(400);
}

/** The director's voiceFree is a live binding; this module may only read it. */
const voiceFreeNow = () => voiceFree;

// ---------------------------------------------------------------- shared by s02 to s05

/** Tab numbers of this take: E the exercise tab (s02 to s03). */
const T = { exercise: null, check: null, checkWin: null, cw: null };
/** The title bar of a window (CSS px box), for drags. */
const titleOf = (id) => P().locator(`${css(id)} header`).first();
/** The desktop's area: the box of the windows' layer (CSS px). */
const area = () => P().evaluate(() => {
	const r = document.querySelector("#win-terminal-1")?.offsetParent?.getBoundingClientRect();
	return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : { x: 0, y: 30, w: innerWidth, h: innerHeight - 90 };
});
/** Moves a window by its title bar to put the bar's grab point at (x, y) (CSS px). */
async function moveWin(id, x, y, opts) {
	// An empty spot of the header, left of Minimize: terminal headers carry tabs from the left.
	const t = await titleOf(id).boundingBox();
	const mb = await titleButton(id, "Minimize").boundingBox().catch(() => null);
	const gx = mb ? mb.x - 40 : t.x + Math.min(160, t.width * 0.3);
	// The pointer stays 90 px away from the screen's edges: a drop at an edge snaps the window.
	const A = await area();
	const tx = Math.min(x + (gx - t.x) - Math.min(160, t.width * 0.3), A.x + A.w - 90);
	await drag({ x: gx, y: t.y + t.height / 2 }, { x: tx, y }, opts);
	await pause(350);
}
/** A click on a window's title button (Minimize, Maximize, Restore, Close). */
const titleButton = (id, name) => P().locator(`${css(id)} header`).first().getByRole("button", { name, exact: true });
/** Lena's tab n in front (a real click on its tab). */
async function tabClick(n) {
	await lp.clickOn(P().locator(`#term-tab-${n}`), { fx: 0.5, fy: 0.5 });
	await pause(300);
}
/** A point of terminal `sel` that no window covers (in the page). */
const findPoint = (sel) => {
	const el = document.querySelector(sel);
	if (!el) return null;
	const r = el.getBoundingClientRect();
	const grid = [];
	for (let fy = 0.95; fy > 0.02; fy -= 0.08) for (let fx = 0.02; fx < 1; fx += 0.06) grid.push([fx, fy]);
	for (const [fx, fy] of [[0.6, 0.8], [0.92, 0.8], [0.92, 0.5], [0.3, 0.9], [0.08, 0.85], [0.5, 0.95], [0.92, 0.95], ...grid]) {
		const x = r.x + r.width * fx, y = r.y + r.height * fy, hit = document.elementFromPoint(x, y);
		if (hit && el.contains(hit)) return { x, y };
	}
	return { x: r.x + r.width * 0.6, y: r.y + r.height * 0.8, covered: true };
};
/** A click inside terminal n (its lower part), for the keyboard focus. */
async function termFocus(n) {
	const page = P(), pointer = lp;
	// A point of the terminal that no other window covers (an editor can lie over it).
	let pt = await page.evaluate(findPoint, termSel(n));
	if (!pt) throw new Error(`no terminal ${n}`);
	if (pt.covered) {
		// Raise the terminal's window by an empty spot of its header, left of Minimize (a click on
		// a tab does not raise it): in take 3 the editor stayed over it and got the keys.
		const wid = await page.evaluate((sel) => document.querySelector(sel)?.closest('[id^="win-"]')?.id.slice(4) ?? null, termSel(n));
		const mb = wid ? await titleButton(wid, "Minimize").boundingBox().catch(() => null) : null;
		if (mb) {
			await pointer.move(mb.x - 40, mb.y + mb.height / 2, 0.5);
			await pointer.click();
			await pause(400);
			pt = await page.evaluate(findPoint, termSel(n));
		}
		if (!pt || pt.covered) throw new Error(`terminal ${n} is covered (window ${wid}): no free point to click`);
		warn(`terminal ${n} was covered: its window raised by its header`);
	}
	await pointer.move(pt.x, pt.y, 0.5);
	await pointer.click();
	await pause(250);
}
/** Text from a terminal after `since` chars matches `re`. Returns wall ms. */
async function termShows(n, re, since = 0, timeout = 60_000) {
	return waitFor(async () => (re.test((await termText(P(), n)).slice(since)) ? now() : 0), { timeout, every: 150, what: `terminal ${n}: ${re}` });
}
/** The pointer on the last place of `text` in terminal n (to its right). */
async function pointAt(n, text, { dx = 14, dur = 0.6 } = {}) {
	const b = await textBox(P(), termSel(n), text);
	if (b) await lp.move(b.x + b.w + dx, b.y + b.h * 0.6, dur);
	return b;
}
/** Keys into the focused Wayland window (the editor): one xdotool key at a time. */
async function keys(...ks) { for (const k of ks) { R.xdo(D.student, ["key", "--clearmodifiers", k]); await pause(FAST ? 20 : 90 + 60 * rand()); } }
/** Types text with xdotool into the focused window (the editor). */
async function xtype(text) {
	// xdotool type drops characters outside the keymap (the curly apostrophe): send those by keysym.
	const KEYSYM = { "’": "rightsinglequotemark", "‘": "leftsinglequotemark" };
	for (const ch of text) { R.xdo(D.student, KEYSYM[ch] ? ["key", "--clearmodifiers", KEYSYM[ch]] : ["type", "--clearmodifiers", "--delay", "0", ch]); await pause(FAST ? 10 : 1000 / 11.5 * (0.7 + 0.6 * rand())); }
}
/** The editor: the heading of index.html, line 1, from `<h1>` to `</h1>` replaced by `title`. */
async function editHeading(oldTitle, title) {
	await keys("ctrl+Home", "End");
	for (let i = 0; i < 5; i++) await keys("Left"); // before </h1>
	for (let i = 0; i < oldTitle.length; i++) R.xdo(D.student, ["key", "--clearmodifiers", "shift+Left"]);
	await pause(500);
	await xtype(title);
	await pause(400);
	await keys("ctrl+s");
}

// ---------------------------------------------------------------- s02 Build the course site

async function s02() {
	const id = S.s02;
	await until(voiceFree + 200);
	scene(id);
	// Action 1: a new tab, the folder, Git; a failed command and a good one.
	const l0 = await sayThen(lineId(id, 0), { lead: 900 });
	const n0 = (await terms()).map((t) => t.n);
	// htop's window (s01) covers the console window's +: the console's header first.
	const mb1 = await titleButton("terminal-1", "Minimize").boundingBox();
	await lp.move(mb1.x - 70, mb1.y + mb1.height / 2, 0.6);
	await lp.click();
	await pause(400);
	await lp.clickOn(P().locator("#term-tab-new"), { fx: 0.5, fy: 0.5 });
	const nt = await waitFor(async () => (await terms()).find((t) => !n0.includes(t.n)), { timeout: 20_000, what: "the new tab" });
	T.exercise = nt.n;
	setTty(nt.n);
	await L.waitForPrompt(P(), { n: nt.n, timeout: 30_000 });
	await park();
	await until(l0.start + secs(lineId(id, 0)) * 600);
	await cmd(nt.n, "mkdir -p ~/field-guide && cd ~/field-guide && git init -b class");
	await until(l0.end + 200);
	const l1 = await sayThen(lineId(id, 1), { lead: 300 });
	await cmd(nt.n, "ls missing-page");
	await pointAt(nt.n, "field-guide", { dx: 10 });
	await pause(1200);
	await park();
	await cmd(nt.n, "ll");
	await until(l1.end + 300);
	// Action 2: the handout dropped on the shell (a drop event at the pointer, no host window).
	const l2 = await sayThen(lineId(id, 2), { lead: 900 });
	const tb = await P().locator(termSel(nt.n)).boundingBox();
	await lp.moveDev(R.W - 8, 560, FAST ? 0.05 : 0.2);
	await lp.move(tb.x + tb.width * 0.55, tb.y + tb.height * 0.55, FAST ? 0.1 : 1.0);
	await pause(300);
	const at = { x: (lp.x - lp.ox) / R.SCALE, y: (lp.y - lp.oy) / R.SCALE };
	await P().evaluate(({ x, y, html }) => {
		const f = new File([html], "index.html", { type: "text/html" });
		const dt = new DataTransfer();
		dt.items.add(f);
		const el = document.elementFromPoint(x, y);
		for (const t of ["dragenter", "dragover", "drop"]) el.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, composed: true, dataTransfer: dt, clientX: x, clientY: y }));
	}, { ...at, html: HANDOUT });
	const tDrop = now();
	const toast = P().locator("text=/index\\.html (copied|saved|sent)/").first();
	await toast.waitFor({ state: "visible", timeout: 15_000 }).catch(() => warn("no drop toast"));
	measured("dropToToastMs", Math.round(now() - tDrop));
	await park();
	await until(Math.max(l2.end + 200, tDrop + 1500));
	const r2 = await cmd(nt.n, "ll");
	if (!/index\.html/.test(r2.output)) warn(`ll after the drop: ${r2.output.slice(0, 200)}`);
	const l3 = await say(lineId(id, 3), { atLeast: r2.tOut + 500 });
	await pointAt(nt.n, "index.html");
	await until(l3.end + 300);

	// Action 3: Ctrl-A, Shift-N: a separate Terminal window; move, resize, maximize, restore.
	const l4 = await sayThen(lineId(id, 4), { lead: 900 });
	const w0 = (await wins()).map((w) => w.id), n1 = (await terms()).map((t) => t.n);
	R.xdo(D.student, ["key", "ctrl+a"]);
	await pause(350);
	R.xdo(D.student, ["key", "shift+n"]);
	const cwin = await waitFor(async () => (await wins()).find((w) => !w0.includes(w.id) && /^terminal-/.test(w.id)), { timeout: 15_000, what: "the check window" });
	const ct = await waitFor(async () => (await terms()).find((t) => !n1.includes(t.n)), { timeout: 15_000, what: "the check terminal" });
	T.check = ct.n; T.checkWin = cwin.id;
	await L.waitForPrompt(P(), { n: ct.n, timeout: 30_000 });
	step("check window", { win: cwin, n: ct.n });
	const A = await area();
	await pause(500);
	// Move it to the lower right, then make it bigger from its corner.
	await moveWin(cwin.id, A.x + A.w * 0.62, A.y + A.h * 0.5);
	const cb = await box(cwin.id);
	await drag({ x: cb.x + cb.width - 3, y: cb.y + cb.height - 3 }, { x: A.x + A.w - 12, y: A.y + A.h - 10 }, { dur: 0.8 });
	await pause(500);
	await lp.clickOn(titleButton(cwin.id, "Maximize"), { fx: 0.5, fy: 0.5 });
	await pause(1400);
	await until(l4.end - 400);
	await lp.clickOn(titleButton(cwin.id, "Restore"), { fx: 0.5, fy: 0.5 });
	await pause(500);
	await park();
	const l5 = await say(lineId(id, 5));
	await lp.moveTo(P().locator(`#term-tab-${nt.n}`), { fx: 0.5, fy: 1.0, dy: 8 });
	await until(l5.end + 300);

	// Action 4: the editor: File, Open, the path; the heading; save.
	const ed = take.editorWin;
	const l6 = await sayThen(lineId(id, 6), { lead: 1200 });
	// The editor is behind the console window: its Dock tile brings it forward.
	await lp.clickOn(P().locator(`#dock [data-win="${ed}"]`).first(), { fx: 0.5, fy: 0.5 });
	await pause(700);
	const eb = await box(ed);
	await lp.move(eb.x + eb.width * 0.5, eb.y + eb.height * 0.55, 0.5);
	await lp.click();
	await pause(400);
	// The menu bar of l3afpad (client-side decorations: title bar, then File; measured in CSS px).
	await lp.move(eb.x + 20, eb.y + 50, 0.5);
	await lp.click();
	await pause(800);
	shoot("s02-file-menu");
	await lp.move(eb.x + 52, eb.y + 99, 0.4); // Open…, the second item
	await lp.click();
	const chooser = await waitFor(async () => (await wins()).find((w) => w.id !== ed && /^wl-/.test(w.id) && /open/i.test(w.title ?? "")), { timeout: 15_000, what: "the file chooser" }).catch(async () => {
		warn("no file chooser from the menu: Ctrl-O");
		await keys("Escape", "ctrl+o");
		return waitFor(async () => (await wins()).find((w) => w.id !== ed && /^wl-/.test(w.id) && /open/i.test(w.title ?? "")), { timeout: 15_000, what: "the file chooser" });
	});
	step("file chooser", chooser);
	await pause(700);
	await park();
	// "/" opens the chooser's location field; the next character is lost if it comes too soon.
	await xtype("/");
	await pause(1200);
	await xtype("home/user/field-guide/index.html");
	await pause(500);
	shoot("s02-chooser");
	await keys("Return");
	await waitFor(async () => (await wins()).find((w) => w.id === ed && /index\.html/.test(w.title ?? "")), { timeout: 15_000, what: "index.html in the editor" }).catch(() => warn("editor title has no index.html"));
	await until(l6.end + 200);
	const l7 = await sayThen(lineId(id, 7), { lead: 600 });
	await editHeading("Field guide", "Container field guide");
	await waitFor(async () => (await wins()).find((w) => w.id === ed && !/^\*/.test(w.title ?? "")), { timeout: 10_000, what: "saved" }).catch(() => warn("the editor's title still shows a change"));
	await until(l7.end + 300);

	// Action 5: tree, absent: installed with sudo (a time-lapse of the download).
	await tabClick(nt.n);
	await termFocus(nt.n);
	const l8 = await sayThen(lineId(id, 8), { lead: 1200 });
	const sinceA = (await termText(P(), nt.n)).length;
	await typeText(P(), "sudo apt-get install -y tree");
	await pause(400);
	await P().keyboard.press("Enter");
	const tApt = now();
	await until(l8.end + 200);
	const l9 = await say(lineId(id, 9));
	const tAptDone = await promptAfter(P(), nt.n, sinceA, 300_000);
	measured("aptTree", { s: Math.round(tAptDone - tApt) / 1000 });
	const out = (await termText(P(), nt.n)).slice(sinceA);
	if (!/Setting up tree/.test(out)) warn(`apt tree: ${out.slice(-300)}`);
	const lpA = lapse(l9.end + 800, tAptDone - 1200, "Package download", { dur: 2 });
	if (!lpA) await until(l9.end + 200);
	await pause(600);
	const rt = await cmd(nt.n, "tree .");
	await pointAt(nt.n, "index.html");
	await pause(1500);

	// Action 6: the nginx container (a time-lapse of the pull); curl in the check window.
	await park();
	const l10 = await sayThen(lineId(id, 10), { lead: 600, notBefore: rt.tOut + 600 });
	const sinceD = (await termText(P(), nt.n)).length;
	await typeText(P(), `docker run -d --name guide -p 8080:80 -v "$PWD:/usr/share/nginx/html:ro" nginx:alpine`, { cps: 14 });
	await pause(400);
	await P().keyboard.press("Enter");
	const tDock = now();
	await until(l10.end + 200);
	const l11 = await say(lineId(id, 11));
	const tDockDone = await promptAfter(P(), nt.n, sinceD, 600_000);
	const dout = (await termText(P(), nt.n)).slice(sinceD);
	measured("dockerRun", { s: Math.round(tDockDone - tDock) / 1000, tail: dout.slice(-120) });
	if (!/\n[0-9a-f]{64}\s*\n/.test(dout)) warn(`docker run: ${dout.slice(-300)}`);
	const lpD = lapse(l11.end + 800, tDockDone - 1500, "Container image download", { dur: 2.5 });
	if (!lpD) await until(l11.end + 200);
	await pause(800);
	await pointAt(nt.n, dout.match(/[0-9a-f]{64}/)?.[0].slice(0, 12) ?? "nginx", { dx: 6 });
	await pause(1200);
	// The check window (behind the console window since the apt step): its Dock tile, then a click in it, curl.
	await lp.clickOn(P().locator(`#dock [data-win="${cwin.id}"]`).first(), { fx: 0.5, fy: 0.5 });
	await pause(700);
	await termFocus(ct.n);
	const l12 = await sayThen(lineId(id, 12), { lead: 400 });
	const rc = await cmd(ct.n, "curl -s localhost:8080/");
	if (!/Container field guide/.test(rc.output)) warn(`curl: ${rc.output.slice(0, 200)}`);
	await pointAt(ct.n, "Container field guide");
	await until(Math.max(l12.end, rc.tOut + 1500));
	await lp.clickOn(titleButton(cwin.id, "Minimize"), { fx: 0.5, fy: 0.5 });
	await pause(500);

	// Action 7: Ports: 8080; Open.
	const l13 = await sayThen(lineId(id, 13), { lead: 900 });
	await lp.clickOn(P().locator("#tb-ports"), { fx: 0.5, fy: 0.5 });
	const tPorts = now();
	const open = P().locator("#tb-ports-open-8080");
	await open.waitFor({ state: "visible", timeout: 90_000 });
	const tFound = now();
	measured("portsFound", { s: Math.round(tFound - tDockDone) / 1000, afterClick: Math.round(tFound - tPorts) / 1000 });
	lapse(tPorts + 1500, tFound - 800, "Port discovery", { dur: 1.5 });
	await lp.moveTo(P().locator("#tb-ports-panel"), { fx: 0.6, fy: 0.55 });
	await until(l13.start + secs(lineId(id, 13)) * 700);
	const w2 = (await wins()).map((w) => w.id);
	// The panel can close by itself while the port list changes (rehearsal 6c): open it again.
	if (!(await open.isVisible().catch(() => false))) {
		warn("the Ports panel closed: opened again");
		await lp.clickOn(P().locator("#tb-ports"), { fx: 0.5, fy: 0.5 });
		await open.waitFor({ state: "visible", timeout: 15_000 });
		await pause(500);
	}
	await lp.clickOn(open, { fx: 0.5, fy: 0.5 });
	const pv = await waitFor(async () => (await wins()).find((w) => !w2.includes(w.id) || w.id === "preview" && !w.min), { timeout: 20_000, what: "the Browser window" });
	T.preview = pv.id;
	const frame = P().frameLocator(`${css(pv.id)} iframe`);
	await frame.locator("h1").waitFor({ timeout: 30_000 });
	await park();
	await until(l13.end + 200);
	const l14 = await say(lineId(id, 14));
	const hb = await frame.locator("h1").boundingBox();
	if (hb) await lp.move(hb.x + hb.width + 20, hb.y + hb.height * 0.6, 0.6);
	await until(l14.end + 300);

	// Action 8: Browser to the left edge, the editor to the upper right, the terminal to the lower right.
	const l15 = await sayThen(lineId(id, 15), { lead: 2000 });
	const B = await area();
	let t = await titleOf(pv.id).boundingBox();
	await drag({ x: t.x + t.width * 0.35, y: t.y + t.height / 2 }, { x: B.x + 3, y: B.y + B.h * 0.45 }, { dur: 1.0, hold: 500 });
	await pause(500);
	// The editor (a Wayland window, no page header) and the terminal snap by keys: Ctrl-A, an arrow.
	// The Browser covers part of the editor now: its Dock tile gives it the focus.
	await lp.clickOn(P().locator(`#dock [data-win="${ed}"]`).first(), { fx: 0.5, fy: 0.5 });
	await pause(600);
	await keys("ctrl+a"); await pause(250); await keys("Right"); await pause(700);
	await keys("ctrl+a"); await pause(250); await keys("Up"); await pause(700);
	await termFocus(nt.n);
	await keys("ctrl+a"); await pause(250); await keys("Right"); await pause(700);
	await keys("ctrl+a"); await pause(250); await keys("Down"); await pause(700);
	await park();
	step("snapped", { wins: await wins() });
	await until(l15.end + 400);

	// Action 9: Lena's name in the heading, save, reload; the check window restored and closed.
	const l16 = await sayThen(lineId(id, 16), { lead: 1200 });
	const eb2 = await box(ed);
	await lp.move(eb2.x + eb2.width * 0.6, eb2.y + eb2.height * 0.6, 0.6);
	await lp.click();
	await pause(300);
	await editHeading("Container field guide", "Lena’s field guide");
	await pause(600);
	await lp.clickOn(P().locator(`#${pv.id}-reload`), { fx: 0.5, fy: 0.5 });
	await frame.locator("h1", { hasText: /Lena.s field guide/ }).waitFor({ timeout: 20_000 }).catch(() => warn("the reloaded page has no new heading"));
	const hb2 = await frame.locator("h1").boundingBox();
	if (hb2) await lp.move(hb2.x + hb2.width + 20, hb2.y + hb2.height * 0.6, 0.6);
	await until(l16.end + 200);
	const l17 = await sayThen(lineId(id, 17), { lead: 300 });
	await pause(1200);
	await lp.clickOn(P().locator(`#dock-${cwin.id}`), { fx: 0.5, fy: 0.5 });
	await pause(900);
	await lp.clickOn(titleButton(cwin.id, "Close"), { fx: 0.5, fy: 0.5 });
	await pause(600);
	if (await P().locator("dialog[open]").isVisible().catch(() => false)) {
		const ok = P().locator("dialog[open]").getByRole("button").filter({ hasText: /Close/ }).first();
		await lp.clickOn(ok, { fx: 0.5, fy: 0.5 });
	}
	await P().locator(css(cwin.id)).waitFor({ state: "detached", timeout: 10_000 }).catch(() => warn("the check window stays"));
	await park();
	await until(l17.end + 300);

	// Action 10: the launcher's search: Web; the guide's address.
	const l18 = await sayThen(lineId(id, 18), { lead: 1200 });
	await openLauncher();
	await pause(400);
	await typeText(P(), "web");
	await pause(600);
	await lp.clickOn(P().locator('#launcher-grid [data-app="web"]').first(), { fx: 0.5, fy: 0.45 });
	await P().locator(css("web")).waitFor({ timeout: 15_000 });
	await pause(600);
	// Beside the site: snapped to the right half.
	t = await titleOf("web").boundingBox();
	await drag({ x: t.x + t.width * 0.5, y: t.y + t.height / 2 }, { x: B.x + B.w - 3, y: B.y + B.h * 0.45 }, { dur: 1.0, hold: 500 });
	await pause(500);
	await lp.clickOn(P().locator("#web-address"), { fx: 0.4, fy: 0.5 });
	await typeText(P(), GUIDE, { cps: 16 });
	await pause(400);
	await P().keyboard.press("Enter");
	const tGo = now();
	await park();
	await until(l18.end + 200);
	const l19 = await say(lineId(id, 19));
	const wf = P().frameLocator("#web-frame");
	await wf.getByRole("heading", { name: /Your first lab/ }).first().waitFor({ timeout: 90_000 });
	const tLoaded = now();
	measured("guideLoad", { s: Math.round(tLoaded - tGo) / 1000 });
	lapse(tGo + 2500, tLoaded - 800, "Guide load", { dur: 1.5 });
	const gh = await wf.getByRole("heading", { name: /Your first lab/ }).first().boundingBox();
	if (gh) await lp.move(gh.x + gh.width * 0.8, gh.y + gh.height + 8, 0.6);
	await until(l19.end + 300);

	// Action 11: "Type your first commands": pwd copied, pasted in the exercise tab.
	const l20 = await sayThen(lineId(id, 20), { lead: 1500 });
	const wb = await box("web");
	await lp.move(wb.x + wb.width * 0.5, wb.y + wb.height * 0.6, 0.5);
	const sec = wf.getByRole("heading", { name: /Type your first commands/ }).first();
	for (let i = 0; i < 40; i++) {
		const hb3 = await sec.boundingBox();
		if (hb3 && hb3.y < wb.y + wb.height * 0.35) break;
		R.xdo(D.student, ["click", "5"]);
		await pause(140);
	}
	await pause(600);
	// The first `pwd` in a code element after that heading.
	const pw = await P().evaluate(() => {
		const f = document.querySelector("#web-frame");
		return f ? (() => { const r = f.getBoundingClientRect(); return { x: r.x, y: r.y }; })() : null;
	});
	const inner = await P().frame({ url: /first-lab/ })?.evaluate(() => {
		const h = [...document.querySelectorAll("h2, h3")].find((e) => /Type your first commands/.test(e.textContent));
		if (!h) return null;
		const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
		for (let n = tw.nextNode(); n; n = tw.nextNode()) {
			if (!(h.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
			const i = n.textContent.search(/\bpwd\b/);
			if (i < 0 || !n.parentElement.closest("code, pre")) continue;
			const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 3);
			const b = r.getBoundingClientRect();
			return { x: b.x, y: b.y, w: b.width, h: b.height };
		}
		return null;
	});
	if (!inner || !pw) throw new Error("no pwd in the guide");
	await lp.move(pw.x + inner.x + inner.w / 2, pw.y + inner.y + inner.h / 2, 0.6);
	await pause(300);
	R.xdo(D.student, ["click", "--repeat", "2", "--delay", "90", "1"]);
	await pause(700);
	R.xdo(D.student, ["key", "ctrl+c"]);
	await pause(600);
	shoot("s02-copied");
	await until(l20.end - 200);
	await lp.clickOn(P().locator("#dock-terminal-1"), { fx: 0.5, fy: 0.5 });
	await pause(500);
	await tabClick(nt.n);
	await termFocus(nt.n);
	const sinceP = (await termText(P(), nt.n)).length;
	R.xdo(D.student, ["key", "ctrl+v"]); // wterm pastes on Ctrl+V (a lowercase "v": Ctrl+Shift+V reaches the shell as ^V)
	await termShows(nt.n, /pwd/, sinceP, 5000).catch(() => warn("the paste did not reach the terminal"));
	await pause(700);
	await P().keyboard.press("Enter");
	const tP = await promptAfter(P(), nt.n, sinceP, 10_000);
	if (!/\/home\/user\/field-guide/.test((await termText(P(), nt.n)).slice(sinceP))) warn("pwd output");
	const l21 = await sayThen(lineId(id, 21), { lead: 0, notBefore: tP + 500 });
	await pointAt(nt.n, "/home/user/field-guide");
	await until(l21.end + 300);
}

// ---------------------------------------------------------------- s03 Get help

async function s03() {
	const id = S.s03;
	await until(voiceFree + 200);
	scene(id);
	const E = T.exercise;
	// Action 1: the misspelled name, Docker's error; the assistant's tab.
	await park();
	const sinceE = (await termText(P(), E)).length;
	const r = await cmd(E, "docker exec guid cat /usr/share/nginx/html/index.html");
	if (!/No such container: guid/.test(r.output)) warn(`docker exec guid: ${r.output.slice(0, 200)}`);
	const l0 = await say(lineId(id, 0), { atLeast: r.tOut + 400 });
	await pointAt(E, "No such container: guid", { dx: 8 });
	await until(l0.start + secs(lineId(id, 0)) * 700);
	const cw = (await terms()).find((t) => t.name === "codewhale");
	if (!cw) throw new Error("no codewhale tab");
	T.cw = cw.n;
	await lp.clickOn(P().locator(`#term-tab-${cw.n}`), { fx: 0.5, fy: 0.5 });
	await park();
	await until(l0.end + 200);
	const l1 = await say(lineId(id, 1));
	await until(l1.end + 200);
	// Action 2: a click in the assistant's input, the question.
	const l2 = await sayThen(lineId(id, 2), { lead: 600 });
	// The console window is a quarter of the screen since s02: maximized, the assistant's screen is readable.
	if (await titleButton("terminal-1", "Maximize").isVisible().catch(() => false)) {
		await lp.clickOn(titleButton("terminal-1", "Maximize"), { fx: 0.5, fy: 0.5 });
		await pause(900);
	}
	const cb = await P().locator(termSel(cw.n)).boundingBox();
	await lp.move(cb.x + cb.width * 0.4, cb.y + cb.height * 0.88, 0.6);
	await lp.click();
	await pause(500);
	const sinceQ = (await termText(P(), cw.n)).length;
	await typeText(P(), QUESTION, { cps: 13 });
	await until(l2.end);
	await pause(500);
	// The agent (kwterm) opens a new terminal, or types into one the student has: its toast names it
	// ("A program opened terminal N", "A program types into terminal N"; htop's tab changes by itself).
	const t0 = (await terms()).map((t) => t.n);
	await P().keyboard.press("Enter");
	const tAsk = now();
	step("asked");
	await park();
	// Action 3: the model's real work: its first terminal input (a new terminal, or an existing one) and its end.
	const kw = await waitFor(async () => {
		const tl = await terms();
		const nw = tl.find((t) => !t0.includes(t.n) && t.n !== cw.n);
		if (nw) return { n: nw.n, fresh: true };
		const m = (await P().locator("#toast").innerText({ timeout: 500 }).catch(() => "")).match(/A program (opened|types into) terminal (\d+)/);
		if (m) return { n: Number(m[2]), fresh: m[1] === "opened" };
		return null;
	}, { timeout: 150_000, every: 200, what: "the assistant's terminal" }).catch(() => null);
	const tTerm = now();
	measured("assistantFirstTerminal", { s: Math.round(tTerm - tAsk) / 1000, tab: kw });
	if (!kw) warn("the assistant typed into no terminal (row C70 not proven)");
	else if (!kw.fresh) warn(`the assistant typed into existing terminal ${kw.n}, not a new one`);
	// The cut: from 2.5 s after the question to 1.5 s before the program's terminal.
	lapse(tAsk + 2500, tTerm - 1500, "Assistant response", { dur: 2 });
	const l3 = await say(lineId(id, 3), { atLeast: now() + 1200 });
	// The terminal the agent types into, in front while its input arrives (a tab of this window,
	// or a new window), until that text rests 2.5 s (at most 14 s); then the assistant's tab again.
	if (kw) {
		if (!kw.fresh) await tabClick(kw.n);
		let lastK = "", restK = now();
		const tK = now();
		while (now() - tK < (FAST ? 0 : 14_000)) {
			const tx = await termText(P(), kw.n);
			if (tx !== lastK) { lastK = tx; restK = now(); }
			if (now() - restK > 2500 && now() - tK > 4000) break;
			await sleep(250);
		}
		step("assistant input shown", { n: kw.n, s: Math.round(now() - tK) / 1000 });
		await tabClick(cw.n);
	}
	// The notice ("A program opened/types into terminal ..."), then the steps until the text stops.
	let last = "", stable = now();
	const tEndMax = now() + 240_000;
	let kwSeen = [];
	while (now() < tEndMax) {
		const txt = await termText(P(), cw.n);
		const tl = await terms();
		for (const t of tl) if (!t0.includes(t.n) && t.n !== cw.n && !kwSeen.includes(t.n)) kwSeen.push(t.n);
		if (txt !== last) { last = txt; stable = now(); }
		// Done: the text rests and the status line no longer offers "Esc to interrupt" (busy); or
		// it rests 9 s (take 2: the 9 s rule alone left 16 s of a still, silent screen).
		const idle = !/Esc to interrupt/.test(txt.slice(-700));
		if ((idle && now() - stable > 2500 && now() - tTerm > 4000) || (now() - stable > 9000 && now() - tTerm > 15_000)) break;
		await sleep(500);
	}
	const tDone = stable;
	const answer = (await termText(P(), cw.n)).slice(sinceQ);
	take.assistant = { asked: rel(tAsk), firstTerminal: rel(tTerm), done: rel(tDone), first: kw, terminals: kwSeen, answer: answer.slice(-4000), screen: (await termText(P(), cw.n)).slice(-6000) };
	measured("assistantDone", { s: Math.round(tDone - tAsk) / 1000, terminals: kwSeen });
	const l4 = await say(lineId(id, 4), { atLeast: l3.end + 400 });
	const l5 = await say(lineId(id, 5), { atLeast: l4.end + 300 });
	await until(Math.max(l5.end + 300, tDone + 2000));
	// Action 4: back to the exercise tab: Lena's own corrected command.
	const l6 = await sayThen(lineId(id, 6), { lead: 900 });
	await tabClick(E);
	await termFocus(E);
	const r4 = await cmd(E, "docker exec guide cat /usr/share/nginx/html/index.html");
	if (!/field guide/.test(r4.output)) warn(`docker exec guide: ${r4.output.slice(0, 200)}`);
	await until(l6.end + 200);
	const l7 = await say(lineId(id, 7), { atLeast: r4.tOut + 300 });
	await pointAt(E, "field guide</h1>", { dx: 8 });
	await until(l7.end + 300);

	// Action 5: Daniel: the exercise terminal live, Take control, the message box, Release.
	full("instructor");
	const page = dan.page;
	const l8 = await sayThen(lineId(id, 8), { lead: 600 });
	await page.evaluate(() => { const h = [...document.querySelectorAll("h2")].find((e) => /Online students/.test(e.textContent)); if (h) scrollTo(0, scrollY + h.getBoundingClientRect().top - 18); });
	const btn = L.studentRow(page, LENA.email).locator("button.watch-btn", { hasText: String(E) }).filter({ hasNotText: "Console" }).first();
	await btn.waitFor({ timeout: 30_000 });
	await dp.clickOn(btn, { dur: 0.6 });
	await page.locator(`${PLAYER} .screen`).waitFor({ timeout: 20_000 });
	await page.waitForFunction((sel) => /\$\s*$/m.test(document.querySelector(sel)?.innerText ?? ""), `${PLAYER} .screen`, { timeout: 30_000 }).catch(() => {});
	const takeBtn = page.locator(PLAYER).getByRole("button", { name: "Take control" });
	await dp.moveTo(takeBtn, { fx: 0.5, fy: 0.55, dur: 0.6 });
	await until(l8.end - 300);
	await dp.click(40);
	await page.locator(PLAYER).getByRole("button", { name: "Release control" }).waitFor({ timeout: 20_000 });
	const tTook = now();
	await dp.park(R.W - 30, 640, 0.4);
	// Lena's screen: the notice with Daniel's name.
	full("student");
	await P().getByText(/took control of/).first().waitFor({ timeout: 10_000 }).catch(() => warn("no take-control notice"));
	const l9 = await say(lineId(id, 9), { atLeast: tTook + 500 });
	await until(l9.start + 2500);
	full("instructor");
	const sayBox = page.locator(`${PLAYER} #say-box`);
	await dp.clickOn(sayBox, { fx: 0.25, fy: 0.5, dur: 0.6 });
	await pause(300);
	await typeText(page, "curl -s localhost:8080/", { cps: 13 });
	await dp.moveTo(page.locator(`${PLAYER} form.say button[type="submit"]`), { fx: 0.5, fy: 0.55, dur: 0.5 });
	await until(l9.end - 200);
	const sinceS = (await termText(P(), E)).length;
	await dp.click(60);
	const tSend = now();
	split(await splitFor(3, E));
	const tSent = await promptAfter(P(), E, sinceS, 30_000);
	const so = (await termText(P(), E)).slice(sinceS);
	if (!/Lena.s field guide/.test(so)) warn(`Daniel's curl: ${so.slice(0, 200)}`);
	measured("danielCurl", { ms: Math.round(tSent - tSend) });
	const l10 = await say(lineId(id, 10), { atLeast: tSent + 700 });
	await until(l10.start + 1500);
	full("instructor");
	const relBtn = page.locator(PLAYER).getByRole("button", { name: "Release control" });
	await dp.moveTo(relBtn, { fx: 0.5, fy: 0.55, dur: 0.5 });
	await pause(400);
	await dp.click(40);
	await page.locator(PLAYER).getByRole("button", { name: "Take control" }).waitFor({ timeout: 10_000 });
	await dp.park(R.W - 30, 640, 0.4);
	full("student");
	await P().getByText(/let go of/).first().waitFor({ timeout: 10_000 }).catch(() => warn("no let-go notice"));
	await until(l10.end + 300);

	// Action 6: Lena: the last listing, the tab's close button, the confirmation.
	const l11 = await sayThen(lineId(id, 11), { lead: 400 });
	await termFocus(E);
	await cmd(E, "ll ~/field-guide");
	await until(l11.end + 200);
	const l12 = await sayThen(lineId(id, 12), { lead: 2200 });
	const closeBtn = P().locator(`#term-tab-${E}`).locator("xpath=..").getByRole("button", { name: /^Close / }).first();
	await lp.clickOn((await closeBtn.count()) ? closeBtn : P().getByRole("button", { name: /^Close / }).first(), { fx: 0.5, fy: 0.5 });
	const ask = P().locator("dialog[open]");
	await ask.waitFor({ timeout: 5000 }).catch(() => warn("no close confirmation"));
	await pause(1600);
	await lp.clickOn(ask.getByRole("button", { name: "Close", exact: true }), { fx: 0.5, fy: 0.5 });
	await P().locator(`#term-tab-${E}`).waitFor({ state: "detached", timeout: 10_000 }).catch(() => warn("the exercise tab stays"));
	// The next tab in front would be l3afpad's (its dconf warnings): the console instead.
	await tabClick(0);
	await park();
	await until(l12.end + 400);
}

/** The split view: Lena's terminal tab (top) over Daniel's player (bottom), the rows to come below. */
async function splitFor(rows, n) {
	setTty(n);
	const c = await splitCrops();
	const A = c.rows.a, B = c.rows.b;
	let d = rows * A.pitch;
	d = Math.max(0, Math.min(d, A.boxBottom - (c.a.y + c.a.h), (B.boxBottom - (c.b.y + c.b.h)) * c.scaleB));
	c.a.y += Math.round(d);
	c.b.y += Math.round(d / c.scaleB);
	return c;
}
function split(c) { setView({ layout: "split", a: { source: "student", crop: c.a }, b: { source: "instructor", crop: c.b } }); }

// ---------------------------------------------------------------- s04 Your work stays

/** Chrome's reload button and the Reload button of its "Reload site?" question (device px). */
const RELOAD = { x: 132, y: 94 };
const DIALOG_RELOAD = { x: 1180, y: 300 };

async function s04() {
	const id = S.s04;
	await until(voiceFree + 200);
	scene(id);
	// Action 1: a cold reload (no suspended session), the form, Start; Up in the new shell.
	const l0 = await sayThen(lineId(id, 0), { lead: 2500 });
	let dialog = null;
	const onDialog = (d) => { dialog = d; step("dialog", { type: d.type() }); };
	P().on("dialog", onDialog);
	await lp.moveDev(RELOAD.x, RELOAD.y, FAST ? 0.1 : 0.8);
	await lp.click();
	const tReload = now();
	for (let i = 0; i < 60 && !dialog; i++) await sleep(50);
	if (dialog) {
		await pause(900);
		const nav = P().waitForEvent("framenavigated", { timeout: 4000 }).catch(() => null);
		await lp.moveDev(DIALOG_RELOAD.x, DIALOG_RELOAD.y, FAST ? 0.1 : 0.6);
		await lp.click();
		if (!(await nav)) { step("the dialog's button was not hit: accept"); await dialog.accept().catch(() => {}); }
	}
	P().off("dialog", onDialog);
	const seat = P().locator("dialog.kw-welcome:has(#kw-seat-title)");
	const dlg = P().locator("dialog.kw-welcome:has(#kw-welcome-title)");
	await seat.or(dlg).first().waitFor({ state: "visible", timeout: 60_000 });
	if (await seat.isVisible()) { await lp.clickOn(seat.getByRole("button", { name: "Use this window" })); await dlg.waitFor({ state: "visible", timeout: 60_000 }); }
	await dlg.locator("p.note").waitFor({ state: "visible" });
	await lp.moveTo(dlg.locator('button[type="submit"]'), { fx: 0.45, fy: 0.55 });
	await pause(500);
	await lp.click(60);
	await L.waitForPrompt(P(), { n: 0, timeout: 120_000 });
	await P().waitForFunction(() => !!window.KW?.wm?.get?.("terminal-1"), null, { timeout: 60_000 });
	// Codewhale's tab opens a few seconds after the prompt and takes the selection: wait for it (in the time-lapse).
	await P().waitForFunction(() => window.KW.windows.list().some((t) => t.name === "codewhale"), null, { timeout: 180_000 }).catch(() => warn("no codewhale tab after the cold boot"));
	await sleep(1500);
	await L.placeTerminal(P(), { x: 230, y: 8, w: 1040, h: 470 });
	await select(0);
	const tUp = now();
	measured("coldReload", { s: Math.round(tUp - tReload) / 1000 });
	lapse(tReload + 2500, tUp - 1000, "Cold boot", { dur: 2 });
	await park();
	await until(l0.end + 200);
	await termFocus(0);
	const sinceU = (await termText(P(), 0)).length;
	await P().keyboard.press("ArrowUp");
	await termShows(0, /ll ~\/field-guide/, sinceU, 5000).catch(() => warn("Up did not recall ll ~/field-guide"));
	await pointAt(0, "ll ~/field-guide", { dx: 10 });
	await pause(2200);
	await P().keyboard.press("Enter");
	const tL = await promptAfter(P(), 0, sinceU, 10_000);
	const l1 = await say(lineId(id, 1), { atLeast: tL + 500 });
	await pointAt(0, "index.html");
	await until(l1.end + 300);
	// Action 2: l3afpad from the shell.
	const l2 = await sayThen(lineId(id, 2), { lead: 1500 });
	const w0 = (await wins()).map((w) => w.id);
	await typeText(P(), "l3afpad ~/field-guide/index.html");
	await pause(400);
	await P().keyboard.press("Enter");
	const ed = await waitFor(async () => (await wins()).find((w) => !w0.includes(w.id) && /^wl-/.test(w.id)), { timeout: 60_000, what: "the editor" });
	step("editor again", ed);
	await park();
	await until(l2.end + 200);
	const l3 = await say(lineId(id, 3));
	await until(l3.end + 300);
	// Action 3: the JSPI caption over the saved heading.
	const tJ = now();
	const l4 = await say(lineId(id, 4));
	await until(l4.end + 200);
	const l5 = await say(lineId(id, 5));
	await until(l5.end + 200);
	const l6 = await say(lineId(id, 6));
	await until(l6.end + 600);
	overlay("jspi", tJ, now());
}

// ---------------------------------------------------------------- s05 Close

async function s05() {
	const id = S.s05;
	await until(voiceFree + 200);
	scene(id);
	await pause(1000);
	const l0 = await say(lineId(id, 0));
	await until(l0.end + 200);
	const l1 = await say(lineId(id, 1));
	await until(l1.end + 1500);
	mark({ type: "end" });
	step("END");
}

// ---------------------------------------------------------------- the take

const SCENES = { [S.s00]: s00, [S.s01]: s01, [S.s02]: s02, [S.s03]: s03, [S.s04]: s04, [S.s05]: s05 };
for (const id of SCENE_IDS) SCENES[id] ??= async () => { scene(id); await pause(500); };

await run({ scenes: SCENES, windows: ["student", "instructor"], background: [], studentUrl: "about:blank", startStudent, startInstructor });
