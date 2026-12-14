// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// The take of "Linux Lab: Run the service" (script.json here): scenes s00 to s05 (O1 to O6)
// in one continuous take of three real browser windows: Lena's (the student), Daniel's (the
// instructor) and Aina's (a second student, her own display). Omar and Marc are online in
// the background. Omar's background window keeps his assistant: his older key fails, Daniel
// revokes it, Omar boots again and gets a new one (O2). The core (clock, marks, voice lines,
// setup, capture, sync proof) is ../../record/director.mjs (../../record/README.md).
//
// The class needs two UTC days of real assistant use: day 1 is prepare-day1.mjs, saved with
// snapshot.sh. On day 2 (after 00:00 UTC), before each take:
//   videos/backoffice-tour-2/snapshot.sh restore
//   node videos/backoffice-tour-2/prepare-day2.mjs       (Lena's use of day 2)
//   stack/aws/step.sh reset backoffice && stack/aws/step.sh prepare && stack/aws/step.sh blocked
// and always --no-reset here (the director's reset would delete that data):
//   cd docs/.docs/demo/record && node take.mjs --video backoffice-tour-2 --no-reset [--rehearse ...]
//
// Before the capture, out of view: Omar's codewhale tab (a fresh profile installs Node.js
// first: minutes), his failed requests with the older key (a model outside his list), Lena's
// course site on port 8080, Aina's terminal and her field guide. Never press "Credentials"
// or "Open console" (stack/aws/README.md).
import { join } from "node:path";
import * as L from "../../record/lib.mjs";
import * as R from "../../record/rig.mjs";
import {
	BO, D, FAST, OUT, LAB, LENA, SCENE_IDS, UA, aina, ap, backgroundStudent, dan, dp, full, lena, lineId, lp,
	SLIDES, mark, now, pause, promptAfter, rel, run, say, sayThen, scene, secs, setView, sleep, step,
	take, termText, typeText, until, voiceFree,
} from "../../record/director.mjs";

const S = Object.fromEntries(SCENE_IDS.map((id) => [id.slice(0, 3), id]));
const AINA = L.persona("aina");
const OMAR = L.persona("omar");
const MARC = L.persona("marc");
const PLAYER = "dialog.terminal-dialog[open]";
const DESK = "dialog.desktop-dialog[open]";
const HEADING = { lena: "Lena’s field guide", aina: "Aina’s field guide" };
const GUIDE = 'docker run -d --name guide -p 8080:80 -v "$HOME/field-guide:/usr/share/nginx/html:ro" nginx:alpine';
/** Omar's question to his assistant (O2.4 and O2.5). */
const PWD_Q = "What does pwd show?";
/** A model that is not in the keys' list (LITELLM_MODELS): LiteLLM refuses it. */
const OFF_LIST = "off-list-model";
const enc = encodeURIComponent;
const warn = (w) => { take.warnings = [...(take.warnings ?? []), w]; console.warn("WARN", w); };
/** Terminal tabs: Aina's shell, Omar's codewhale tab. */
const T = { aina: null, omarCw: null, omarLab: null };
/** Values read in the take: Lena's machine, Omar's baseline, the simulation label's span. */
const K = { node: null, ip: null, omar0: null, simFrom: null };

// ---------------------------------------------------------------- helpers

async function quiet(page, n, cmd, timeout = 600_000) {
	await page.evaluate((n) => window.KW.windows.select(n), n);
	const r = await L.run(page, cmd, { n, cps: 60, timeout });
	return r.output;
}

/** Daniel's page scrolled with the mouse wheel (real button events) until `top()` (CSS px) is at most `to` (or at least, `up`). */
async function wheelUntil(top, to, { max = 30, x = 900, y = 380, up = false, display = D.instructor, ptr = dp } = {}) {
	await ptr.move(x, y, FAST ? 0.1 : 0.5);
	for (let i = 0; i < max; i++) {
		const t = await top();
		if (up ? t >= to : t <= to) break;
		R.xdo(display, ["click", up ? "4" : "5"]);
		await pause(90);
	}
	await pause(350);
}
const topOf = (loc) => async () => (await loc.boundingBox())?.y ?? 0;
const toTop = (page) => wheelUntil(async () => -(await page.evaluate(() => scrollY)), 0, { up: true, max: 40 });

/** Waits until the open player shows text matching `re` (after `skip` chars of its text). */
async function playerShows(page, re, timeout = 30_000) {
	await page.locator(`${PLAYER} .ap-term`).first().waitFor({ timeout });
	await page.waitForFunction(([sel, src, fl]) => new RegExp(src, fl).test(document.querySelector(sel)?.innerText ?? ""),
		[`${PLAYER} .screen`, re.source, re.flags], { timeout });
}
const playerText = (page) => page.locator(`${PLAYER} .screen`).innerText().catch(() => "");

async function closePlayer(page = dan.page, sel = PLAYER) {
	await dp.clickOn(page.locator(sel).getByRole("button", { name: "Close", exact: true }), { dur: 0.6 });
	await page.locator(sel).waitFor({ state: "detached", timeout: 10_000 }).catch(() => {});
}

/** The student's data from the backoffice API (Daniel's port). */
const api = async (path) => (await fetch(`${L.persona("daniel").url}api/${path}`)).json();
const llmRow = async (email) => (await api("llm?days=7")).students?.find((s) => s.email === email) ?? null;

/** A time-lapse mark for a wait that the video shortens: the label shows the real time removed. */
function lapse(t0, t1, label, { dur = 2.6, lines = [] } = {}) {
	if (FAST) return;
	const real = (t1 - t0) / 1000;
	if (real < dur + 1) return;
	const removed = Math.round(real - dur);
	const txt = `${label} · ${removed >= 60 ? `${Math.floor(removed / 60)} min ${removed % 60} s` : `${removed} s`}`;
	mark({ type: "timelapse", to: rel(t1), dur, label: txt, lines }, t0);
	step("time-lapse", { label: txt, real });
}

/** The simulation label (overlay "sim") from now until simOff(). */
function simOn() { if (K.simFrom == null) { K.simFrom = now(); step("sim label on"); } }
function simOff() {
	if (K.simFrom == null) return;
	if (!FAST && now() - K.simFrom > 300) mark({ type: "overlay", overlay: "sim", to: rel(now()) }, K.simFrom);
	K.simFrom = null;
	step("sim label off");
}

/** Types into the focused X window (Chrome's address bar) with xdotool. */
const typeXdo = (text) => R.xdo(D.instructor, ["type", "--delay", FAST ? "10" : "70", text]);
const key = (k, display = D.instructor) => R.xdo(display, ["key", k]);

/** The newest page of Daniel's context that is not one of `old`. */
async function newPage(old, timeout = 10_000) {
	const t0 = now();
	while (now() - t0 < timeout) {
		const p = dan.context.pages().find((x) => !old.includes(x));
		if (p) return p;
		await sleep(100);
	}
	throw new Error("no new tab");
}

/** Device px of a CSS box of a recorded window (pointer `p` holds its origin). */
const devBox = (p, b) => ({ x: p.ox + b.x * R.SCALE, y: p.oy + b.y * R.SCALE, w: b.width * R.SCALE, h: b.height * R.SCALE });

/**
 * A crop of the hole's aspect around a box (device px): as close as `pad` allows, never
 * past the display; the box's left edge at `left` px from the crop's left.
 */
function cropAround(box, hole, { pad = 18, left = 40, minW = 0 } = {}) {
	const k = hole.w / hole.h;
	let h = box.h + 2 * pad, w = Math.max(minW, box.w + left + pad, h * k);
	h = w / k;
	if (w > R.W) { w = R.W; h = w / k; }
	if (h > R.H) { h = R.H; w = h * k; }
	let x = box.x - left, y = box.y - pad;
	x = Math.max(0, Math.min(R.W - w, x));
	y = Math.max(0, Math.min(R.H - h, y));
	return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}
const holes = () => SLIDES.recorded.split.holes;

/** Union of CSS boxes. */
function union(...bs) {
	bs = bs.filter(Boolean);
	const x = Math.min(...bs.map((b) => b.x)), y = Math.min(...bs.map((b) => b.y));
	return { x, y, width: Math.max(...bs.map((b) => b.x + b.width)) - x, height: Math.max(...bs.map((b) => b.y + b.height)) - y };
}

/** A real choice in a native <select>: click it, arrow keys, Enter. */
async function chooseOption(page, sel, label) {
	const s = page.locator(sel);
	const opts = await s.evaluate((e) => [...e.options].map((o) => o.textContent.trim()));
	const cur = await s.evaluate((e) => e.selectedIndex);
	const want = opts.indexOf(label);
	if (want < 0) throw new Error(`no option ${label}`);
	await dp.clickOn(s, { dur: 0.6 });
	await pause(700);
	for (let i = 0; i < Math.abs(want - cur); i++) { key(want > cur ? "Down" : "Up"); await pause(260); }
	await pause(400);
	key("Return");
	await page.waitForFunction(([sel, i]) => document.querySelector(sel)?.selectedIndex === i, [sel, want], { timeout: 5000 });
}

/** The Codewhale tab of a lab page (its number), within `timeout`. */
async function codewhaleTab(page, timeout) {
	const t0 = now();
	for (;;) {
		const cw = (await page.evaluate(() => window.KW.windows.list())).find((t) => t.name === "codewhale");
		if (cw) return cw.n;
		if (now() - t0 > timeout) return null;
		await sleep(1000);
	}
}

/** A question typed into Omar's codewhale tab (his background window). */
async function omarAsks(text) {
	const page = backgroundStudent("omar").page;
	await page.evaluate((n) => window.KW.windows.select(n), T.omarCw);
	await sleep(300);
	await page.keyboard.type(text, { delay: 55 });
	await sleep(350);
	await page.keyboard.press("Enter");
	step("omar asks", { text });
}

/** Waits until a text getter is stable for `ms` (or `max` passes). */
async function stable(get, { ms = 4000, max = 180_000, every = 500 } = {}) {
	const t0 = now();
	let last = await get(), since = now();
	while (now() - t0 < max) {
		await sleep(every);
		const t = await get();
		if (t !== last) { last = t; since = now(); }
		else if (now() - since >= ms) break;
	}
	return last;
}

/** The Coding agent facts of the open student page. */
const agentFacts = (page) => page.locator("section[aria-label='Coding agent'] .profile-facts");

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
/** Waits until a locator stops moving (a page that loads in parts pushes it down). */
async function stableBox(loc, ms = 400, max = 10_000) {
	const t0 = now();
	let last = null;
	while (now() - t0 < max) {
		const b = await loc.boundingBox().catch(() => null);
		if (b && last && Math.abs(b.y - last.y) < 1 && Math.abs(b.x - last.x) < 1) return b;
		last = b;
		await sleep(ms);
	}
	warn("stableBox: still moving");
	return last;
}

function wheelIntoView(p) {
	const moveTo = p.moveTo.bind(p);
	p.moveTo = async (loc, opts) => {
		await loc.waitFor({ state: "visible", timeout: 60_000 });
		const b = await stableBox(loc, 120, 3000);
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
	// Omar (background): his codewhale tab, then his failed requests with the older key.
	const omar = backgroundStudent("omar");
	T.omarCw = await codewhaleTab(omar.page, 900_000);
	if (T.omarCw == null) throw new Error("Omar: no codewhale tab after 15 min");
	step("omar codewhale tab", { n: T.omarCw });
	await sleep(3000);
	T.omarLab = await L.openLabTerminal(omar.page, { name: "lab" });
	const off = `K=$(grep -o 'sk-[A-Za-z0-9_-]*' ~/.codewhale/config.toml | head -1); for i in 1 2 3 4; do curl -s -o /dev/null -w '%{http_code} ' http://llm.campus.example:4000/v1/chat/completions -H "Authorization: Bearer $K" -H 'Content-Type: application/json' -d '{"model":"${OFF_LIST}","messages":[{"role":"user","content":"pwd?"}]}'; sleep 2; done; echo; clear`;
	const out = await quiet(omar.page, T.omarLab, off, 120_000);
	step("omar off-list requests", { out: out.slice(-60) });
	await omar.page.evaluate((n) => window.KW.windows.select(n), T.omarCw);
	// His failures in the period (LiteLLM's daily activity, the backoffice's 1-min cache).
	const t0 = now();
	let row = null;
	while (now() - t0 < 420_000) {
		row = await llmRow(OMAR.email).catch(() => null);
		if (row?.usage?.failed > 0) break;
		await sleep(10_000);
	}
	take.measured.omarBefore = row && { requests: row.usage.requests, failed: row.usage.failed, tokens: row.usage.tokens, created: row.created, active: row.active };
	step("omar baseline", take.measured.omarBefore ?? {});
	if (!(row?.usage?.failed > 0)) warn("Omar's failed requests do not show in the period");
	// Daniel: the Live overview at its top.
	await d.page.goto(`${BO}#/`, { waitUntil: "domcontentloaded" });
	await L.openOverview(d.page, BO, { online: 2 });
	await d.page.bringToFront();
	await p.calibrate();
	wheelIntoView(p);
	await d.page.evaluate(() => scrollTo(0, 0));
	await p.park(R.W - 40, 760, 0.3);
}

async function startStudent(l, p) {
	// Lena: her card folded until O5; her course site on port 8080.
	await l.context.addInitScript({ content: `try { localStorage.setItem("kw.campus-aws-folded", "1"); } catch {}` });
	await L.openLab(l.page, LAB, { practice: "Containers" });
	await L.waitForLab(l.page);
	await L.placeTerminal(l.page);
	await sleep(3000);
	const n = await L.openLabTerminal(l.page, { name: "site" });
	await quiet(l.page, n, `mkdir -p ~/field-guide && printf '<meta charset="utf-8">\\n<h1>${HEADING.lena}</h1>\\n' > ~/field-guide/index.html && cd ~`);
	const out = await quiet(l.page, n, `${GUIDE} && clear`);
	step("lena site", { tail: out.slice(-80) });
	await L.placeTerminal(l.page);
	await l.page.bringToFront();
	take.pointerOriginLab = await p.calibrate();
	await p.park(R.W - 90, R.H - 120, 0.3);
}

async function startAina(a, p) {
	await a.context.addInitScript({ content: `try { localStorage.setItem("kw.campus-aws-folded", "1"); } catch {}` });
	await L.openLab(a.page, LAB, { practice: "Containers" });
	await L.waitForLab(a.page);
	await sleep(3000);
	T.aina = await L.openLabTerminal(a.page, { name: "lab" });
	await quiet(a.page, T.aina, `mkdir -p ~/field-guide && printf '<h1>${HEADING.aina}</h1>\\n' > ~/field-guide/index.html && cd ~ && clear`);
	// Her terminal right of her cloud card (16..316 px) and left of the Network panel (380 px wide).
	const ws = await a.page.evaluate(() => { const r = document.querySelector("#workspace").getBoundingClientRect(); return { w: r.width, h: r.height }; });
	await L.placeTerminal(a.page, { x: 332, y: 6, w: Math.round(ws.w - 332 - 380 - 18), h: Math.round(Math.min(ws.h - 12, 440)) });
	await topBarWorkshop(lena.page, "Containers"); // Lena's page loaded first
	await topBarWorkshop(a.page, "Containers");
	await a.page.bringToFront();
	await p.calibrate();
	await p.park(R.W - 90, R.H - 120, 0.3);
}

// ---------------------------------------------------------------- O1: who gets in

async function s00() {
	const id = S.s00;
	await until(voiceFree + 200);
	const t0 = scene(id);
	full("instructor");
	if (t0 != null) mark({ type: "plate", plate: "demo", dur: 3.4 });
	const page = dan.page;
	// Line 0 on the plate, then the six links.
	await pause(150);
	const l0 = await say(lineId(id, 0));
	await until(l0.end - 300);
	const links = page.locator(".primary-nav a");
	const l1 = await sayThen(lineId(id, 1), { lead: 300 });
	for (const i of [2, 3, 4, 5]) { await dp.moveTo(links.nth(i), { fx: 0.5, fy: 1, dy: 8, dur: 0.5 }); await pause(650); }
	await until(l1.end + 100);
	const l2 = await sayThen(lineId(id, 2), { lead: 300 });
	await dp.moveTo(page.locator(".brand"), { fx: 0.8, fy: 0.6, dur: 0.6 });
	await until(l2.end + 150);
	// O1.2: Account activity, the folded Keycloak sessions.
	const kc = page.locator("details.disclosure", { hasText: "Keycloak sessions" });
	await wheelUntil(topOf(page.locator("h2", { hasText: "Account activity" })), 100);
	await dp.clickOn(kc.locator("summary"), { fx: 0.15, fy: 0.5, dur: 0.6 });
	const lenaKc = kc.locator("tbody tr", { hasText: LENA.email }).first();
	await lenaKc.waitFor({ timeout: 5000 }).catch(() => warn("no Keycloak session row of Lena"));
	const l3 = await sayThen(lineId(id, 3), { lead: 400 });
	await dp.moveTo(lenaKc.locator("td").nth(0), { fx: 0.7, fy: 0.6, dur: 0.5 });
	await until(l3.start + 0.45 * secs(lineId(id, 3)) * 1000);
	await dp.moveTo(lenaKc.locator("td").nth(2), { fx: 0.6, fy: 0.6, dur: 0.5 });
	await pause(500);
	await dp.moveTo(lenaKc.locator("td").nth(3), { fx: 0.9, fy: 0.6, dur: 0.5 });
	await until(l3.end + 100);
	const l4 = await say(lineId(id, 4));
	await until(l4.end + 150);
	// O1.3: Registered accounts, Omar by his surname.
	const ra = page.locator("details.disclosure", { hasText: "Registered accounts" });
	await dp.clickOn(kc.locator("summary"), { fx: 0.15, fy: 0.5, dur: 0.5 }); // fold the sessions again
	await pause(300);
	await dp.clickOn(ra.locator("summary"), { fx: 0.15, fy: 0.5, dur: 0.6 });
	await wheelUntil(topOf(ra), 120);
	await dp.clickOn(ra.locator("input[type=search]"), { fx: 0.3, dur: 0.5 });
	await typeText(page, "Haddad");
	const omarRow = ra.locator("tbody tr", { hasText: OMAR.email });
	await omarRow.waitFor({ timeout: 5000 });
	take.measured.omarAccount = await omarRow.innerText();
	const l5 = await sayThen(lineId(id, 5), { lead: 400 });
	await dp.moveTo(omarRow.locator("td").nth(1), { fx: 0.5, fy: 0.6, dur: 0.6 });
	await until(l5.start + 0.6 * secs(lineId(id, 5)) * 1000);
	await dp.moveTo(omarRow.locator("td").nth(3), { fx: 0.5, fy: 0.6, dur: 0.5 });
	await until(l5.end + 300);
}

// ---------------------------------------------------------------- O2: the assistant

async function s01() {
	const id = S.s01;
	await until(voiceFree + 200);
	scene(id);
	full("instructor");
	const page = dan.page;
	// O2.1: LLM, Last 7 days.
	await toTop(page);
	await dp.clickOn(page.locator(".primary-nav a", { hasText: "LLM" }), { dur: 0.6 });
	await page.locator("label.range select").waitFor({ timeout: 15_000 });
	await chooseOption(page, "label.range select", "Last 7 days");
	const cards = page.locator(".cards[aria-label='Totals of all students'] .card");
	await page.waitForFunction(() => /–/.test(document.querySelector("label.range .muted")?.textContent ?? ""), null, { timeout: 15_000 });
	await pause(600);
	take.measured.llmCards = await page.locator(".cards[aria-label='Totals of all students']").innerText();
	step("llm cards", { text: take.measured.llmCards.replace(/\s+/g, " ") });
	const l0 = await sayThen(lineId(id, 0), { lead: 300 });
	await dp.moveTo(page.locator("label.range .muted"), { fx: 0.9, fy: 1, dy: 6, dur: 0.6 });
	await until(l0.end + 100);
	const l1 = await sayThen(lineId(id, 1), { lead: 300 });
	await dp.moveTo(cards.nth(0), { fx: 0.8, fy: 0.4, dur: 0.5 });
	await pause(700);
	await dp.moveTo(cards.nth(1), { fx: 0.8, fy: 0.4, dur: 0.5 });
	await until(l1.start + 0.5 * secs(lineId(id, 1)) * 1000);
	await dp.moveTo(cards.nth(2).locator(".num"), { fx: 0.5, fy: 1, dy: 6, dur: 0.5 });
	await until(l1.end + 100);
	// O2.2: By day (two days), By student: Lena and Omar.
	const days = page.locator("section[aria-label='Usage by day'] tbody tr");
	take.measured.days = await days.allInnerTexts();
	if ((await days.count()) < 2) warn(`By day has ${await days.count()} rows`);
	const l2 = await sayThen(lineId(id, 2), { lead: 300 });
	await wheelUntil(topOf(page.locator("h2", { hasText: "By day" })), 90);
	await dp.moveTo(days.nth(0).locator("td").nth(3), { fx: 0.2, fy: 0.6, dur: 0.5 });
	await pause(500);
	if ((await days.count()) > 1) await dp.moveTo(days.nth(1).locator("td").nth(3), { fx: 0.2, fy: 0.6, dur: 0.5 });
	await until(l2.start + 0.45 * secs(lineId(id, 2)) * 1000);
	const byStudent = page.locator("section[aria-label='Usage by student']");
	await wheelUntil(topOf(page.locator("h2", { hasText: "By student" })), 90);
	const lenaRow = byStudent.locator("tbody tr", { hasText: LENA.email });
	const omarRow = byStudent.locator("tbody tr", { hasText: OMAR.email });
	await dp.moveTo(lenaRow.locator("td").nth(1), { fx: 0.5, fy: 0.6, dur: 0.5 });
	await until(l2.end - 400);
	await dp.moveTo(omarRow.locator("td").nth(1), { fx: 0.9, fy: 0.6, dur: 0.5 });
	K.omar0 = await omarRow.innerText();
	take.measured.omarRow0 = K.omar0;
	step("omar row", { text: K.omar0.replace(/\s+/g, " ") });
	await until(l2.end + 100);
	const l3 = await sayThen(lineId(id, 3), { lead: 300 });
	await dp.moveTo(omarRow.locator("td").nth(2), { fx: 0.5, fy: 0.6, dur: 0.5 });
	await pause(600);
	await dp.moveTo(omarRow.locator("td").nth(6), { fx: 0.5, fy: 0.6, dur: 0.5 });
	await until(l3.start + 0.6 * secs(lineId(id, 3)) * 1000);
	await dp.clickOn(omarRow.locator("td a"), { fx: 0.4, dur: 0.5 });

	// O2.3: Omar's Coding agent: alias, Made, Revoke key.
	await page.locator(".tabs").waitFor({ timeout: 15_000 });
	await stableBox(page.locator(".tabs"));
	await dp.clickOn(page.locator(".tabs button", { hasText: "Coding agent" }), { dur: 0.6 });
	const facts = agentFacts(page);
	await facts.waitFor({ timeout: 15_000 });
	await wheelUntil(topOf(page.locator("h2", { hasText: "Coding agent" })), 90);
	take.measured.omarKey0 = await facts.innerText();
	await until(l3.end + 100);
	const l4 = await sayThen(lineId(id, 4), { lead: 300 });
	await dp.moveTo(facts.locator("> div").nth(0).locator("dd"), { fx: 0.6, fy: 0.3, dur: 0.6 });
	await until(l4.start + 0.4 * secs(lineId(id, 4)) * 1000);
	await dp.moveTo(facts.locator("> div").nth(0).locator("small"), { fx: 0.7, fy: 0.6, dur: 0.5 });
	await until(l4.end + 100);
	const l5 = await sayThen(lineId(id, 5), { lead: 300 });
	const revoke = page.getByRole("button", { name: "Revoke key" });
	await dp.moveTo(revoke, { dur: 0.6 });
	await until(l5.start + 0.5 * secs(lineId(id, 5)) * 1000);
	page.once("dialog", async (d) => { take.measured.revokeDialog = d.message(); await sleep(FAST ? 100 : 2300); await d.accept(); });
	await dp.click(60);
	await facts.locator("dd", { hasText: "Revoked" }).first().waitFor({ timeout: 20_000 });
	const tRevoked = now();
	step("revoked", { dialog: take.measured.revokeDialog });
	await dp.park(R.W - 30, 700, 0.4);
	await until(Math.max(l5.end + 200, tRevoked + 1800));

	// O2.4: Talk to Codewhale: his next request is refused.
	await toTop(page);
	const talk = page.getByRole("button", { name: "Talk to Codewhale" });
	await talk.waitFor({ timeout: 20_000 });
	await dp.clickOn(talk, { dur: 0.6 });
	await page.locator(`${PLAYER} .ap-term`).first().waitFor({ timeout: 20_000 });
	await pause(700);
	const before = await playerText(page);
	await omarAsks(PWD_Q);
	const l6 = await sayThen(lineId(id, 6), { lead: 300, notBefore: now() + 600 });
	const tAsk = now();
	await playerShows(page, /401|unauthori[sz]ed|invalid|authentication|forbidden|denied|error/i, 90_000).catch(() => warn("no refusal in the player"));
	take.measured.refusalMs = Math.round(now() - tAsk);
	take.measured.refusal = (await playerText(page)).slice(-500);
	step("refusal", { ms: take.measured.refusalMs });
	if (take.measured.refusalMs > 6000) lapse(tAsk + 1500, now() - 1500, "Assistant request");
	await until(Math.max(l6.end + 200, now() + 1500));
	const l7 = await say(lineId(id, 7));
	await until(l7.end + 150);
	void before;

	// O2.5: Omar boots again: a new key; the same question gets an answer.
	const omar = backgroundStudent("omar");
	const tBoot = now();
	await omar.page.goto("about:blank");
	await L.openLab(omar.page, OMAR.url, { practice: "Linux shell" });
	await L.waitForLab(omar.page);
	T.omarCw = await codewhaleTab(omar.page, 300_000);
	if (T.omarCw == null) throw new Error("Omar: no codewhale tab after the new boot");
	await sleep(2500);
	take.measured.omarBootMs = Math.round(now() - tBoot);
	step("omar booted again", { ms: take.measured.omarBootMs });
	if (await page.locator(PLAYER).count()) await closePlayer(page);
	lapse(tBoot + 800, now() - 1200, "New boot");
	const l8 = await sayThen(lineId(id, 8), { lead: 300, notBefore: now() });
	await talk.waitFor({ timeout: 30_000 });
	await dp.clickOn(talk, { dur: 0.6 });
	await page.locator(`${PLAYER} .ap-term`).first().waitFor({ timeout: 20_000 });
	await pause(600);
	await omarAsks(PWD_Q);
	const tAsk2 = now();
	await until(l8.end + 100);
	// The real reply: wait until the player's text is stable after a change.
	const t1 = await playerText(page);
	const tW = now();
	while (now() - tAsk2 < 180_000 && (await playerText(page)) === t1) await sleep(300);
	const reply = await stable(() => playerText(page), { ms: 5000, max: 200_000 });
	take.measured.reply = reply.slice(-600);
	take.measured.replyMs = Math.round(now() - tAsk2);
	step("omar reply", { ms: take.measured.replyMs });
	lapse(tW + 1500, now() - 5000, "Assistant response");
	const l9 = await say(lineId(id, 9), { atLeast: now() - 4000 });
	await until(l9.start + 0.35 * secs(lineId(id, 9)) * 1000);
	await closePlayer(page);
	await dp.clickOn(page.locator(".tabs button", { hasText: "Coding agent" }), { dur: 0.5 });
	await facts.waitFor({ timeout: 15_000 });
	await facts.locator("small", { hasText: "Made" }).first().waitFor({ timeout: 20_000 }).catch(() => warn("no new Made time"));
	await wheelUntil(topOf(page.locator("h2", { hasText: "Coding agent" })), 90);
	take.measured.omarKey1 = await facts.innerText();
	await dp.moveTo(facts.locator("> div").nth(0).locator("small"), { fx: 0.7, fy: 0.6, dur: 0.5 });
	await until(l9.end + 900);

	// O2.6: the LLM page again, the same period: Omar's row above his baseline.
	await toTop(page);
	await dp.clickOn(page.locator(".primary-nav a", { hasText: "LLM" }), { dur: 0.6 });
	await page.locator("label.range select").waitFor({ timeout: 15_000 });
	await chooseOption(page, "label.range select", "Last 7 days");
	await wheelUntil(topOf(page.locator("h2", { hasText: "By student" })), 90);
	const req0 = Number((K.omar0 ?? "").split("\t")[1]?.replace(/[^\d].*$/s, "").replace(/,/g, "") || take.measured.omarBefore?.requests || 0);
	const reqNow = async () => Number(((await omarRow.locator("td").nth(1).innerText().catch(() => "0")) || "0").replace(/[^\d,].*$/s, "").replace(/,/g, ""));
	const tRef = now();
	while (now() - tRef < 420_000) {
		const active = /Active/.test(await omarRow.locator("td").nth(6).innerText().catch(() => ""));
		if (active && (await reqNow()) > req0) break;
		await sleep(2000);
	}
	take.measured.omarRow1 = await omarRow.innerText();
	step("omar row after", { text: take.measured.omarRow1.replace(/\s+/g, " "), ms: Math.round(now() - tRef) });
	lapse(tRef, now() - 800, "Usage refresh");
	const l10 = await sayThen(lineId(id, 10), { lead: 300, notBefore: now() });
	await dp.moveTo(omarRow.locator("td").nth(6), { fx: 0.5, fy: 0.6, dur: 0.6 });
	await until(l10.end + 100);
	const l11 = await sayThen(lineId(id, 11), { lead: 300 });
	await dp.moveTo(omarRow.locator("td").nth(1), { fx: 0.6, fy: 0.6, dur: 0.5 });
	await until(l11.start + 0.5 * secs(lineId(id, 11)) * 1000);
	await dp.moveTo(omarRow.locator("td").nth(2), { fx: 0.6, fy: 0.6, dur: 0.5 });
	await until(l11.end + 300);
}

// ---------------------------------------------------------------- O3: the private network

async function s02() {
	const id = S.s02;
	await until(voiceFree + 200);
	scene(id);
	full("instructor");
	const page = dan.page;
	await toTop(page);
	await dp.clickOn(page.locator(".primary-nav a", { hasText: "Tailnet" }), { dur: 0.6 });
	const cards = page.locator(".cards[aria-label='Tailnet totals'] .card");
	await cards.first().waitFor({ timeout: 20_000 });
	take.measured.tailnetCards = await page.locator(".cards[aria-label='Tailnet totals']").innerText();
	const l0 = await sayThen(lineId(id, 0), { lead: 300 });
	await dp.moveTo(cards.nth(0).locator(".num"), { fx: 0.5, fy: 1, dy: 6, dur: 0.6 });
	await until(l0.start + 0.6 * secs(lineId(id, 0)) * 1000);
	await dp.moveTo(cards.nth(1).locator(".num"), { fx: 0.5, fy: 1, dy: 6, dur: 0.5 });
	await until(l0.end + 100);
	const l1 = await sayThen(lineId(id, 1), { lead: 300 });
	await dp.moveTo(cards.nth(2).locator(".num"), { fx: 0.5, fy: 1, dy: 6, dur: 0.5 });
	await pause(900);
	await dp.moveTo(cards.nth(3).locator(".num"), { fx: 0.5, fy: 1, dy: 6, dur: 0.5 });
	await pause(700);
	await dp.moveTo(cards.nth(4).locator(".num"), { fx: 0.5, fy: 1, dy: 6, dur: 0.5 });
	await until(l1.end + 100);
	// O3.2: Network.
	const net = page.locator("section[aria-label='Network settings'] dl > div");
	const l2 = await sayThen(lineId(id, 2), { lead: 300 });
	await wheelUntil(topOf(page.locator("h2", { hasText: "Network" }).first()), 90);
	await dp.moveTo(net.nth(3).locator("dd"), { fx: 0.6, fy: 0.6, dur: 0.6 });
	await until(l2.start + 0.5 * secs(lineId(id, 2)) * 1000);
	await dp.moveTo(net.nth(5).locator("dd"), { fx: 0.3, fy: 0.6, dur: 0.6 });
	await until(l2.end + 100);
	const l3 = await sayThen(lineId(id, 3), { lead: 300 });
	await dp.moveTo(net.nth(5).locator("dd"), { fx: 0.85, fy: 0.6, dur: 0.8 });
	await until(l3.end + 100);
	// O3.3: Lena's machine: search, Online only, details.
	const sm = page.locator("section[aria-label='Student machines']");
	const l4 = await sayThen(lineId(id, 4), { lead: 300 });
	await wheelUntil(topOf(page.locator("h2", { hasText: "Student machines" })), 90);
	await dp.clickOn(sm.locator("input[type=search]"), { fx: 0.3, dur: 0.5 });
	await typeText(page, "Lena");
	await dp.clickOn(sm.locator("label", { hasText: "Online only" }).locator("input"), { dur: 0.5 });
	const row = sm.locator("tbody tr", { hasText: LENA.email }).first();
	await row.waitFor({ timeout: 5000 });
	await dp.clickOn(row.locator("button.more"), { dur: 0.5 });
	const detail = sm.locator("tr.detail").first();
	await detail.waitFor({ timeout: 5000 });
	const dd = (label) => detail.locator("dl > div", { has: page.locator(`dt:text-is("${label}")`) }).locator("dd");
	K.node = (await dd("MagicDNS name").innerText()).trim();
	K.ip = (await dd("IPv4").innerText()).trim();
	take.measured.lenaNode = { node: K.node, ip: K.ip, detail: await detail.innerText() };
	step("lena node", { node: K.node, ip: K.ip });
	await wheelUntil(topOf(row), 120);
	await dp.moveTo(row.locator("td").nth(1), { fx: 0.7, fy: 0.6, dur: 0.5 });
	await until(l4.end + 100);
	const l5 = await sayThen(lineId(id, 5), { lead: 300 });
	await dp.moveTo(dd("MagicDNS name"), { fx: 0.8, fy: 0.6, dur: 0.6 });
	await until(l5.start + 0.5 * secs(lineId(id, 5)) * 1000);
	await dp.moveTo(dd("IPv4"), { fx: 0.8, fy: 0.6, dur: 0.5 });
	await until(l5.end + 300);
	// O3.4: Other machines.
	const om = page.locator("section[aria-label='Other machines']");
	const l6 = await sayThen(lineId(id, 6), { lead: 300 });
	await wheelUntil(topOf(page.locator("h2", { hasText: "Other machines" })), 90);
	const dRow = om.locator("tbody tr", { hasText: "daniel" }).first();
	const xRow = om.locator("tbody tr", { hasText: "Exit node" }).first();
	await dp.moveTo(dRow.locator("td").nth(0), { fx: 0.8, fy: 0.6, dur: 0.5 }).catch(() => warn("no Daniel row"));
	await until(l6.start + 0.6 * secs(lineId(id, 6)) * 1000);
	await dp.moveTo(xRow.locator("td").nth(3), { fx: 0.5, fy: 0.6, dur: 0.5 }).catch(() => warn("no exit row"));
	take.measured.others = await om.innerText().catch(() => "");
	await until(l6.end + 100);
	const l7 = await say(lineId(id, 7));
	await until(l7.end + 150);
	// O3.5: Daniel opens Lena's site by its name.
	const old = dan.context.pages();
	const l8 = await sayThen(lineId(id, 8), { lead: 300 });
	// The address bar and Alt+Enter: a new tab without Chrome’s new-tab page (its logo).
	key("ctrl+l");
	await pause(500);
	typeXdo(`http://${K.node}:8080/`);
	await pause(300);
	key("alt+Return");
	const site = await newPage(old);
	await site.waitForFunction((h) => document.body?.innerText.includes(h), HEADING.lena, { timeout: 30_000 }).catch(() => warn("Lena's site did not open"));
	take.measured.siteUrl = site.url();
	step("lena site open", { url: site.url() });
	await dp.park(R.W - 60, 600, 0.5);
	await until(l8.end + 200);
	const l9 = await say(lineId(id, 9));
	await until(l9.end + 200);

	// O3.6: Aina's window: her devices, then the same service by its address.
	const panelOpen = async () => (await aina.page.locator("#tb-net-panel").count()) > 0;
	const tbNet = aina.page.locator("#tb-net");
	const crop = await ainaCrop();
	setView({ layout: "full", source: "aina", crop });
	await pause(500);
	await ap.clickOn(tbNet, { dur: 0.6 });
	await aina.page.locator("#tb-ts-devices").waitFor({ timeout: 10_000 }).catch(() => warn("no device list on Aina's panel"));
	take.measured.ainaDevices = await aina.page.locator("#tb-ts-devices").innerText().catch(() => "");
	step("aina devices", { text: take.measured.ainaDevices.replace(/\s+/g, " ") });
	if (/lena/i.test(take.measured.ainaDevices)) warn("Aina's device list shows Lena");
	const l10 = await sayThen(lineId(id, 10), { lead: 400 });
	await ap.moveTo(aina.page.locator("#tb-ts-devices li").first(), { fx: 0.3, fy: 0.5, dur: 0.6 }).catch(() => {});
	await pause(900);
	await ap.moveTo(aina.page.locator("#tb-ts-devices li").last(), { fx: 0.3, fy: 0.5, dur: 0.5 }).catch(() => {});
	await until(l10.end + 100);
	const l11 = await sayThen(lineId(id, 11), { lead: 300 });
	await ap.park(R.W - 30, R.H - 60, 0.4);
	await aina.page.evaluate((n) => window.KW.windows.select(n), T.aina);
	if (!(await panelOpen())) warn("Aina's panel closed when her terminal took the keyboard");
	const since = (await termText(aina.page, T.aina)).length;
	await typeText(aina.page, `curl --noproxy '*' --connect-timeout 3 http://${K.ip}:8080/`);
	await pause(300);
	await aina.page.keyboard.press("Enter");
	const tCurl = now();
	await until(l11.end + 100);
	const l12 = await say(lineId(id, 12));
	await promptAfter(aina.page, T.aina, since, 30_000).catch(() => {});
	take.measured.ainaCurl = { ms: Math.round(now() - tCurl), out: (await termText(aina.page, T.aina)).slice(since).slice(-200) };
	step("aina curl", take.measured.ainaCurl);
	if (!/timed out|28/.test(take.measured.ainaCurl.out)) warn("Aina's curl did not time out");
	await until(l12.end + 100);
	const l13 = await say(lineId(id, 13));
	await until(l13.end + 600);
	// Out of view: Aina's panel closes; Daniel's site tab closes.
	full("instructor");
	key("Escape", D.aina);
	if (await panelOpen()) await ap.clickOn(tbNet, { dur: 0.3 }).catch(() => {});
	await site.bringToFront();
	key("ctrl+w");
	await pause(500);
	await page.bringToFront();
}

/** Aina's crop: her terminal and the Network panel, right of her cloud card (it ends at 316 CSS px), the capture's aspect. */
async function ainaCrop() {
	const left = 324;
	const x = Math.round(ap.ox + left * R.SCALE);
	const w = R.W - x;
	const h = Math.min(Math.round(w * R.H / R.W), R.H - Math.round(ap.oy));
	return { x, y: Math.round(ap.oy), w, h };
}

// ---------------------------------------------------------------- O4: the recordings

async function s03() {
	const id = S.s03;
	await until(voiceFree + 200);
	scene(id);
	full("instructor");
	const page = dan.page;
	await toTop(page);
	await dp.clickOn(page.locator(".primary-nav a", { hasText: "Kurento" }), { dur: 0.6 });
	const cards = page.locator(".cards[aria-label='Media server totals'] .card");
	await cards.first().waitFor({ timeout: 20_000 });
	take.measured.kurentoCards = await page.locator(".cards[aria-label='Media server totals']").innerText();
	const l0 = await sayThen(lineId(id, 0), { lead: 300 });
	await dp.moveTo(cards.nth(0), { fx: 0.7, fy: 0.5, dur: 0.6 });
	await until(l0.start + 0.5 * secs(lineId(id, 0)) * 1000);
	await dp.moveTo(cards.nth(1), { fx: 0.7, fy: 0.5, dur: 0.5 });
	await pause(500);
	await dp.moveTo(cards.nth(2), { fx: 0.7, fy: 0.5, dur: 0.5 });
	await until(l0.end + 100);
	const l1 = await sayThen(lineId(id, 1), { lead: 300 });
	await dp.moveTo(cards.nth(3), { fx: 0.7, fy: 0.5, dur: 0.5 });
	await pause(600);
	await dp.moveTo(cards.nth(5).locator(".num"), { fx: 0.5, fy: 1, dy: 6, dur: 0.5 });
	await until(l1.start + 0.6 * secs(lineId(id, 1)) * 1000);
	await dp.moveTo(page.locator("p.muted.small", { hasText: "Sample of" }), { fx: 0.3, fy: 0.6, dur: 0.5 });
	await until(l1.end + 100);
	// O4.2: Aina's stream; she lists her folder; a second tab watches; the count goes to 1.
	const streams = page.locator("section[aria-label='Desktop streams']");
	const ainaRow = (p) => p.locator("section[aria-label='Desktop streams'] tbody tr", { hasText: AINA.email }).first();
	await wheelUntil(topOf(page.locator("h2", { hasText: "Desktop streams" })), 90);
	await ainaRow(page).waitFor({ timeout: 10_000 });
	take.measured.ainaStream0 = await ainaRow(page).innerText();
	const l2 = await sayThen(lineId(id, 2), { lead: 300 });
	await dp.moveTo(ainaRow(page).locator("td").nth(4), { fx: 0.5, fy: 0.6, dur: 0.6 });
	// Aina types in her own window (not on screen here: her picture shows in the player).
	await aina.page.evaluate((n) => window.KW.windows.select(n), T.aina);
	void (async () => { await typeText(aina.page, "clear"); await aina.page.keyboard.press("Enter"); await sleep(400); await typeText(aina.page, "ls ~/field-guide"); await aina.page.keyboard.press("Enter"); })();
	await pause(800);
	await dp.moveTo(ainaRow(page).locator("td").nth(7), { fx: 0.5, fy: 0.6, dur: 0.5 });
	await pause(500);
	await dp.moveTo(ainaRow(page).locator("td").nth(8), { fx: 0.4, fy: 0.6, dur: 0.5 });
	await until(l2.start + 0.55 * secs(lineId(id, 2)) * 1000);
	// Duplicate the tab: the address bar, Alt+Enter.
	const old = dan.context.pages();
	await dp.moveDev(700, 75, 0.5);
	await dp.click(60);
	await pause(300);
	key("alt+Return");
	const tab2 = await newPage(old);
	await ainaRow(tab2).waitFor({ timeout: 20_000 });
	await pause(500);
	simOn(); // her picture (folded card with an amount) is about to show
	await dp.clickOn(ainaRow(tab2).getByRole("button", { name: "Watch live" }), { dur: 0.5 });
	await tab2.locator(`${DESK} video`).waitFor({ timeout: 15_000 });
	await tab2.waitForFunction((s) => { const v = document.querySelector(s); return v && v.readyState >= 2 && v.videoWidth > 0; }, `${DESK} video`, { timeout: 20_000 }).catch(() => warn("Aina's video did not start"));
	await dp.park(R.W - 30, 760, 0.4);
	await until(l2.end + 1800);
	// Back to the first tab (Ctrl+1): the next sample counts one viewer.
	key("ctrl+1");
	await page.bringToFront();
	simOff();
	const tSw = now();
	const viewers = async () => Number((await ainaRow(page).locator("td").nth(8).innerText().catch(() => "0")).replace(/[^\d].*$/s, "") || 0);
	await dp.moveTo(ainaRow(page).locator("td").nth(8), { fx: 0.3, fy: 0.6, dur: 0.5 });
	while ((await viewers()) < 1 && now() - tSw < 60_000) await sleep(200);
	const tOne = now();
	take.measured.viewerMs = Math.round(tOne - tSw);
	take.measured.ainaStream1 = await ainaRow(page).innerText();
	step("aina viewers 1", { ms: take.measured.viewerMs });
	lapse(tSw + 1200, tOne - 1800, "Media server sample");
	const l3 = await sayThen(lineId(id, 3), { lead: 300, notBefore: now() - 1500 });
	await until(l3.end + 300);
	void streams;

	// O4.3: Recordings storage; Lena's profile in another tab.
	const st = page.locator("section[aria-label='Recordings storage by student']");
	const lenaSt = st.locator("tbody tr", { hasText: LENA.email }).first();
	const l4 = await sayThen(lineId(id, 4), { lead: 300 });
	await wheelUntil(topOf(page.locator("h2", { hasText: "Recordings storage" })), 90);
	take.measured.storage = await st.innerText();
	await dp.moveTo(st.locator(".totals > div").nth(0).locator("dd"), { fx: 0.6, fy: 0.6, dur: 0.5 });
	await pause(600);
	await dp.moveTo(lenaSt.locator("td").nth(5), { fx: 0.4, fy: 0.6, dur: 0.5 });
	await until(l4.start + 0.55 * secs(lineId(id, 4)) * 1000);
	await dp.moveTo(lenaSt.locator("td").nth(2), { fx: 0.5, fy: 0.6, dur: 0.5 });
	await pause(1500);
	await dp.moveTo(lenaSt.locator("td").nth(4), { fx: 0.5, fy: 0.6, dur: 0.5 });
	await until(Math.max(l4.end, now() + 1600));
	// Middle click on her name: a new tab; Ctrl+Tab to it.
	const old2 = dan.context.pages();
	await dp.moveTo(lenaSt.locator("td a"), { fx: 0.4, fy: 0.6, dur: 0.5 });
	await pause(200);
	R.xdo(D.instructor, ["click", "2"]);
	const prof = await newPage(old2);
	await pause(500);
	key("ctrl+Tab");
	await prof.bringToFront();
	const rec = prof.locator(".profile-facts > div", { has: prof.locator('dt:text-is("Desktop recordings")') }).locator("dd");
	await rec.waitFor({ timeout: 20_000 });
	take.measured.lenaRecFact = await rec.innerText();
	step("lena recordings fact", { text: take.measured.lenaRecFact.replace(/\s+/g, " ") });
	const l5 = await sayThen(lineId(id, 5), { lead: 300 });
	await dp.moveTo(rec, { fx: 0.3, fy: 0.4, dur: 0.6 });
	await pause(1500);
	await dp.moveTo(rec.locator("small"), { fx: 0.5, fy: 0.6, dur: 0.5 });
	await until(Math.max(l5.end, now() + 1600));
	// O4.4: back to storage: the bucket listing, the disk.
	key("ctrl+shift+Tab");
	await page.bringToFront();
	const bucket = st.locator(".totals > div", { hasText: "Bucket" });
	const l6 = await sayThen(lineId(id, 6), { lead: 300 });
	await dp.moveTo(bucket.locator("small"), { fx: 0.5, fy: 0.6, dur: 0.6 }).catch(() => warn("no bucket line"));
	take.measured.bucket = await bucket.innerText().catch(() => "");
	await until(l6.start + 0.4 * secs(lineId(id, 6)) * 1000);
	await dp.moveTo(lenaSt.locator("td").nth(7), { fx: 0.5, fy: 0.6, dur: 0.5 });
	await pause(900);
	const disk = page.locator("section[aria-label='Recordings disk']");
	await wheelUntil(topOf(page.locator("h2", { hasText: "Recordings disk" })), 300);
	take.measured.disk = await disk.innerText();
	await dp.moveTo(disk.locator("dl > div").nth(0).locator("dd"), { fx: 0.5, fy: 0.6, dur: 0.5 });
	await until(l6.end + 100);
	const l7 = await sayThen(lineId(id, 7), { lead: 300 });
	await dp.moveTo(disk.locator("dl > div").nth(1).locator("dd"), { fx: 0.5, fy: 0.6, dur: 0.5 });
	await until(l7.end + 150);
	// O4.5: the metrics listener in a new tab.
	const old3 = dan.context.pages();
	const l8 = await sayThen(lineId(id, 8), { lead: 300 });
	key("ctrl+l");
	await pause(450);
	typeXdo("localhost:4758/metrics");
	await pause(250);
	key("alt+Return");
	const met = await newPage(old3);
	await met.waitForFunction(() => /console_kurento_up/.test(document.body?.innerText ?? ""), null, { timeout: 15_000 });
	await met.evaluate(() => { const pre = document.querySelector("pre"); const i = (pre?.textContent ?? "").indexOf("# HELP console_kurento_up"); if (i < 0) return; });
	await pause(500);
	// Scroll (wheel) so that the desktop gauges are in view.
	await dp.move(900, 380, 0.4);
	for (let i = 0; i < 3; i++) { R.xdo(D.instructor, ["click", "5"]); await pause(120); }
	await until(l8.end + 100);
	const l9 = await say(lineId(id, 9));
	await until(l9.end + 300);
	take.measured.metricsTab = met.url();
	key("ctrl+w");
	await pause(500);
	await page.bringToFront();
}

// ---------------------------------------------------------------- O5: the cloud sandbox

/** The split of O5: Lena's card (top) over Daniel's lease requests (bottom). */
async function cardSplit(bottomLoc) {
	const h = holes();
	const card = await lena.page.locator("#campus-aws").boundingBox();
	const a = cropAround(devBox(lp, card), h.a, { pad: 14, left: 24 });
	const bb = await bottomLoc.boundingBox();
	const b = cropAround(devBox(dp, bb), h.b, { pad: 16, left: 24 });
	setView({ layout: "split", a: { source: "student", crop: a }, b: { source: "instructor", crop: b } });
	return { a, b };
}

async function s04() {
	const id = S.s04;
	await until(voiceFree + 200);
	scene(id);
	full("instructor");
	const page = dan.page;
	simOn();
	// O5.1: the label, AWS, the session, Read again now.
	const l0 = await say(lineId(id, 0));
	await toTop(page);
	await dp.clickOn(page.locator(".primary-nav a", { hasText: "AWS" }), { dur: 0.6 });
	const sess = page.locator("section.session");
	await sess.waitFor({ timeout: 20_000 });
	await dp.moveTo(sess.locator("strong"), { fx: 0.9, fy: 0.6, dur: 0.6 });
	await until(l0.end + 100);
	const l1 = await sayThen(lineId(id, 1), { lead: 300 });
	await dp.moveTo(sess.locator("p.muted.small").first(), { fx: 0.25, fy: 0.6, dur: 0.6 });
	await until(l1.start + 0.55 * secs(lineId(id, 1)) * 1000);
	const again = page.getByRole("button", { name: "Read again now" });
	await dp.clickOn(again, { dur: 0.6 });
	await page.getByRole("button", { name: "Read again now" }).waitFor({ timeout: 30_000 });
	take.measured.awsSession = await sess.innerText();
	take.measured.awsCards = await page.locator(".cards[aria-label='Totals']").innerText();
	await dp.moveTo(page.locator(".cards[aria-label='Totals'] .card").nth(1), { fx: 0.7, fy: 0.5, dur: 0.5 });
	await until(l1.end + 200);
	// O5.2: Lena's request beside her card (expanded, out of view first).
	const pend = page.locator("section[aria-label='Lease requests to review']");
	const lReq = pend.locator("tbody tr", { hasText: LENA.email }).first();
	await lReq.waitFor({ timeout: 15_000 });
	await wheelUntil(topOf(page.locator("h2", { hasText: "Lease requests to review" })), 110);
	// Her terminal fills the workspace and hides the card (16..316 px): it moves right of the card (off view).
	const lws = await lena.page.evaluate(() => { const r = document.querySelector("#workspace").getBoundingClientRect(); return { w: r.width, h: r.height }; });
	await L.placeTerminal(lena.page, { x: 332, y: 6, w: Math.round(lws.w - 332 - 18), h: Math.round(lws.h - 12) });
	await pause(500);
	await lp.clickOn(lena.page.locator("#campus-aws .campus-aws-head"), { dur: 0.3 });
	await lena.page.locator("#campus-aws .campus-aws-body").waitFor({ timeout: 5000 });
	await lp.park(R.W - 90, R.H - 120, 0.2);
	await pause(400);
	take.measured.lenaCard0 = await lena.page.locator("#campus-aws").innerText();
	await cardSplit(page.locator("h2", { hasText: "Lease requests to review" }).locator("xpath=following-sibling::section[1]"));
	const l2 = await say(lineId(id, 2));
	await dp.moveTo(lReq.locator("td").nth(1), { fx: 0.5, fy: 0.6, dur: 0.6 });
	await pause(600);
	await dp.moveTo(lReq.locator("td").nth(2), { fx: 0.5, fy: 0.6, dur: 0.5 });
	await until(l2.end + 100);
	const l3 = await sayThen(lineId(id, 3), { lead: 300 });
	await dp.moveTo(lReq.locator("td").nth(5), { fx: 0.4, fy: 0.6, dur: 0.5 });
	await pause(500);
	await dp.moveTo(lReq.getByRole("button", { name: "Deny" }), { dur: 0.5 });
	await until(l3.start + 0.65 * secs(lineId(id, 3)) * 1000);
	page.once("dialog", async (d) => { take.measured.approveDialog = d.message(); await sleep(FAST ? 100 : 2300); await d.accept(); });
	await dp.clickOn(lReq.getByRole("button", { name: "Approve" }), { dur: 0.5 });
	await pend.locator("[role=status]").first().waitFor({ timeout: 20_000 }).catch(() => warn("no approval result"));
	take.measured.approveResult = await pend.locator("[role=status]").first().innerText().catch(() => "");
	step("approved", { dialog: take.measured.approveDialog, result: take.measured.approveResult });
	await dp.park(R.W - 30, 700, 0.4);
	await until(l3.end + 400);
	// O5.3: Lena's card at its next poll: Active.
	const l4 = await say(lineId(id, 4));
	const tPoll = now();
	const chip = lena.page.locator("#campus-aws .campus-aws-chip");
	while (!/Active/.test(await chip.innerText().catch(() => "")) && now() - tPoll < 150_000) await sleep(250);
	const tAct = now();
	take.measured.cardActiveMs = Math.round(tAct - tPoll);
	take.measured.lenaCard1 = await lena.page.locator("#campus-aws").innerText();
	step("lena card active", { ms: take.measured.cardActiveMs });
	if (!/Active/.test(take.measured.lenaCard1)) warn("Lena's card is not Active");
	lapse(Math.max(l4.end + 300, tPoll + 3000), tAct - 1500, "Sandbox card refresh");
	await until(Math.max(l4.end + 100, tAct + 400));
	const l5 = await say(lineId(id, 5), { atLeast: now() });
	await until(l5.end + 200);
	// O5.4: Active leases: Marc; the 70 % card; the line below the table.
	full("instructor");
	const act = page.locator("section[aria-label='Active leases']");
	const mRow = act.locator("tbody tr", { hasText: MARC.email }).first();
	const l6 = await sayThen(lineId(id, 6), { lead: 300 });
	await wheelUntil(topOf(page.locator("h2", { hasText: "Active leases" })), 90);
	await dp.moveTo(mRow.locator("td").nth(2), { fx: 0.5, fy: 0.4, dur: 0.6 });
	await pause(700);
	await dp.moveTo(mRow.locator("td").nth(3), { fx: 0.5, fy: 0.5, dur: 0.4 });
	await pause(350);
	await dp.moveTo(mRow.locator("td").nth(5), { fx: 0.4, fy: 0.5, dur: 0.4 });
	await pause(350);
	await dp.moveTo(mRow.locator("td").nth(6), { fx: 0.5, fy: 0.5, dur: 0.4 });
	await until(l6.start + 0.6 * secs(lineId(id, 6)) * 1000);
	await wheelUntil(topOf(page.locator(".cards[aria-label='Totals']")), 140, { up: true });
	await dp.moveTo(page.locator(".cards[aria-label='Totals'] .card").nth(4), { fx: 0.5, fy: 0.5, dur: 0.5 });
	take.measured.activeLeases = await act.innerText();
	await until(l6.end + 100);
	const l7 = await sayThen(lineId(id, 7), { lead: 300 });
	await wheelUntil(topOf(page.locator("h2", { hasText: "Active leases" })), 90);
	const wo = act.locator("p.muted.small", { hasText: "no role" });
	await dp.moveTo(wo, { fx: 0.4, fy: 0.6, dur: 0.6 }).catch(() => warn("no without-access line"));
	await until(l7.end + 200);
	// O5.5: Aina's seat: her card, expanded.
	const crop = await ainaCardCrop();
	setView({ layout: "full", source: "aina", crop });
	const l8 = await sayThen(lineId(id, 8), { lead: 300 });
	await ap.clickOn(aina.page.locator("#campus-aws .campus-aws-head"), { dur: 0.6 });
	await aina.page.locator("#campus-aws .campus-aws-body").waitFor({ timeout: 5000 });
	take.measured.ainaCard = await aina.page.locator("#campus-aws").innerText();
	await ap.park(R.W - 30, R.H - 60, 0.4);
	await until(l8.end + 100);
	const l9 = await sayThen(lineId(id, 9), { lead: 300 });
	await ap.moveTo(aina.page.locator("#campus-aws .campus-aws-meter"), { fx: 0.7, fy: 0.5, dur: 0.6 }).catch(() => {});
	await until(l9.start + 0.5 * secs(lineId(id, 9)) * 1000);
	await ap.moveTo(aina.page.locator("#campus-aws .campus-aws-note").last(), { fx: 0.5, fy: 0.5, dur: 0.5 }).catch(() => {});
	await until(l9.end + 200);
	// O5.6: Marc's account (Credentials and Console stay unpressed).
	full("instructor");
	const l10 = await sayThen(lineId(id, 10), { lead: 300 });
	await dp.clickOn(mRow.locator("td").nth(7).locator("a"), { fx: 0.5, dur: 0.6 });
	const la = page.locator("section[aria-label='Lease and access']");
	await la.waitFor({ timeout: 20_000 });
	await toTop(page);
	take.measured.marcAccess = await la.innerText();
	await dp.moveTo(la.locator("dd, td").first(), { fx: 0.5, fy: 0.6, dur: 0.6 }).catch(() => {});
	await until(l10.start + 0.55 * secs(lineId(id, 10)) * 1000);
	await dp.moveTo(la.getByRole("button", { name: "Credentials" }).first(), { fx: 0.5, fy: 1, dy: 22, dur: 0.5 }).catch(() => {});
	await until(l10.end + 200);
	// O5.7: Spend, the chart, by service and region; the active resources.
	const sp = page.locator("section[aria-label='Spend']");
	const l11 = await sayThen(lineId(id, 11), { lead: 300 });
	await wheelUntil(topOf(page.locator("h2", { hasText: "Spend" })), 90);
	await dp.moveTo(sp.locator(".card").first(), { fx: 0.6, fy: 0.5, dur: 0.6 });
	await until(l11.start + 0.5 * secs(lineId(id, 11)) * 1000);
	await dp.moveTo(sp.locator("figure.chart"), { fx: 0.8, fy: 0.6, dur: 0.6 });
	await until(l11.end + 100);
	const l12 = await sayThen(lineId(id, 12), { lead: 300 });
	await wheelUntil(topOf(sp.locator("table[aria-label='Spend by service']")), 110);
	await dp.moveTo(sp.locator("table[aria-label='Spend by service'] tbody tr").first(), { fx: 0.5, fy: 0.6, dur: 0.5 });
	await pause(500);
	await dp.moveTo(sp.locator("table[aria-label='Spend by region'] tbody tr").first(), { fx: 0.5, fy: 0.6, dur: 0.5 });
	await until(l12.start + 0.6 * secs(lineId(id, 12)) * 1000);
	const ar = page.locator("section[aria-label='Active resources']");
	await wheelUntil(topOf(page.locator("h2", { hasText: "Active resources" })), 110);
	await dp.moveTo(ar.locator("tbody tr").first(), { fx: 0.4, fy: 0.6, dur: 0.5 });
	take.measured.marcSpend = (await sp.innerText()) + "\n" + (await ar.innerText());
	await until(l12.end + 150);
	// O5.8: Recent activity; Your actions on this account.
	const ra = page.locator("section[aria-label='Recent activity']");
	const l13 = await sayThen(lineId(id, 13), { lead: 300 });
	await wheelUntil(topOf(page.locator("h2", { hasText: "Recent activity" })), 90);
	await dp.moveTo(ra.locator("tbody tr").first(), { fx: 0.4, fy: 0.6, dur: 0.5 });
	const yours = page.locator("details", { hasText: "Your actions on this account" });
	await dp.clickOn(yours.locator("summary"), { fx: 0.2, dur: 0.6 });
	await wheelUntil(topOf(yours), 260);
	await dp.moveTo(yours.locator("tbody tr, li").first(), { fx: 0.4, fy: 0.6, dur: 0.5 }).catch(() => warn("no audit row"));
	take.measured.audit = await yours.innerText();
	await until(l13.end + 100);
	const l14 = await sayThen(lineId(id, 14), { lead: 300 });
	// The block is a list of one item: point at its end (actor, action, role). A locator that
	// matches nothing waits the full Playwright timeout here (55 s of still screen in the final take).
	const audit = yours.locator("li").first();
	if (await audit.count()) await dp.moveTo(audit, { fx: 0.9, fy: 0.6, dur: 0.5 }).catch(() => {});
	await until(l14.end + 300);
}

/** Aina's crop for O5.5: her card's column (the card expands down from the top left). */
async function ainaCardCrop() {
	const k = R.W / R.H;
	const h = Math.round(Math.min(R.H - ap.oy, 520 * R.SCALE));
	const w = Math.round(h * k);
	return { x: Math.round(ap.ox), y: Math.round(ap.oy), w: Math.min(w, R.W), h };
}

// ---------------------------------------------------------------- O6: close

async function s05() {
	const id = S.s05;
	await until(voiceFree + 200);
	scene(id);
	full("instructor");
	const page = dan.page;
	await toTop(page);
	const old = dan.context.pages();
	const l0 = await sayThen(lineId(id, 0), { lead: 300 });
	await dp.clickOn(page.locator(".primary-nav a", { hasText: "Docs" }), { dur: 0.6 });
	simOff(); // the AWS view is gone
	const docs = await newPage(old, 15_000);
	await docs.waitForLoadState("domcontentloaded").catch(() => {});
	take.measured.docsUrl = docs.url();
	step("docs", { url: docs.url() });
	await sleep(1500);
	// The guides are in the Teaching section: its tab, then the student and instructor guides in its side list.
	const link = (re) => docs.locator("a:visible", { hasText: re }).first();
	await dp.clickOn(link(/How students learn/), { fx: 0.5, fy: 0.6, dur: 0.6 }).catch(() => warn("no Teaching tab"));
	await docs.waitForURL(/\/teaching/, { timeout: 10_000 }).catch(() => warn("the Teaching page did not open"));
	await sleep(900);
	take.measured.guidesUrl = docs.url();
	await dp.moveTo(link(/Your first lab/), { fx: 0.5, fy: 0.6, dur: 0.6 }).catch(() => warn("no student guide link"));
	await until(l0.end + 100);
	const l1 = await sayThen(lineId(id, 1), { lead: 300 });
	await dp.moveTo(link(/Teaching a class/), { fx: 0.5, fy: 0.6, dur: 0.6 }).catch(() => warn("no instructor guide link"));
	await until(l1.end + 100);
	const l2 = await say(lineId(id, 2));
	await dp.park(R.W - 30, 760, 0.6);
	await until(l2.end + 1500);
	mark({ type: "end" });
	step("END");
}

/** A scene that saves a picture of each window when it fails (OUT/fail-<scene>-<window>.png). */
const shotOnFail = (id, fn) => async () => {
	try { await fn(); } catch (e) {
		for (const [name, w] of [["instructor", dan], ["student", lena], ["aina", aina]]) for (const [i, pg] of (w?.context.pages() ?? []).entries())
			await pg.screenshot({ path: join(OUT, `fail-${id.slice(0, 3)}-${name}-${i}.png`) }).catch(() => {});
		throw e;
	}
};

await run({
	scenes: { [S.s00]: shotOnFail(S.s00, s00), [S.s01]: shotOnFail(S.s01, s01), [S.s02]: shotOnFail(S.s02, s02), [S.s03]: shotOnFail(S.s03, s03), [S.s04]: shotOnFail(S.s04, s04), [S.s05]: shotOnFail(S.s05, s05) },
	windows: ["student", "instructor", "aina"],
	background: [
		{ name: "omar", practice: "Linux shell", userAgent: UA.win },
		{ name: "marc", practice: "Networking", userAgent: UA.win },
	],
	studentUrl: "about:blank",
	startInstructor,
	startStudent,
	startAina,
});
