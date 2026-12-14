// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// The take of "Linux Lab: Teach a class" (script.json here): scenes s00 to s05 (T1 to T6)
// in one continuous take of two real browser windows, Lena's (the student) and Daniel's
// (the instructor). Aina (Containers), Marc and Yuki (Networking) and Omar (Linux shell)
// are online in the background; Omar closes his tab in T1, and Aina's own server answers
// in T3. The core (clock, marks, voice lines, setup, capture, sync proof) is
// ../../record/director.mjs (../../record/README.md).
//
// Before the take (the stack's data): ./down.sh --reset && ./up.sh, then
//   node record/prepare-class.mjs --lena-practice "Linux shell"   (Lena's earlier clip)
//   stack/aws/step.sh reset backoffice                             (Lena's request waits)
// and always --no-reset here (the director's reset would delete that data):
//   cd docs/.docs/demo/record && node take.mjs --video backoffice-tour-1 --no-reset [--rehearse ...]
//
// Before the capture, Lena's machine is made ready out of view: the welcome form
// (Containers), the codewhale tab (a fresh profile installs Node.js first), one earlier
// question to her assistant (the usage of T4), ~/empty and ~/field-guide/index.html, the
// container `guide` that serves the empty folder (the failure of T3), and her tab
// "exercise". Aina's machine serves her own page.
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as L from "../../record/lib.mjs";
import * as R from "../../record/rig.mjs";
import {
	BO, D, FAST, GAP, LAB, LENA, OUT, REHEARSE, SCENE_IDS, UA, backgroundStudent, dan, danCmd, dp, full, lena, lenaCmd, lineId, lp,
	mark, now, pause, promptAfter, rand, rel, run, say, sayThen, scene, secs, setTty, setView, shoot, sleep, splitCrops, step,
	take, termText, textBox, tty, typeText, until, voiceFree,
} from "../../record/director.mjs";

const S = Object.fromEntries(SCENE_IDS.map((id) => [id.slice(0, 3), id]));
const AINA = L.persona("aina");
const OMAR = L.persona("omar");
const PLAYER = "dialog.terminal-dialog[open]";
const DESK = "dialog.desktop-dialog[open]";
const DOWNLOADS = "/tmp/class-clips";
const HEADING = { lena: "Lena’s field guide", aina: "Aina’s field guide" };
const BAD_RUN = 'docker run -d --name guide -p 8080:80 -v "$HOME/empty:/usr/share/nginx/html:ro" nginx:alpine';
const INSPECT = "docker inspect -f '{{range .Mounts}}{{.Source}} -> {{.Destination}}{{end}}' guide";
const FIX = 'docker rm -f guide && docker run -d --name guide -p 8080:80 -v "$HOME/field-guide:/usr/share/nginx/html:ro" nginx:alpine';
const QUESTION = "How can Lena tell which folder her guide container serves?";
/** The earlier question of Lena to her assistant (before the take: her usage of T4). */
const EARLIER = "Which containers are running on my machine? Check it in a terminal with one command.";
const warn = (w) => { take.warnings = [...(take.warnings ?? []), w]; console.warn("WARN", w); };
/** Lena's tabs: the exercise tab, the codewhale tab, the assistant's terminal of T4. */
const T = { exercise: null, codewhale: null, tool: null };
let ainaTty = null;
/** Wall times of T3 for T5: the listing on the desktop, the curl error, the fix. */
const W3 = {};

// ---------------------------------------------------------------- helpers

const enc = encodeURIComponent;
const lenaRow = () => L.studentRow(dan.page, LENA.email);

/** A command in a background student's terminal n at the director's typing pace, then the prompt. */
async function bgCmd(page, n, text) {
	await page.evaluate((n) => window.KW.windows.select(n), n);
	const tType = now();
	await typeText(page, text);
	await pause(350 + 200 * rand());
	const since = (await termText(page, n)).length;
	const tEnter = now();
	await page.keyboard.press("Enter");
	const tOut = await promptAfter(page, n, since, 120_000);
	const output = (await termText(page, n)).slice(since);
	step(`bg cmd "${text}"`, { typing: rel(tType), enter: rel(tEnter), prompt: rel(tOut) });
	return { tType, tEnter, tOut, output };
}

/** A command typed fast out of view (setup), then its output. */
async function quiet(page, n, cmd, timeout = 600_000) {
	await page.evaluate((n) => window.KW.windows.select(n), n);
	const r = await L.run(page, cmd, { n, cps: 60, timeout });
	return r.output;
}

/** Daniel's page scrolled with the mouse wheel (real button events) until `top()` (CSS px) is at most `to` (or at least, `up`). */
async function wheelUntil(top, to, { max = 30, x = 900, y = 380, up = false } = {}) {
	await dp.move(x, y, FAST ? 0.1 : 0.5);
	for (let i = 0; i < max; i++) {
		const t = await top();
		if (up ? t >= to : t <= to) break;
		R.xdo(D.instructor, ["click", up ? "4" : "5"]);
		await pause(90);
	}
	await pause(350);
}
const topOf = (loc) => async () => (await loc.boundingBox())?.y ?? 0;
/** Daniel's page wheeled back to its top (the navigation is not sticky). */
const toTop = (page) => wheelUntil(async () => -(await page.evaluate(() => scrollY)), 0, { up: true, max: 40 });

/** In the Students list, a real click on a student's name; once more if the page did not open (the list re-sorts as it polls). */
async function openStudentRow(page, email) {
	const link = page.locator(".directory-table tbody tr", { hasText: email }).locator("td.identity a");
	for (let i = 0; i < 3; i++) {
		await link.waitFor({ timeout: 15_000 });
		await pause(400);
		await wheelUntil(topOf(link), 430); // the pointer only reaches what is in the window
		await dp.clickOn(link, { fx: 0.3, dur: 0.5 });
		if (await page.locator(".tabs").waitFor({ timeout: 6000 }).then(() => true, () => false)) return;
		warn(`the student page of ${email} did not open (${page.url()})`);
		await page.screenshot({ path: join(OUT, `debug-student-${i}.png`) }).catch(() => {});
	}
	throw new Error(`no student page of ${email}`);
}

/** Waits until the live player shows text matching `re`. */
async function playerShows(re, timeout = 30_000) {
	await dan.page.locator(`${PLAYER} .ap-term`).first().waitFor({ timeout });
	await dan.page.waitForFunction(([sel, src, fl]) => new RegExp(src, fl).test(document.querySelector(sel)?.innerText ?? ""),
		[`${PLAYER} .screen`, re.source, re.flags], { timeout });
}

/** Clicks the open player's Close (a real click) and waits until it is gone. */
async function closePlayer(sel = PLAYER) {
	await dp.clickOn(dan.page.locator(sel).getByRole("button", { name: "Close", exact: true }), { dur: 0.6 });
	await dan.page.locator(sel).waitFor({ state: "detached", timeout: 10_000 }).catch(() => {});
}

/** The watch button of a student's terminal (by its tab name, from its tooltip) in the overview row. */
const watchBtn = (email, name) => L.studentRow(dan.page, email).locator(`button.watch-btn[title^="${name} "]`).first();

/** Hovers a locator long enough for Chrome's tooltip, a real pointer. */
async function hoverTip(loc, ms = 1900) {
	await dp.moveTo(loc, { fx: 0.5, fy: 0.55, dur: 0.6 });
	await pause(ms);
}

/** Lena's live terminal tab: select it with a real click on its tab in her Terminal window. */
async function lenaSelect(n) {
	const tab = lena.page.locator(`[data-tab="${n}"], [data-n="${n}"]`).first();
	if (await tab.count()) await lp.clickOn(tab, { dur: 0.5 }).catch(() => lena.page.evaluate((n) => window.KW.windows.select(n), n));
	else await lena.page.evaluate((n) => window.KW.windows.select(n), n);
	await pause(300);
}

/** The split view: Lena's terminal tab (top) over Daniel's player (bottom), the rows to come below. */
async function splitFor(rows, n = tty) {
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

/** The next text of terminal n of a page that matches `re`, after `since` chars. Returns wall ms. */
async function termShows(page, n, re, since = 0, timeout = 60_000) {
	const t0 = now();
	for (;;) {
		if (re.test((await termText(page, n)).slice(since))) return now();
		if (now() - t0 > timeout) throw new Error(`terminal ${n}: no ${re} after ${timeout} ms`);
		await sleep(80);
	}
}

/** The student's page from the backoffice API (Daniel's port). */
const api = async (path) => (await fetch(`${L.persona("daniel").url}api/${path}`)).json();

/** A time-lapse mark for a wait that the video shortens: the label shows the real time removed. */
function lapse(t0, t1, label, { dur = 2.6, lines = [] } = {}) {
	if (FAST) return;
	const real = (t1 - t0) / 1000;
	if (real < dur + 1) return; // nothing to shorten
	const removed = Math.round(real - dur);
	const txt = `${label} · ${removed >= 60 ? `${Math.floor(removed / 60)} min ${removed % 60} s` : `${removed} s`}`;
	mark({ type: "timelapse", to: rel(t1), dur, label: txt, lines }, t0);
	step("time-lapse", { label: txt, real });
}

/** Waits until a lab page's top bar names the workshop (the page asks the backoffice at load, before the welcome form, then after 5 min). */
async function topBarWorkshop(page, name, timeout = 420_000) {
	const t0 = now();
	await page.waitForFunction((n) => document.querySelector(".campus-workshop")?.textContent?.trim() === n, name, { timeout, polling: 1000 })
		.catch(() => warn(`the top bar does not name ${name}`));
	step("top bar workshop", { name, ms: Math.round(now() - t0) });
}

/**
 * Daniel's pointer reaches only what is in the window: before each move to an element, the
 * page is wheeled (real wheel clicks) until the element is in view.
 */
function wheelIntoView(p) {
	const moveTo = p.moveTo.bind(p);
	p.moveTo = async (loc, opts) => {
		await loc.waitFor({ state: "visible", timeout: 60_000 });
		const b = await loc.boundingBox();
		const vh = await loc.page().evaluate(() => innerHeight);
		if (b && !(await loc.evaluate((e) => !!e.closest("dialog")))) {
			if (b.y + Math.min(b.height, 120) > vh - 24) { step("wheel into view", { y: Math.round(b.y), vh }); await wheelUntil(topOf(loc), Math.round(vh * 0.55)); }
			else if (b.y < 8 && (await loc.page().evaluate(() => scrollY)) > 0) { step("wheel into view", { y: Math.round(b.y), vh }); await wheelUntil(async () => ((await loc.page().evaluate(() => scrollY)) <= 0 ? 1e9 : await topOf(loc)()), 110, { up: true }); }
		}
		return moveTo(loc, opts);
	};
}

// ---------------------------------------------------------------- the windows before the capture

async function startInstructor(d, p) {
	// Aina, out of view: her course page and her server, and her own tab "exercise".
	const aina = backgroundStudent("aina");
	ainaTty = await L.openLabTerminal(aina.page, { name: "exercise" });
	await quiet(aina.page, ainaTty, `mkdir -p ~/field-guide && printf '<h1>${HEADING.aina}</h1>\\n' > ~/field-guide/index.html && cd ~`);
	const out = await quiet(aina.page, ainaTty, 'docker run -d --name guide -p 8080:80 -v "$HOME/field-guide:/usr/share/nginx/html:ro" nginx:alpine && clear');
	step("aina ready", { tail: out.slice(-80) });
	// Daniel: downloads to a neutral folder, the overview at its top.
	rmSync(DOWNLOADS, { recursive: true, force: true });
	mkdirSync(DOWNLOADS, { recursive: true });
	const cdp = await d.browser.newBrowserCDPSession();
	await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: DOWNLOADS, eventsEnabled: true });
	await d.page.goto(`${BO}#/`, { waitUntil: "domcontentloaded" });
	await L.openOverview(d.page, BO, { online: 4 });
	await d.page.bringToFront();
	await p.calibrate();
	wheelIntoView(p);
	await d.page.evaluate(() => scrollTo(0, 0));
	await p.park(R.W - 40, 760, 0.3);
}

async function startStudent(l, p) {
	// The cloud card folded (her lease request waits: no amount).
	await l.context.addInitScript({ content: `try { localStorage.setItem("kw.campus-aws-folded", "1"); } catch {}` });
	const t0 = now();
	await L.openLab(l.page, LAB, { practice: "Containers" });
	await L.waitForLab(l.page);
	await L.placeTerminal(l.page);
	step("lena booted", { ms: Math.round(now() - t0) });
	// The codewhale tab (a fresh profile installs Node.js first: minutes).
	for (;;) {
		const cw = (await l.page.evaluate(() => window.KW.windows.list())).find((t) => t.name === "codewhale");
		if (cw) { T.codewhale = cw.n; break; }
		if (now() - t0 > 900_000) throw new Error("no codewhale tab after 15 min");
		await sleep(1000);
	}
	step("codewhale tab", { n: T.codewhale, ms: Math.round(now() - t0) });
	await sleep(4000);
	// The course files and the container that serves the empty folder, in the console.
	await quiet(l.page, 0, `mkdir -p ~/empty ~/field-guide && printf '<h1>${HEADING.lena}</h1>\\n' > ~/field-guide/index.html`);
	const pulled = await quiet(l.page, 0, BAD_RUN);
	step("guide started", { tail: pulled.slice(-90) });
	// The earlier question to her assistant: usage before the take.
	await earlierQuestion(l);
	await quiet(l.page, 0, "clear");
	// Her tab "exercise", empty, in front.
	T.exercise = await L.openLabTerminal(l.page, { name: "exercise" });
	setTty(T.exercise);
	await L.placeTerminal(l.page);
	await topBarWorkshop(l.page, "Containers");
	await l.page.bringToFront();
	await l.page.evaluate(() => document.fonts.ready);
	take.pointerOriginLab = await p.calibrate();
	await p.park(R.W - 90, R.H - 120, 0.3);
	take.measured.lenaReadyMs = Math.round(now() - t0);
}

/** Lena asks her assistant one thing in the codewhale tab and waits for its answer; its terminals close. */
async function earlierQuestion(l) {
	const page = l.page;
	const before = new Set((await page.evaluate(() => window.KW.windows.list())).map((t) => t.n));
	await page.evaluate((n) => window.KW.windows.select(n), T.codewhale);
	await sleep(1500);
	await L.typeHuman(page, EARLIER, { cps: 40, enter: false });
	await page.keyboard.press("Enter");
	const t0 = now();
	let last = "", stable = 0;
	while (now() - t0 < 240_000) {
		await sleep(2000);
		const txt = await termText(page, T.codewhale);
		stable = txt === last ? stable + 2 : 0;
		last = txt;
		if (stable >= 10 && now() - t0 > 20_000) break;
	}
	const after = await page.evaluate(() => window.KW.windows.list());
	for (const t of after.filter((t) => !before.has(t.n))) await page.evaluate((n) => window.KW.windows.close?.(n, { force: true }), t.n).catch(() => {});
	step("earlier question", { ms: Math.round(now() - t0), newTerms: after.filter((t) => !before.has(t.n)).map((t) => t.name) });
}

// ---------------------------------------------------------------- T1: find the class

async function s00() {
	const id = S.s00;
	await until(voiceFree + 200);
	const t0 = scene(id);
	full("instructor");
	if (t0 != null) mark({ type: "plate", plate: "demo", dur: 3.4 });
	const page = dan.page;
	// Line 0 on the plate, line 1 on the masthead.
	await pause(1400);
	await say(lineId(id, 0));
	await until(voiceFree - GAP - 400);
	const l1 = await sayThen(lineId(id, 1), { lead: 300 });
	await dp.moveTo(page.locator(".brand-version"), { fx: 0.6, fy: 1, dy: 6, dur: 0.6 });
	await pause(2000);
	await dp.moveTo(page.locator(".update-meta span"), { fx: 0.9, fy: 1, dy: 6, dur: 0.6 });
	await until(l1.start + 0.7 * secs(lineId(id, 1)) * 1000);
	await dp.moveTo(page.locator(".primary-nav a").nth(2), { fx: 0.5, fy: 1, dy: 8, dur: 0.6 });
	await until(l1.end + 200);
	// Line 2: the counters.
	const metric = (name) => page.locator(".metrics > div", { hasText: name }).locator("dd");
	take.measured.metrics = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".metrics > div")].map((d) => [d.querySelector("dt").textContent, d.querySelector("dd").textContent])));
	step("metrics", take.measured.metrics);
	const l2 = await sayThen(lineId(id, 2), { lead: 400 });
	await dp.moveTo(metric("Students online"), { fx: 1, fy: 0.5, dx: 14, dur: 0.6 });
	await until(l2.start + 0.5 * secs(lineId(id, 2)) * 1000);
	await dp.moveTo(metric("Live terminals"), { fx: 1, fy: 0.5, dx: 14, dur: 0.6 });
	const l3 = await sayThen(lineId(id, 3), { lead: 400 });
	await dp.moveTo(metric("Live desktops"), { fx: 1, fy: 0.5, dx: 14, dur: 0.6 });
	await until(l3.start + 0.55 * secs(lineId(id, 3)) * 1000);
	await dp.moveTo(metric("Open tabs"), { fx: 1, fy: 0.5, dx: 14, dur: 0.6 });
	await until(l3.end + 150);
	// Line 3/4: Lena's row, from her name to her browser.
	const table = page.locator(".online-panel table");
	const l4 = await sayThen(lineId(id, 4), { lead: 300 });
	await wheelUntil(topOf(page.locator(".online-panel h2")), 90);
	const row = lenaRow();
	await dp.moveTo(row.locator("td").nth(0).locator("a"), { fx: 0.8, fy: 0.6, dur: 0.6 });
	await pause(900);
	await dp.moveTo(row.locator("td").nth(1), { fx: 0.6, fy: 0.6, dur: 0.5 });
	await until(l4.start + 0.5 * secs(lineId(id, 4)) * 1000);
	await dp.moveTo(row.locator("td.watch button").first(), { fx: 0.5, fy: 0.6, dur: 0.5 });
	await pause(600);
	await dp.moveTo(row.locator("td.watch button").last(), { fx: 0.5, fy: 0.6, dur: 0.5 });
	await until(l4.end + 100);
	const l5 = await sayThen(lineId(id, 5), { lead: 400 });
	await dp.moveTo(row.locator("td").nth(5), { fx: 0.5, fy: 0.6, dur: 0.6 });
	await until(l5.start + 0.55 * secs(lineId(id, 5)) * 1000);
	await dp.moveTo(row.locator("td").nth(7), { fx: 0.4, fy: 0.6, dur: 0.6 });
	await until(l5.end + 200);
	// Lines 6, 7: the workshop tiles.
	const tiles = page.locator(".workshop-tile");
	const l6 = await sayThen(lineId(id, 6), { lead: 300 });
	await wheelUntil(topOf(page.locator("h2", { hasText: "Workshops" })), 120);
	await dp.moveTo(tiles.filter({ hasText: "Containers" }), { fx: 0.6, fy: 0.7, dur: 0.6 });
	await until(l6.start + 0.55 * secs(lineId(id, 6)) * 1000);
	await dp.moveTo(tiles.filter({ hasText: "Linux shell" }), { fx: 0.6, fy: 0.7, dur: 0.5 });
	await pause(500);
	await dp.moveTo(tiles.filter({ hasText: "Networking" }), { fx: 0.6, fy: 0.7, dur: 0.5 });
	await say(lineId(id, 7));
	await until(voiceFree - GAP - 300);
	// Lines 8 to 10: back to the counters; Omar closes his tab; the next refresh, uncut.
	await wheelUntil(async () => -(await page.evaluate(() => scrollY)), 0, { up: true, max: 40 });
	await dp.moveTo(metric("Students online"), { fx: 1, fy: 0.5, dx: 14, dur: 0.5 });
	const omar = backgroundStudent("omar");
	const l8 = await sayThen(lineId(id, 8), { lead: 300 });
	const tClose = now();
	// The page's own "bye" beacon can land before a heartbeat still in flight (a
	// keepalive request outlives its page), and that beat brings him back. So: read the
	// beacon the page would send, close the page, let late beats land, then deliver it.
	const beacon = await omar.page.evaluate(() => {
		const orig = navigator.sendBeacon.bind(navigator), got = [];
		navigator.sendBeacon = (u, b) => { got.push([new URL(String(u), location.href).href, b]); return true; };
		try { dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false })); } finally { navigator.sendBeacon = orig; }
		const bye = got.find(([u]) => /\/bye$/.test(u));
		return bye ? bye[1].text().then((body) => ({ url: bye[0], body })) : null;
	}).catch((e) => ({ error: e.message }));
	await omar.page.close();
	if (beacon?.url) {
		await sleep(1500);
		const u = new URL(beacon.url), base = new URL(OMAR.url); // his own port of the stack
		u.protocol = base.protocol; u.host = base.host;
		const r = await fetch(u, { method: "POST", body: beacon.body, headers: { "Content-Type": "application/json" } }).catch((e) => ({ status: e.message }));
		step("omar bye", { status: r.status });
	} else warn(`omar bye beacon: ${JSON.stringify(beacon)}`);
	step("omar closed his tab");
	await page.waitForFunction(() => Number([...document.querySelectorAll(".metrics > div")].find((d) => /Students online/.test(d.textContent))?.querySelector("dd")?.textContent) === 4, null, { timeout: 30_000 });
	take.measured.omarGoneMs = Math.round(now() - tClose);
	step("students online 4", { ms: take.measured.omarGoneMs });
	await until(Math.max(l8.end, now() + 700));
	const l9 = await say(lineId(id, 9));
	const recent = page.locator("details.disclosure", { hasText: "Recently offline" });
	await wheelUntil(topOf(page.locator("h2", { hasText: "Account activity" })), 110);
	await dp.clickOn(recent.locator("summary"), { fx: 0.15, fy: 0.5, dur: 0.6 });
	await recent.locator("td a", { hasText: OMAR.email }).waitFor({ timeout: 10_000 }).catch(() => warn("Omar not under Recently offline"));
	await dp.moveTo(recent.locator("td a", { hasText: OMAR.email }), { fx: 1, fy: 0.6, dx: 12, dur: 0.5 }).catch(() => {});
	await until(l9.end + 100);
	const l10 = await say(lineId(id, 10));
	await until(l10.end + 300);
}

// ---------------------------------------------------------------- T2: find Lena

async function s01() {
	const id = S.s01;
	await until(voiceFree + 200);
	scene(id);
	full("instructor");
	const page = dan.page;
	await toTop(page);
	await dp.clickOn(page.locator(".primary-nav a", { hasText: "Students" }), { dur: 0.6 });
	await page.locator(".directory-table tbody tr").first().waitFor({ timeout: 15_000 });
	await pause(500);
	const omarRow = page.locator(".directory-table tbody tr", { hasText: OMAR.email });
	const l0 = await sayThen(lineId(id, 0), { lead: 400 });
	await dp.moveTo(omarRow.locator("td").nth(1), { fx: 0.8, fy: 0.6, dur: 0.6 });
	await until(l0.start + 0.5 * secs(lineId(id, 0)) * 1000);
	await dp.moveTo(omarRow.locator("td").nth(5), { fx: 0.6, fy: 0.6, dur: 0.6 });
	await until(l0.end + 150);
	// Lines 1, 2: search "cont", Online only, the two rows, Clear filters, Lena.
	const l1 = await sayThen(lineId(id, 1), { lead: 400 });
	await dp.clickOn(page.locator(".directory-search input"), { fx: 0.3, dur: 0.6 });
	await pause(300);
	await typeText(page, "cont");
	await pause(500);
	await dp.clickOn(page.locator(".directory-online input"), { dur: 0.6 });
	await page.locator(".filter-result").waitFor({ timeout: 5000 });
	take.measured.filter = await page.locator(".filter-result").innerText();
	await dp.moveTo(page.locator(".directory-table tbody tr").last().locator("td").nth(2), { fx: 0.7, fy: 0.6, dur: 0.6 });
	await until(l1.end + 100);
	const l2 = await say(lineId(id, 2));
	await until(l2.start + 0.45 * secs(lineId(id, 2)) * 1000);
	await dp.clickOn(page.locator(".filter-result button", { hasText: "Clear filters" }), { dur: 0.6 });
	await pause(700);
	await openStudentRow(page, LENA.email);
	await until(l2.end + 150);
	// Lines 3, 4: the facts: the earlier clip, the tailnet machine.
	const fact = (name) => page.locator(".profile-facts > div", { has: page.locator(`dt:text-is("${name}")`) }).locator("dd");
	take.measured.facts = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".profile-facts > div")].map((d) => [d.querySelector("dt").textContent, d.querySelector("dd").innerText])));
	step("facts", take.measured.facts);
	const l3 = await sayThen(lineId(id, 3), { lead: 400 });
	await dp.moveTo(fact("Status"), { fx: 0.9, fy: 0.6, dur: 0.6 });
	await pause(700);
	await dp.moveTo(fact("Coding agent"), { fx: 0.5, fy: 0.6, dur: 0.5 });
	await until(l3.start + 0.5 * secs(lineId(id, 3)) * 1000);
	await dp.moveTo(fact("Desktop recordings"), { fx: 0.95, fy: 0.85, dur: 0.6 }).catch(() => warn("no Desktop recordings fact"));
	await until(l3.end + 100);
	const l4 = await sayThen(lineId(id, 4), { lead: 400 });
	await dp.moveTo(fact("Tailnet machine"), { fx: 0.95, fy: 0.85, dur: 0.6 }).catch(() => warn("no Tailnet machine fact"));
	await until(l4.end + 100);
	// Line 5: the workshop selections and the three tabs (Sessions stays).
	const l5 = await sayThen(lineId(id, 5), { lead: 300 });
	await dp.clickOn(page.locator("details.form-answers summary"), { fx: 0.3, fy: 0.55, dur: 0.6 });
	await page.locator("details.form-answers li time").first().waitFor({ timeout: 5000 });
	take.measured.selections = await page.locator("details.form-answers ul").innerText();
	await wheelUntil(topOf(page.locator(".tabs")), 300);
	await dp.moveTo(page.locator("details.form-answers li time").first(), { fx: 1, fy: 0.9, dx: 8, dur: 0.5 });
	await until(l5.start + 0.5 * secs(lineId(id, 5)) * 1000);
	const tabs = page.locator(".tabs button");
	await dp.moveTo(tabs.nth(0), { fx: 0.5, fy: 1, dy: 6, dur: 0.4 });
	await pause(350);
	await dp.moveTo(tabs.filter({ hasText: "AWS sandbox" }), { fx: 0.5, fy: 1, dy: 6, dur: 0.4 });
	await pause(350);
	await dp.moveTo(tabs.filter({ hasText: "Coding agent" }), { fx: 0.5, fy: 1, dy: 6, dur: 0.4 });
	await until(l5.end + 300);
}

// ---------------------------------------------------------------- T3: help at the failure

async function s02() {
	const id = S.s02;
	await until(voiceFree + 200);
	const tScene = now();
	scene(id);
	full("instructor");
	const page = dan.page;
	const aina = backgroundStudent("aina");
	// Out of view (a cut): the Live overview, Aina's exercise tab by its tooltip.
	await toTop(page);
	await dp.clickOn(page.locator(".primary-nav a", { hasText: "Live overview" }), { dur: 0.5 });
	await page.locator(".online-panel table").waitFor({ timeout: 10_000 });
	await page.evaluate(() => { const h = [...document.querySelectorAll("h2")].find((e) => /Online students/.test(e.textContent)); if (h) scrollTo(0, scrollY + h.getBoundingClientRect().top - 18); });
	await dp.clickOn(watchBtn(AINA.email, "exercise"), { dur: 0.5 });
	await playerShows(/\$\s*$/m);
	await dp.park(R.W - 30, 640, 0.3);
	await pause(300);
	if (!FAST) mark({ type: "cut", to: rel(now()) }, tScene + 40);
	step("cut in: Aina's player");
	// Line 0 while Aina asks her server.
	const r = await bgCmd(aina.page, ainaTty, "curl -s localhost:8080");
	if (!r.output.includes(HEADING.aina)) warn(`Aina's curl: ${r.output.slice(0, 120)}`);
	await playerShows(/field guide/);
	const l0 = await say(lineId(id, 0), { atLeast: r.tOut + 300 });
	await until(l0.start + 1600);
	const pos = await textBox(page, `${PLAYER} .ap-term`, "field guide");
	if (pos) await dp.move(pos.x + pos.w + 12, pos.y + pos.h * 0.6, 0.6);
	await until(l0.end - 400);
	// Lena's exercise tab: her curl, the 403.
	await closePlayer();
	await dp.clickOn(watchBtn(LENA.email, "exercise"), { dur: 0.6 });
	await playerShows(/\$\s*$/m);
	await dp.park(R.W - 30, 640, 0.3);
	await lena.page.evaluate((n) => window.KW.windows.select(n), T.exercise);
	const c1 = await splitFor(4, T.exercise);
	split(c1);
	await pause(500);
	const since = (await termText(lena.page, T.exercise)).length;
	const cu = await lenaCmd("curl -i localhost:8080/");
	if (!/403 Forbidden/.test(cu.output)) warn(`Lena's curl: ${cu.output.slice(0, 160)}`);
	W3.curl = cu.tEnter;
	await say(lineId(id, 1), { atLeast: cu.tOut - 300 });
	await until(voiceFree - GAP + 200);

	// T3.2: the desktop: its tooltip, Watch live; Lena's listing.
	full("instructor");
	await closePlayer();
	const deskBtn = lenaRow().locator('button.watch-btn[title^="Desktop"]').first();
	await hoverTip(deskBtn, 1800);
	take.measured.deskTip = await deskBtn.getAttribute("title");
	await dp.click(60);
	await page.locator(`${DESK} video`).waitFor({ timeout: 20_000 });
	await page.waitForFunction((sel) => (document.querySelector(sel)?.videoWidth ?? 0) > 0, `${DESK} video`, { timeout: 20_000 });
	await dp.park(R.W - 30, 700, 0.4);
	await pause(800);
	full("student");
	const l2 = await sayThen(lineId(id, 2), { lead: 500 });
	const lsBefore = (await termText(lena.page, T.exercise)).length;
	const ls = await lenaCmd("ls ~/field-guide");
	if (!/index\.html/.test(ls.output)) warn(`ls: ${ls.output}`);
	W3.ls = ls.tOut;
	// The dialog cuts the bottom of the picture on this short window (product layout), and the
	// listing is there: the live desktop goes full screen (off view) for lines 3 and 4.
	const deskFs = await page.locator(`${DESK} video`).evaluate((v) => v.requestFullscreen().then(() => true, (e) => e.message)).catch((e) => e.message);
	if (deskFs !== true) warn(`live desktop: no full screen (${deskFs})`);
	take.measured.deskFullscreen = deskFs === true;
	await until(Math.max(l2.end + 100, now() + 1500));
	full("instructor");
	const l3 = await say(lineId(id, 3));
	await until(l3.start + 1200);
	const l4 = await say(lineId(id, 4));
	await until(l4.end - 600);
	if (deskFs === true) {
		await page.evaluate(() => document.fullscreenElement && document.exitFullscreen()).catch(() => {});
		await page.waitForFunction(() => !document.fullscreenElement, null, { timeout: 3000 }).catch(() => warn("live desktop: still full screen"));
		await pause(500);
	}

	// T3.3: the exercise terminal again; Take control; the notice.
	await closePlayer(DESK);
	await dp.clickOn(watchBtn(LENA.email, "exercise"), { dur: 0.6 });
	await playerShows(/index\.html/);
	const takeBtn = page.locator(PLAYER).getByRole("button", { name: "Take control" });
	const l5 = await sayThen(lineId(id, 5), { lead: 400 });
	await dp.moveTo(takeBtn, { fx: 0.5, fy: 0.55, dur: 0.6 });
	await until(l5.start + 0.55 * secs(lineId(id, 5)) * 1000);
	await dp.click(40);
	await page.locator(PLAYER).getByRole("button", { name: "Release control" }).waitFor({ timeout: 20_000 });
	await lena.page.getByText(/took control of/).first().waitFor({ timeout: 10_000 }).catch(() => warn("no take-control notice"));
	await dp.park(R.W - 30, 640, 0.4);
	await until(l5.end + 50);
	full("student");
	const l6 = await say(lineId(id, 6));
	await until(l6.end + 150);

	// T3.4: the inspection, typed by Daniel in her terminal.
	split(await splitFor(4, T.exercise));
	const l7 = await sayThen(lineId(id, 7), { lead: 400 });
	const ins = await danCmd(INSPECT);
	const insOut = (await termText(lena.page, T.exercise));
	if (!/empty -> \/usr\/share\/nginx\/html/.test(insOut.slice(-300))) warn("the inspection shows no /empty source");
	await until(Math.max(l7.end, ins.tOut + 500));
	const l8 = await say(lineId(id, 8), { atLeast: ins.tOut + 500 });
	await until(l8.end + 100);

	// T3.5: the whole command through the message box.
	full("instructor");
	const box = page.locator(`${PLAYER} #say-box`);
	const l9 = await sayThen(lineId(id, 9), { lead: 400 });
	await dp.clickOn(box, { fx: 0.25, fy: 0.5, dur: 0.6 });
	await pause(300);
	await typeText(page, FIX, { cps: 16 });
	await dp.moveTo(page.locator(`${PLAYER} form.say button[type="submit"]`), { fx: 0.5, fy: 0.55, dur: 0.6 });
	await until(l9.end - 200);
	const fixSince = (await termText(lena.page, T.exercise)).length;
	await dp.click(60);
	W3.fix = now();
	step("Send");
	split(await splitFor(3, T.exercise));
	const fixOut = await promptAfter(lena.page, T.exercise, fixSince, 120_000);
	const out = (await termText(lena.page, T.exercise)).slice(fixSince);
	take.measured.fix = { ms: Math.round(fixOut - W3.fix), tail: out.slice(-120) };
	const l10 = await say(lineId(id, 10), { atLeast: W3.fix + 600 });
	await until(Math.max(l10.end, fixOut) + 100);
	const l11 = await say(lineId(id, 11));
	await until(l11.end + 100);

	// T3.6: Release control; the notice; Lena's own curl.
	full("instructor");
	const relBtn = page.locator(PLAYER).getByRole("button", { name: "Release control" });
	await dp.moveTo(relBtn, { fx: 0.5, fy: 0.55, dur: 0.5 });
	const l12 = await sayThen(lineId(id, 12), { lead: 500 });
	await dp.click(40);
	await page.locator(PLAYER).getByRole("button", { name: "Take control" }).waitFor({ timeout: 10_000 });
	await lena.page.getByText(/let go of/).first().waitFor({ timeout: 10_000 }).catch(() => warn("no let-go notice"));
	await dp.park(R.W - 30, 640, 0.4);
	full("student");
	await pause(900);
	split(await splitFor(3, T.exercise));
	await lena.page.evaluate((n) => window.KW.windows.select(n), T.exercise);
	const ok = await lenaCmd("curl -s localhost:8080/");
	if (!ok.output.includes(HEADING.lena)) warn(`Lena's last curl: ${ok.output.slice(0, 120)}`);
	W3.ok = ok.tOut;
	await until(Math.max(l12.end, ok.tOut + 300));
	const l13 = await say(lineId(id, 13), { atLeast: ok.tOut + 300 });
	await until(l13.end + 300);
}

// ---------------------------------------------------------------- T4: teach through the assistant

/** Lena's terminals but the codewhale tab: { n: text length }. */
const lengths = () => lena.page.evaluate(() => Object.fromEntries(window.KW.windows.list().map((t) => [t.n, window.KW.windows.text(t.n).length])));
/** The first terminal (not codewhale) with a new typed command since `before`: { n, cmd }. */
async function typedSince(before) {
	return lena.page.evaluate(({ b, skip }) => {
		for (const t of window.KW.windows.list()) {
			if (t.n === skip) continue;
			const txt = window.KW.windows.text(t.n).slice(b[t.n] ?? 0);
			const m = txt.split("\n").map((l) => l.match(/\$ (\S.*)$/)?.[1]).filter(Boolean);
			if (m.length) return { n: t.n, name: t.name, cmd: m[0], isNew: !(t.n in b) };
		}
		return null;
	}, { b: before, skip: T.codewhale });
}

async function s03() {
	const id = S.s03;
	await until(voiceFree + 200);
	scene(id);
	full("instructor");
	const page = dan.page;
	await closePlayer();
	// Students → Lena → Coding agent.
	await toTop(page);
	await dp.clickOn(page.locator(".primary-nav a", { hasText: "Students" }), { dur: 0.5 });
	await openStudentRow(page, LENA.email);
	await wheelUntil(topOf(page.locator(".tabs")), 300);
	await dp.clickOn(page.locator(".tabs button", { hasText: "Coding agent" }), { dur: 0.6 });
	const usage = page.locator("section[aria-label='Coding agent'] .profile-facts");
	await usage.waitFor({ timeout: 15_000 });
	await wheelUntil(topOf(page.locator("h2", { hasText: "Coding agent" })), 80);
	take.measured.usageBefore = await usage.innerText();
	step("usage before", { text: take.measured.usageBefore.replace(/\s+/g, " ") });
	const l0 = await sayThen(lineId(id, 0), { lead: 400 });
	await dp.moveTo(usage.locator("> div").nth(0), { fx: 0.9, fy: 0.8, dur: 0.6 });
	await until(l0.start + 0.5 * secs(lineId(id, 0)) * 1000);
	await dp.moveTo(usage.locator("> div").nth(1), { fx: 0.9, fy: 0.6, dur: 0.6 });
	await until(l0.end + 100);
	const l1 = await sayThen(lineId(id, 1), { lead: 300 });
	await dp.moveTo(usage.locator("> div").nth(1).locator("dd"), { fx: 0.2, fy: 1, dy: 8, dur: 0.5 });
	await until(l1.end + 150);

	// T4.2: Talk to Codewhale: the question goes to her assistant.
	await wheelUntil(async () => -(await page.evaluate(() => scrollY)), 0, { up: true, max: 30 });
	await lenaSelect(T.codewhale);
	const l2 = await sayThen(lineId(id, 2), { lead: 400 });
	await dp.clickOn(page.getByRole("button", { name: "Talk to Codewhale" }), { dur: 0.6 });
	const box = page.locator(`${PLAYER} #say-box`);
	await box.waitFor({ state: "visible", timeout: 20_000 });
	await page.waitForFunction(() => !document.querySelector("#say-box")?.disabled, null, { timeout: 20_000 });
	await pause(400);
	await typeText(page, QUESTION, { cps: 15 });
	await dp.moveTo(page.locator(`${PLAYER} form.say button[type="submit"]`), { fx: 0.5, fy: 0.55, dur: 0.5 });
	await until(l2.end - 300);
	const before = await lengths();
	await dp.click(60);
	const tAsk = now();
	step("question sent");
	await dp.park(R.W - 30, 700, 0.4);
	await termShows(lena.page, T.codewhale, /folder her guide/, 0, 20_000).catch(() => warn("the question is not in the codewhale tab"));
	full("student");
	const l3 = await say(lineId(id, 3), { atLeast: now() + 200 });
	await until(l3.end + 200);

	// T4.3: the real answer: the explanation, one command in a shell she sees, its result.
	full("instructor");
	const tWait = now();
	let typed = null;
	while (!typed && now() - tAsk < 240_000) { typed = await typedSince(before); if (!typed) await sleep(250); }
	if (!typed) throw new Error("the assistant typed no command in 4 min");
	take.measured.assistant = { firstTypedMs: Math.round(now() - tAsk), terminal: typed.name, isNew: typed.isNew, cmd: typed.cmd };
	step("assistant typed", take.measured.assistant);
	// Keep the last 3 s before the command; shorten the rest of the wait.
	const tTyped = now();
	lapse(tWait, tTyped - 3000, "Waiting for the assistant");
	T.tool = typed.n;
	const l4 = await say(lineId(id, 4), { atLeast: now() });
	await until(l4.start + 0.5 * secs(lineId(id, 4)) * 1000);
	await lenaSelect(T.tool);
	full("student");
	// The command's output, then the assistant's explanation.
	await promptAfter(lena.page, T.tool, Math.max(0, (before[T.tool] ?? 0)), 60_000).catch(() => warn("no prompt after the assistant's command"));
	await until(l4.end + 600);
	const tCmd = now();
	let last = "", stable = 0;
	while (now() - tAsk < 300_000) {
		await sleep(500);
		const txt = await termText(lena.page, T.codewhale);
		stable = txt === last ? stable + 0.5 : 0;
		last = txt;
		if (stable >= 6) break;
	}
	take.measured.assistant.totalMs = Math.round(now() - tAsk);
	full("instructor");
	lapse(tCmd + 1500, now() - 4000, "Waiting for the assistant");
	const l5 = await say(lineId(id, 5), { atLeast: now() - 3500 });
	await until(l5.end + 100);
	const l6 = await say(lineId(id, 6));
	await until(l6.start + 0.6 * secs(lineId(id, 6)) * 1000);
	await dp.clickOn(page.locator(PLAYER).getByRole("button", { name: "Release control" }), { dur: 0.5 }).catch(() => warn("no Release control after Talk"));
	await until(l6.end + 200);

	// T4.4: the usage again, after the gateway's refresh.
	await closePlayer();
	await dp.clickOn(page.locator(".tabs button", { hasText: "Coding agent" }), { dur: 0.5 });
	await usage.waitFor({ timeout: 15_000 });
	await wheelUntil(topOf(page.locator("h2", { hasText: "Coding agent" })), 80);
	const reqs = async () => Number((await usage.locator("> div").nth(1).locator("dd").innerText()).replace(/[^\d].*$/s, "").replace(/,/g, ""));
	const r0 = Number(take.measured.usageBefore.match(/Requests[^\n]*\n\s*([\d,]+)/)?.[1]?.replace(/,/g, "") ?? 0);
	const tRef = now();
	while ((await reqs()) <= r0 && now() - tRef < 300_000) {
		await sleep(3000);
		await dp.clickOn(page.locator(".tabs button", { hasText: "Sessions" }), { dur: 0.3 });
		await dp.clickOn(page.locator(".tabs button", { hasText: "Coding agent" }), { dur: 0.3 });
		await usage.waitFor({ timeout: 15_000 });
	}
	take.measured.usageAfter = await usage.innerText();
	step("usage after", { text: take.measured.usageAfter.replace(/\s+/g, " "), ms: Math.round(now() - tRef) });
	lapse(tRef, now() - 600, "Usage refresh");
	const l7 = await sayThen(lineId(id, 7), { lead: 300, notBefore: now() });
	await dp.moveTo(usage.locator("> div").nth(1), { fx: 0.9, fy: 0.6, dur: 0.6 });
	await until(l7.end + 100);
	const l8 = await sayThen(lineId(id, 8), { lead: 300 });
	await dp.moveTo(usage.locator("> div").nth(2), { fx: 0.9, fy: 0.6, dur: 0.6 });
	await until(l8.end + 300);
}

// ---------------------------------------------------------------- T5: find the evidence

/**
 * On the exercise recording's (idle-limited, 2 s) timeline: the curl with 403, the sent
 * command, Lena's own successful curl. From the cast file (the player's own source).
 */
async function castPoints(recId) {
	const res = await fetch(`${L.persona("daniel").url}api/recordings/${recId}.cast`);
	const rows = (await res.text()).split("\n").filter(Boolean);
	const head = JSON.parse(rows[0]);
	const v3 = head.version === 3;
	let abs = 0, prev = 0, adj = 0, buf = "";
	const ev = [];
	for (const row of rows.slice(1)) {
		let e;
		try { e = JSON.parse(row); } catch { continue; }
		if (!Array.isArray(e)) continue;
		abs = v3 ? abs + e[0] : e[0];
		adj += Math.min(2, abs - prev);
		prev = abs;
		if (e[1] !== "o") continue;
		ev.push({ adj, from: buf.length });
		buf += e[2];
	}
	const at = (pos) => { let t = null; for (const x of ev) { if (x.from <= pos) t = x.adj; else break; } return t; };
	const e403 = buf.indexOf("403 Forbidden");
	const curl = e403 >= 0 ? buf.lastIndexOf("curl", e403) : -1;
	const fix = buf.indexOf("docker rm -f guide");
	const good = fix >= 0 ? buf.indexOf(HEADING.lena, fix) : -1;
	const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);
	return { total: r2(adj), curl: r2(at(curl)), err: r2(at(e403)), fix: r2(at(fix)), good: r2(at(good)) };
}

/** A real click on the asciinema player's progress bar at recording second `t`. */
async function seekCast(t, total) {
	const bar = await dan.page.locator(`${PLAYER} .ap-progressbar`).first().boundingBox();
	await dp.move(bar.x + bar.width * Math.max(0, Math.min(1, t / total)), bar.y + bar.height / 2, 0.6);
	await pause(200);
	await dp.click(50);
}

/**
 * A real click on a <video controls> timeline at second t: the click goes to the measured
 * timeline of Chrome's controls (calibrated: one click, read currentTime, correct once).
 */
async function seekVideo(page, ptr, sel, t) {
	const v = page.locator(sel);
	const b = await v.boundingBox();
	const dur = await v.evaluate((e) => e.duration);
	const y = b.y + b.height - 22;
	// Chrome's controls: the timeline runs from about 16 px to the right end less 16 px, above the buttons.
	let x0 = b.x + 18, x1 = b.x + b.width - 18;
	// The controls fade out while the video plays: a click on hidden controls toggles play,
	// so the pointer rests on the timeline until they show.
	const go = async (tt) => { await ptr.move(x0 + (x1 - x0) * Math.max(0, Math.min(1, tt / dur)), y, 0.5); await pause(700); await ptr.click(50); await pause(500); };
	await go(t);
	let got = await v.evaluate((e) => e.currentTime), tries = 1;
	if (Math.abs(got - t) > 1.2) { await go(t + (t - got)); tries++; got = await v.evaluate((e) => e.currentTime); }
	let forced = false;
	if (Math.abs(got - t) > 3) { // the last resort: the same place, set by the page
		forced = true;
		await v.evaluate((e, tt) => { e.currentTime = tt; return e.play().catch(() => {}); }, t);
		await pause(300);
	}
	return { dur, t, tries, forced, got: await v.evaluate((e) => e.currentTime) };
}

/** Waits (at most 10 s) until the playing video at `sel` reaches second t: the change is on screen. */
async function videoReaches(pg, sel, t) {
	await pg.waitForFunction(([s, tt]) => { const v = document.querySelector(s); return !v || v.paused || v.ended || v.currentTime >= tt; },
		[sel, t], { timeout: 10_000 }).catch(() => warn(`video did not reach ${t.toFixed(1)} s`));
}

/**
 * The clip full screen (a double click on the picture): on this short window the
 * player's frame cuts the bottom of the picture, where the terminal's last lines are.
 * The pointer's origin moves to the screen's corner meanwhile. Returns a function that
 * leaves full screen the same way (the video's play state stays as it was).
 */
async function videoFullscreen(pg, ptr, sel) {
	const saved = { ox: ptr.ox, oy: ptr.oy };
	await ptr.moveTo(pg.locator(sel), { fx: 0.5, fy: 0.4, dur: 0.5 });
	await ptr.click(40);
	await ptr.click(30);
	const fs = await pg.waitForFunction(() => !!document.fullscreenElement, null, { timeout: 3000 }).then(() => true, () => false);
	if (!fs) { warn("clip: no full screen"); return { fs, leave: async () => {} }; }
	await pause(800);
	await ptr.calibrate();
	return {
		fs,
		leave: async () => {
			await ptr.move(640, 260, 0.4);
			await ptr.click(40);
			await ptr.click(30);
			await pg.waitForFunction(() => !document.fullscreenElement, null, { timeout: 3000 }).catch(() => warn("clip: still full screen"));
			ptr.ox = saved.ox; ptr.oy = saved.oy;
			await pause(600);
		},
	};
}

async function s04() {
	const id = S.s04;
	await until(voiceFree + 200);
	scene(id);
	const page = dan.page;
	// T5.1: Lena logs out.
	full("student");
	await lp.calibrate().catch(() => {});
	const l0 = await sayThen(lineId(id, 0), { lead: 500 });
	await lp.clickOn(lena.page.locator("#campus-who"), { dur: 0.6 });
	await lena.page.locator("#campus-logout").waitFor({ timeout: 5000 });
	await pause(900);
	await lp.clickOn(lena.page.locator("#campus-logout"), { dur: 0.5 });
	const okBtn = lena.page.getByRole("button", { name: "Log out", exact: true }).last();
	await okBtn.waitFor({ timeout: 5000 });
	await pause(800);
	await lp.clickOn(okBtn, { dur: 0.5 });
	const tOut = now();
	await lena.page.waitForURL(/sign_out|signed/i, { timeout: 20_000 }).catch(() => {});
	step("lena logged out");
	await until(l0.end + 100);
	// Daniel: Lena's Sessions, the exercise recording when it is ready.
	full("instructor");
	await dp.clickOn(page.locator(".tabs button", { hasText: "Sessions" }), { dur: 0.5 });
	// Groups follow the PRACTICES order: Linux shell first (open), Containers second,
	// open only while Lena is live. Fold the first and keep Containers open by hand.
	const group = page.locator('section.workshop[aria-label="Containers"]');
	const shell = page.locator('section.workshop[aria-label="Linux shell"]');
	await group.waitFor({ timeout: 15_000 });
	const exRow = group.locator("li", { has: page.locator('strong:text-is("exercise")') }).first();
	const tWait = now();
	if ((await shell.count()) && (await shell.locator(".workshop-heading").getAttribute("aria-expanded")) === "true") {
		await dp.clickOn(shell.locator(".workshop-heading"), { fx: 0.05, dur: 0.5 });
		await pause(400);
	}
	while ((await exRow.getByRole("button", { name: /^Play recording/ }).count()) === 0) {
		if (now() - tWait > 120_000) throw new Error("no recording of the exercise tab");
		if ((await group.locator(".workshop-heading").getAttribute("aria-expanded")) === "false") {
			await dp.clickOn(group.locator(".workshop-heading"), { fx: 0.05, dur: 0.4 });
			await pause(400);
		}
		await sleep(250);
	}
	take.measured.recordingReadyMs = Math.round(now() - tOut);
	lapse(tWait, now() - 300, "Recording ready");
	const l1 = await sayThen(lineId(id, 1), { lead: 400, notBefore: now() });
	await dp.moveTo(page.locator(".profile-facts > div", { has: page.locator('dt:text-is("asciinema account")') }).locator("dd"), { fx: 0.9, fy: 0.6, dur: 0.6 });
	await until(l1.end + 100);

	// T5.2: the Containers group, fold and open; With recording.
	const l2 = await sayThen(lineId(id, 2), { lead: 300 });
	await wheelUntil(topOf(page.locator(".filters")), 90);
	const other = shell.locator(".workshop-heading");
	await dp.moveTo(other, { fx: 0.5, fy: 0.5, dur: 0.6 }).catch(() => {});
	await until(l2.start + 0.5 * secs(lineId(id, 2)) * 1000);
	await dp.moveTo(group.locator(".workshop-heading .grow"), { fx: 0.6, fy: 0.6, dur: 0.6 });
	await pause(500);
	await dp.clickOn(group.locator(".workshop-heading"), { fx: 0.05, dur: 0.4 });
	await pause(900);
	await dp.clickOn(group.locator(".workshop-heading"), { fx: 0.05, dur: 0.3 });
	await pause(500);
	if ((await group.locator(".workshop-heading").getAttribute("aria-expanded")) !== "true") {
		await dp.clickOn(group.locator(".workshop-heading"), { fx: 0.05, dur: 0.3 });
		await pause(300);
	}
	await until(l2.end + 100);
	const l3 = await sayThen(lineId(id, 3), { lead: 400 });
	await dp.clickOn(page.locator(".filters button", { hasText: "With recording" }), { dur: 0.6 });
	await until(l3.end + 150);

	// T5.3: the exercise recording: the 403, then the sent command and her good curl.
	const play = exRow.getByRole("button", { name: /^Play recording/ }).first();
	const l4 = await sayThen(lineId(id, 4), { lead: 400 });
	await dp.moveTo(exRow.locator(".session-meta"), { fx: 0.5, fy: 0.6, dur: 0.6 });
	await pause(600);
	await dp.clickOn(play, { dur: 0.5 });
	await page.locator(`${PLAYER} .ap-progressbar`).first().waitFor({ timeout: 15_000 });
	const recId = Number(new URLSearchParams(page.url().split("?")[1] ?? "").get("rec"));
	const cp = await castPoints(recId);
	take.measured.cast = { rec: recId, ...cp };
	step("cast points", take.measured.cast);
	if (cp.curl == null || cp.fix == null || cp.good == null) warn(`recording ${recId}: points missing`);
	await pause(500);
	await seekCast(Math.max(0, (cp.curl ?? 0) - 0.8), cp.total);
	await dp.park(R.W - 30, 700, 0.4);
	await until(Math.max(l4.end, now() + 2500));
	const l5 = await say(lineId(id, 5));
	await until(l5.start + 0.4 * secs(lineId(id, 5)) * 1000);
	await seekCast(Math.max(0, (cp.fix ?? 0) - 0.6), cp.total);
	await dp.park(R.W - 30, 700, 0.4);
	// Play on until her heading, then pause.
	const playFor = Math.max(1.5, (cp.good ?? cp.fix) - cp.fix + 1.0);
	await sleep(playFor * 1000);
	await dp.clickOn(page.locator(`${PLAYER} .ap-playback-button`).first(), { dur: 0.4 });
	take.measured.castPausedAt = await page.locator(`${PLAYER} .ap-time-elapsed`).innerText().catch(() => null);
	await dp.park(R.W - 30, 700, 0.4);
	await until(l5.end + 300);

	// T5.4: the desktop clip: its tooltip "In object storage".
	await closePlayer();
	const l6 = await sayThen(lineId(id, 6), { lead: 400 });
	await dp.clickOn(page.locator(".filters button", { hasText: "Desktops" }), { dur: 0.6 });
	const deskRow = group.locator("li", { has: page.locator('strong:text-is("Desktop")') }).first();
	const clipBtn = deskRow.locator('button[title="In object storage"]').first();
	const tUp = now();
	while ((await clipBtn.count()) === 0) {
		if (now() - tUp > 240_000) throw new Error("the clip did not reach object storage");
		await sleep(500);
	}
	take.measured.clipStoredMs = Math.round(now() - tOut);
	lapse(tUp, now() - 300, "Clip upload");
	await until(l6.end - 300);
	await dp.moveTo(deskRow.locator(".session-meta"), { fx: 0.5, fy: 0.6, dur: 0.5 });
	const l7 = await sayThen(lineId(id, 7), { lead: 400 });
	await hoverTip(clipBtn, 2200);
	await until(l7.end + 100);

	// T5.5: the clip in the page: seek before the listing, play over it, pause.
	const st = await api(`students/${enc(LENA.email)}`);
	const clips = [];
	JSON.stringify(st, (k, v) => { if (v && typeof v === "object" && Array.isArray(v.clips) && v.created) for (const c of v.clips) clips.push({ desk: v, c }); return v; });
	const mine = clips.filter((x) => x.c.status === "stored").sort((a, b) => Date.parse(b.desk.created) - Date.parse(a.desk.created))[0];
	const clipDur = mine?.c.duration ?? null;
	// The clip ends when she logs out: its start is the logout less its length.
	const relLs = clipDur ? clipDur - (tOut - W3.ls) / 1000 : null;
	take.measured.clip = { desk: mine?.desk.id, clip: mine?.c.id, duration: clipDur, lsAt: relLs && Math.round(relLs * 10) / 10 };
	step("clip", take.measured.clip);
	const l8 = await sayThen(lineId(id, 8), { lead: 300 });
	await dp.click(60);
	const vsel = `${DESK} video`;
	await page.locator(vsel).waitFor({ timeout: 15_000 });
	await page.waitForFunction((s) => (document.querySelector(s)?.readyState ?? 0) >= 1, vsel, { timeout: 15_000 });
	const full1 = await videoFullscreen(page, dp, vsel);
	take.measured.clipFullscreen = full1.fs;
	take.measured.seekClip = await seekVideo(page, dp, vsel, Math.max(0, (relLs ?? 5) - 3.5));
	await dp.park(R.W - 30, 700, 0.4);
	await until(l8.end + 100);
	await sleep(Math.max(0, 3500 - (now() - l8.end)));
	await videoReaches(page, vsel, (relLs ?? 5) + 1.8);
	await page.locator(vsel).evaluate((v) => v.paused || v.pause());
	take.measured.clipPausedAt = await page.locator(vsel).evaluate((v) => v.currentTime);
	const l9 = await say(lineId(id, 9));
	await until(l9.end + 100);
	await full1.leave();
	if (!(await page.locator(`${DESK} a.download`).isVisible())) warn("clip: the player closed with full screen");

	// T5.6: Download; the saved file in a new tab, played over the same change.
	const dl = page.locator(`${DESK} a.download`);
	const l10 = await sayThen(lineId(id, 10), { lead: 400 });
	await dp.clickOn(dl, { dur: 0.5 });
	const tDl = now();
	let file = null;
	while (!file && now() - tDl < 60_000) {
		file = readdirSync(DOWNLOADS).find((f) => /\.webm$/.test(f) && !/crdownload/.test(f)) ?? null;
		if (!file) await sleep(200);
	}
	take.measured.download = { file, ms: Math.round(now() - tDl) };
	step("downloaded", take.measured.download);
	await pause(1200);
	// The folder's address typed in the address bar, opened in a new tab (Alt+Enter:
	// no new-tab page), the folder's listing, the file.
	R.xdo(D.instructor, ["key", "ctrl+l"]);
	await pause(500);
	await typeXdo(`file://${DOWNLOADS}/`);
	R.xdo(D.instructor, ["key", "alt+Return"]);
	await pause(1200);
	const tab2 = dan.context.pages().at(-1);
	const link = tab2.locator("a", { hasText: file ?? ".webm" }).first();
	const p2 = new R.Pointer(D.instructor, tab2, rand);
	p2.ox = dp.ox; p2.oy = dp.oy; p2.x = dp.x; p2.y = dp.y;
	await p2.clickOn(link, { dur: 0.6 });
	await tab2.waitForSelector("video", { timeout: 15_000 });
	await tab2.waitForFunction(() => (document.querySelector("video")?.readyState ?? 0) >= 1, null, { timeout: 15_000 });
	await until(l10.end + 100);
	const l11 = await sayThen(lineId(id, 11), { lead: 300 });
	take.measured.seekFile = await seekVideo(tab2, p2, "video", Math.max(0, (relLs ?? 5) - 3));
	await p2.park(R.W - 30, 760, 0.4);
	await until(l11.end + 1200);
	await videoReaches(tab2, "video", (relLs ?? 5) + 1.8);
	await tab2.locator("video").evaluate((v) => v.pause());

	// T5.7: the clip's address, copied, in a new tab.
	R.xdo(D.instructor, ["key", "ctrl+w"]);
	await pause(800);
	await page.bringToFront();
	const l12 = await sayThen(lineId(id, 12), { lead: 400 });
	await dp.moveDev(700, 75, 0.6);
	await dp.click(60);
	await pause(400);
	R.xdo(D.instructor, ["key", "ctrl+c"]);
	await pause(500);
	take.measured.clipUrl = page.url();
	// Alt+Enter opens the address in a new tab without Chrome's new-tab page (its logo).
	R.xdo(D.instructor, ["key", "ctrl+v"]);
	await pause(350);
	R.xdo(D.instructor, ["key", "alt+Return"]);
	let tab3 = await waitNewPage(page);
	if (tab3 === page) {
		warn("alt+Return opened no tab: ctrl+t");
		R.xdo(D.instructor, ["key", "ctrl+t"]);
		await pause(450);
		R.xdo(D.instructor, ["key", "ctrl+v"]);
		await pause(350);
		R.xdo(D.instructor, ["key", "Return"]);
		tab3 = await waitNewPage(page);
	}
	const v3 = `${DESK} video`;
	await tab3.waitForSelector(v3, { timeout: 20_000 });
	await tab3.waitForFunction((s) => (document.querySelector(s)?.readyState ?? 0) >= 1, v3, { timeout: 15_000 });
	// The same moment in the new tab: full screen, the same seek, paused on the listing.
	const p3 = new R.Pointer(D.instructor, tab3, rand);
	p3.ox = dp.ox; p3.oy = dp.oy; p3.x = dp.x; p3.y = dp.y;
	await until(l12.end + 100);
	const l13 = await sayThen(lineId(id, 13), { lead: 300 });
	const full3 = await videoFullscreen(tab3, p3, v3);
	take.measured.seekTab3 = await seekVideo(tab3, p3, v3, Math.max(0, (relLs ?? 5) - 2));
	await p3.park(R.W - 30, 700, 0.4);
	await until(Math.max(l13.end + 400, now() + 2500));
	await videoReaches(tab3, v3, (relLs ?? 5) + 1.8);
	await tab3.locator(v3).evaluate((v) => v.pause());
	take.measured.tab3PausedAt = await tab3.locator(v3).evaluate((v) => v.currentTime);
	await pause(1200);
	await full3.leave();
	dp.x = p3.x; dp.y = p3.y;
	take.measured.tab3 = tab3.url();
}

/** Types text into the focused X window (Chrome's address bar) with xdotool, at a typing pace. */
async function typeXdo(text) {
	R.xdo(D.instructor, ["type", "--delay", FAST ? "10" : "70", text]);
}

/** The newest page of Daniel's context other than `not`. */
async function waitNewPage(not) {
	for (let i = 0; i < 100; i++) {
		const p = dan.context.pages().at(-1);
		if (p && p !== not && /desk|video/.test(p.url())) return p;
		await sleep(100);
	}
	return dan.context.pages().at(-1);
}

// ---------------------------------------------------------------- T6: close

async function s05() {
	const id = S.s05;
	await until(voiceFree + 200);
	scene(id);
	full("instructor");
	// The copied clip's tab closes; Lena's Sessions page at rest.
	R.xdo(D.instructor, ["key", "ctrl+w"]);
	await pause(700);
	await dan.page.bringToFront();
	await closePlayer(DESK).catch(() => {});
	await dp.clickOn(dan.page.locator(".filters button", { hasText: "All" }), { dur: 0.5 }).catch(() => {});
	await dp.park(R.W - 30, 760, 0.5);
	const l0 = await say(lineId(id, 0));
	await until(l0.end + 100);
	const l1 = await say(lineId(id, 1));
	await until(l1.end + 100);
	const l2 = await say(lineId(id, 2));
	await until(l2.end + 1500);
	mark({ type: "end" });
	step("END", { w3: Object.fromEntries(Object.entries(W3).map(([k, v]) => [k, rel(v)])) });
}

/** A scene that saves a picture of each window when it fails (OUT/fail-<scene>-<window>.png). */
const shotOnFail = (id, fn) => async () => {
	try { await fn(); } catch (e) {
		for (const [name, w] of [["instructor", dan], ["student", lena]]) for (const [i, pg] of (w?.context.pages() ?? []).entries())
			await pg.screenshot({ path: join(OUT, `fail-${id.slice(0, 3)}-${name}-${i}.png`) }).catch(() => {});
		throw e;
	}
};

await run({
	scenes: { [S.s00]: shotOnFail(S.s00, s00), [S.s01]: shotOnFail(S.s01, s01), [S.s02]: shotOnFail(S.s02, s02), [S.s03]: shotOnFail(S.s03, s03), [S.s04]: shotOnFail(S.s04, s04), [S.s05]: shotOnFail(S.s05, s05) },
	windows: ["student", "instructor"],
	background: [
		{ name: "aina", practice: "Containers", userAgent: UA.mac },
		{ name: "marc", practice: "Networking", userAgent: UA.win },
		{ name: "yuki", practice: "Networking", userAgent: UA.mac },
		{ name: "omar", practice: "Linux shell", userAgent: UA.win },
	],
	studentUrl: "about:blank",
	startInstructor,
	startStudent,
});
