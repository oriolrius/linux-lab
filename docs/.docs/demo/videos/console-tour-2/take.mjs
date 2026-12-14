// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// The scenes of "Linux Lab: Share, move and recover" (script.json here), in one continuous
// take of Lena's window, Daniel's and Aina's. Lena shows her course site to Daniel over the
// workshop network (Aina cannot reach it), uses the keys, the Dock and the desktops, checks
// her machine, suspends and resumes it, exports her disk, moves to the library computer
// (a second, fresh profile on her display), imports the disk, repairs a broken boot, reads
// her cloud card and logs out.
// The core (clock, marks, voice lines, setup, capture, sync proof) is
// ../../record/director.mjs (../../record/README.md).
//
//   cd docs/.docs/demo/record && node take.mjs --video console-tour-2 --keep-lena --no-reset [options]
//
// Lena's first profile: a warmed profile made after the stack's reset, in
// $LLDEMO_SCRATCH/chrome/lena, with --keep-lena (a profile from before a reset has no tailnet).
// The setup makes part one's work again when it is missing (her field guide, the nginx
// container "guide", l3afpad and tree), off camera. The library profile (lena2) starts
// empty. The stack must be fresh, with the class data and aws/step.sh reset console.
import { existsSync, readdirSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import * as L from "../../record/lib.mjs";
import * as R from "../../record/rig.mjs";
import {
	BO, D, FAST, GAP, LAB, holdVoice, LENA, OUT, SCENE_IDS, ap, aina, dan, dp, full, lena, lineId, lp, mark, marks, now, pause,
	promptAfter, rand, rel, run, say, sayThen, scene, secs, setView, shoot, sleep, step, take, termText, textBox, typeText,
	until, voiceFree,
} from "../../record/director.mjs";

const S = Object.fromEntries(SCENE_IDS.map((id) => [id.slice(0, 3), id]));
const warn = (w) => { take.warnings = [...(take.warnings ?? []), w]; console.warn("WARN", w); };
const DEMO = new URL("../..", import.meta.url).pathname;
const AINA = L.persona("aina");
const COUNTER = 'i=0; while true; do echo "$i"; i=$((i+1)); sleep 1; done';
const BO_API = "http://localhost:4750";

// Lena's pages (both profiles): the "campus" theme ("Campus" in Settings), one CPU, the
// sandbox card folded until R8, Settings' photo grid hidden.
const INIT = (folded = true) => `(() => {
  try {
    if (!localStorage.getItem("kw.desktop-theme")) localStorage.setItem("kw.desktop-theme", "campus");
    if (!localStorage.getItem("kw.desktop")) localStorage.setItem("kw.desktop", JSON.stringify({ wallpaper: { kind: "default" } }));
    const s = JSON.parse(localStorage.getItem("kw.settings") || "{}");
    if (!s.cpus) { s.cpus = "1"; localStorage.setItem("kw.settings", JSON.stringify(s)); }
    ${folded ? 'if (!sessionStorage.getItem("lldemo-fold")) { localStorage.setItem("kw.campus-aws-folded", "1"); sessionStorage.setItem("lldemo-fold", "1"); }' : ""}
  } catch {}
  const css = '#pane-desktop div:has(> button[aria-label^="Photo by"]) { display: none !important; }';
  const add = () => { const s = document.createElement("style"); s.id = "lldemo-console-tour"; s.textContent = css; (document.head || document.documentElement).append(s); };
  if (document.head) add(); else document.addEventListener("DOMContentLoaded", add);
})();`;

// ---------------------------------------------------------------- helpers (Lena's current page: P)

/** Lena's page now: the first computer's, then (s05) the library's. */
let cur = null, cp = null;
const P = () => cur.page;
const terms = (page = P()) => page.evaluate(() => window.KW.windows.list());
const wins = (page = P()) => page.evaluate(() => window.KW.wm.list().map((w) => ({ id: w.id, title: w.title, app: w.app, x: w.x, y: w.y, w: w.w, h: w.h, min: w.minimized })));
/** A terminal's element: the console (0) is #term, the others #term-N (wterms.ts). */
const termSel = (n) => (Number(n) === 0 ? "#term" : `#term-${n}`);
const css = (id) => `#win-${id.replace(/([^a-zA-Z0-9_-])/g, "\\$1")}`;
const box = (id, page = P()) => page.locator(css(id)).boundingBox();
const park = (x = R.W - 70, y = R.H - 150, dur) => cp.park(x, y, FAST ? 0.1 : dur);
const measured = (k, v) => { take.measured[k] = v; step(`measured ${k}`, typeof v === "object" ? v : { v }); };

async function waitFor(fn, { timeout = 60_000, every = 200, what = "condition" } = {}) {
	const t0 = now();
	for (;;) {
		const v = await fn();
		if (v) return v;
		if (now() - t0 > timeout) throw new Error(`timeout: ${what}`);
		await sleep(every);
	}
}
/** A command in terminal n of a page (typed, Enter, prompt). */
async function cmd(n, text, { page = P(), timeout = 120_000, cps } = {}) {
	const tType = now();
	await typeText(page, text, cps ? { cps } : undefined);
	await pause(350 + 200 * rand());
	const since = (await termText(page, n)).length;
	const tEnter = now();
	await page.keyboard.press("Enter");
	const tOut = await promptAfter(page, n, since, timeout);
	const output = (await termText(page, n)).slice(since);
	step(`cmd ${n} "${text}"`, { enter: rel(tEnter), prompt: rel(tOut), ms: Math.round(tOut - tEnter) });
	return { tType, tEnter, tOut, output };
}
/** An off-camera command (setup): fast typing, its output. */
async function quiet(page, n, text, timeout = 300_000) {
	await page.evaluate((n) => window.KW.windows.select(n), n);
	// A trailing "clear" runs on its own: it empties the screen and its scrollback, so the text
	// after `since` would never show the prompt (rehearsal 1: setup stuck for 300 s).
	const clear = /(^|;\s*)clear\s*$/.test(text);
	const body = text.replace(/(^|;\s*)clear\s*$/, "").trim();
	let out = "";
	if (body) {
		const since = (await termText(page, n)).length;
		await page.keyboard.type(body, { delay: 5 });
		await page.keyboard.press("Enter");
		// "echo NAME=$?": its result line first. A wrapped command line can end in "$" and look
		// like a prompt (rehearsal 8: the next command was typed while apt still ran).
		const mark = body.match(/echo (\w+)=\$\?\s*$/)?.[1];
		if (mark) await waitFor(async () => new RegExp(`^${mark}=\\d+\\s*$`, "m").test((await termText(page, n)).slice(since)), { timeout, every: 300, what: `${mark}= in terminal ${n}` });
		await promptAfter(page, n, since, timeout);
		out = (await termText(page, n)).slice(since);
	}
	if (clear) {
		await page.keyboard.type("clear", { delay: 5 });
		await page.keyboard.press("Enter");
		await sleep(500);
	}
	return out;
}
const fmtS = (s) => (s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${String(Math.round(s % 60)).padStart(2, "0")} s`);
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
function overlay(key, a, b) {
	if (FAST) return;
	marks.push({ t: Math.round(rel(a) * 1000) / 1000, type: "overlay", overlay: key, to: Math.round(rel(b) * 1000) / 1000 });
}
/** A cut from wall a to wall b (the wait removed, no label: a plain cut). */
function cut(a, b) { if (!FAST && b - a > 400) mark({ type: "cut", to: rel(b) }, a); }
async function pointAt(n, text, { dx = 14, dur = 0.6, page = P(), pointer = cp } = {}) {
	const b = await textBox(page, termSel(n), text);
	if (b) await pointer.move(b.x + b.w + dx, b.y + b.h * 0.6, dur);
	return b;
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
async function termFocus(n, page = P(), pointer = cp) {
	// A point of the terminal that no other window covers (an editor can lie over it).
	if (await page.locator("dialog.kw-welcome:has(#kw-welcome-title)").isVisible().catch(() => false)) { warn("termFocus: the welcome form was open"); await passWelcome(page, pointer, 1000); }
	let pt = await page.evaluate(findPoint, termSel(n));
	if (!pt) throw new Error(`no terminal ${n}`);
	if (pt.covered) {
		// Raise the terminal's window by an empty spot of its header, left of Minimize (a click on
		// a tab does not raise it; console-tour-1 take 3: an editor over it got the keys).
		const wid = await page.evaluate((sel) => document.querySelector(sel)?.closest('[id^="win-"]')?.id.slice(4) ?? null, termSel(n));
		// Its tab first: after Resume's reload another tab of the window can be the current one.
		const tab = page.locator(`#term-tab-${n}`);
		if (await tab.isVisible().catch(() => false) && await page.evaluate((n) => { const t = document.querySelector(`#term-tab-${n}`); if (!t) return false; const r = t.getBoundingClientRect(), h = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!h && t.contains(h); }, n)) {
			await pointer.clickOn(tab, { fx: 0.5, fy: 0.5 });
			await pause(400);
			pt = await page.evaluate(findPoint, termSel(n));
		}
		const mb = pt?.covered && wid ? await page.locator(`${css(wid)} header`).first().getByRole("button", { name: "Minimize", exact: true }).boundingBox().catch(() => null) : null;
		// An empty spot of its header when no other window lies on it; else its Dock tile.
		const free = mb ? await page.evaluate(([x, y, wid]) => !!document.elementFromPoint(x, y)?.closest(`#win-${CSS.escape(wid)}`), [mb.x - 40, mb.y + mb.height / 2, wid]) : false;
		if (pt?.covered && free) {
			await pointer.move(mb.x - 40, mb.y + mb.height / 2, 0.5);
			await pointer.click();
			await pause(400);
			pt = await page.evaluate(findPoint, termSel(n));
		} else if (pt?.covered && wid && await page.locator(`#dock [data-win="${wid}"]`).first().isVisible().catch(() => false)) {
			await pointer.clickOn(page.locator(`#dock [data-win="${wid}"]`).first(), { fx: 0.5, fy: 0.5 });
			await pause(500);
			pt = await page.evaluate(findPoint, termSel(n));
		}
		if (!pt || pt.covered) {
			const info = await page.evaluate((sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(), h = document.elementFromPoint(r.x + r.width * 0.6, r.y + r.height * 0.8); return { r: [r.x, r.y, r.width, r.height].map(Math.round), vis: getComputedStyle(el).visibility, disp: getComputedStyle(el).display, hit: h ? `${h.tagName}#${h.id}.${String(h.className).slice(0, 60)} in ${h.closest('[id^="win-"]')?.id}` : null }; }, termSel(n)).catch(() => null);
			warn(`covered ${n}: ${JSON.stringify(info)} wins ${JSON.stringify(await wins())}`);
			try { execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "x11grab", "-video_size", `${R.W}x${R.H}`, "-i", `:${D.student}`, "-frames:v", "1", join(OUT, `covered-${n}.png`)]); } catch {}
		}
		if (!pt || pt.covered) throw new Error(`terminal ${n} is covered (window ${wid}): no free point to click`);
		warn(`terminal ${n} was covered: its window raised by its header`);
	}
	await pointer.move(pt.x, pt.y, 0.5);
	await pointer.click();
	await pause(250);
}
async function tabClick(n) { await cp.clickOn(P().locator(`#term-tab-${n}`), { fx: 0.5, fy: 0.5 }); await pause(300); }
/** Opens a top-bar applet's panel (a real click) and waits for it. */
async function applet(idSel, panel = `${idSel}-panel`, page = P(), pointer = cp) {
	await pointer.clickOn(page.locator(idSel), { fx: 0.5, fy: 0.5 });
	await page.locator(panel).waitFor({ state: "visible", timeout: 10_000 });
	// Straight down into the panel: with a popover open, the pointer over another bar item opens
	// that item's panel (rehearsal 4: a move to the Control Center's text crossed USB's icon).
	const ab = await page.locator(idSel).boundingBox().catch(() => null);
	const pb = await page.locator(panel).boundingBox().catch(() => null);
	if (ab && pb) await pointer.move(Math.min(Math.max(ab.x + ab.width / 2, pb.x + 24), pb.x + pb.width - 24), pb.y + 36, FAST ? 0.1 : 0.3);
	await pause(400);
}
const esc = (d = D.student) => R.xdo(d, ["key", "Escape"]);
/** Settings' window: open (Dock tile or Control Center) and a section by name. */
async function settings(section) {
	// Not open, or minimized (rehearsal 5: a minimized window still counted as open).
	const st = (await wins()).find((w) => w.id === "app-settings");
	if (!st || st.min || !(await P().locator(css("app-settings")).isVisible().catch(() => false))) {
		await cp.clickOn(P().locator('#dock-settings, #dock [data-win="app-settings"]').first(), { fx: 0.5, fy: 0.5 });
		await P().locator(css("app-settings")).waitFor({ timeout: 10_000 });
		await sleep(FAST ? 700 : 500); // fast runs too: the window opens with a move (rehearsal 9)
	}
	const nav = P().locator(css("app-settings")).getByRole("button", { name: section, exact: true }).or(P().locator(css("app-settings")).getByRole("tab", { name: section, exact: true })).first();
	await cp.clickOn(nav, { fx: 0.4, fy: 0.5 });
	await sleep(600);
	// The section's heading as proof (rehearsal 15: a fast run's click left another section open).
	const head = P().locator(css("app-settings")).getByRole("heading", { name: section, exact: true }).first();
	if (!(await head.waitFor({ state: "visible", timeout: 3000 }).then(() => true, () => false))) {
		warn(`settings: ${section} not open after the click; clicked again`);
		try { execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "x11grab", "-video_size", `${R.W}x${R.H}`, "-i", `:${D.student}`, "-frames:v", "1", join(OUT, `settings-${section.split(" ")[0]}.png`)]); } catch {}
		await sleep(400);
		await cp.clickOn(nav, { fx: 0.4, fy: 0.5 });
		await head.waitFor({ state: "visible", timeout: 5000 }).catch(() => warn(`settings: no ${section} heading`));
		await sleep(400);
	}
}
/** Scrolls the Settings window's section with the wheel (on camera) until `loc` is inside its
 * visible part (rehearsal 14: Export lay below the fold and the pointer left the window). */
async function reveal(loc, page = P(), pointer = cp, display = D.student) {
	const win = page.locator(css("app-settings"));
	for (let i = 0; i < 14; i++) {
		const [b, w] = [await loc.boundingBox().catch(() => null), await win.boundingBox().catch(() => null)];
		if (!b || !w) return;
		if (b.y + b.height <= w.y + w.height - 70 && b.y >= w.y + 50) return;
		if (i === 0) { await pointer.move(w.x + w.width * 0.62, w.y + w.height * 0.55, 0.4); await pause(200); }
		R.xdo(display, ["click", b.y < w.y + 50 ? "4" : "5"]);
		await sleep(FAST ? 60 : 140);
	}
	await loc.scrollIntoViewIfNeeded().catch(() => {});
}
/** The welcome form a reload asks again (v1.20.1: after Resume, an import, a reboot that reloads):
 * Start pressed on camera. False when it does not come within `ms`. */
async function passWelcome(page = P(), pointer = cp, ms = 20_000) {
	const dlg = page.locator("dialog.kw-welcome:has(#kw-welcome-title)");
	if (!(await dlg.waitFor({ state: "visible", timeout: ms }).then(() => true, () => false))) return false;
	step("welcome form again");
	await pause(900);
	await pointer.moveTo(dlg.locator('button[type="submit"]'), { fx: 0.45, fy: 0.55 });
	await pause(300);
	await pointer.click(60);
	await dlg.waitFor({ state: "detached", timeout: 30_000 }).catch(() => warn("the welcome form stayed"));
	return true;
}
/** The tailnet node of a student (the backoffice's data). */
async function node(email) {
	const r = await (await fetch(`${BO_API}/api/tailnet`)).json();
	return (r.nodes ?? []).find((n) => n.email === email && n.online) ?? null;
}

// ---------------------------------------------------------------- the start of the windows

const T = { console: 0, site: null, htop: null, cw: null, counter: null };
const NET = { name: null, ipv4: null, host: null, test: null };

/** Boots a lab page to its prompt (the form's Start by Playwright: off camera). */
async function bootLab(c, { seatOk = true } = {}) {
	await c.page.goto(LAB, { waitUntil: "domcontentloaded", timeout: 60_000 });
	const seat = c.page.locator("dialog.kw-welcome:has(#kw-seat-title)");
	const dlg = c.page.locator("dialog.kw-welcome:has(#kw-welcome-title)");
	await seat.or(dlg).first().waitFor({ state: "visible", timeout: 120_000 });
	if (seatOk && (await seat.isVisible())) { await seat.getByRole("button", { name: "Use this window" }).click(); await dlg.waitFor({ state: "visible", timeout: 60_000 }); }
	const sel = dlg.locator('select[name="practice"]');
	if ((await sel.inputValue()) !== L.WORKSHOP) await sel.selectOption({ label: L.WORKSHOP }).catch(() => sel.selectOption(L.WORKSHOP));
	await dlg.locator('button[type="submit"]').click();
	await dlg.waitFor({ state: "detached", timeout: 30_000 });
	await c.page.waitForFunction(() => !!window.KW?.windows, null, { timeout: 120_000 });
	await L.waitForPrompt(c.page, { n: 0, timeout: 600_000 });
}

async function startStudent(c, pointer) {
	cur = c; cp = pointer;
	await c.context.addInitScript({ content: INIT(true) });
	await bootLab(c);
	await c.page.waitForFunction(() => window.KW.windows.list().some((t) => t.name === "codewhale"), null, { timeout: 240_000 }).catch(() => warn("no codewhale tab before the take"));
	await sleep(2500);
	// Part one's work (the field guide, its container, l3afpad and tree), made again off camera when
	// this profile does not have it: a stack reset breaks the tailnet of an older profile, so the take
	// starts from a fresh, warmed profile.
	const has = await quiet(c.page, 0, "test -f ~/field-guide/index.html && docker inspect guide >/dev/null 2>&1 && echo HAS-COURSE; clear");
	if (!/^HAS-COURSE\s*$/m.test(has)) { // a line of its own: the echo of the command line has the word too
		step("course state: made again");
		const o1 = await quiet(c.page, 0, "sudo apt-get install -y l3afpad tree >/tmp/apt.log 2>&1; echo APT=$?", 600_000);
		const o2 = await quiet(c.page, 0, "mkdir -p ~/field-guide && cd ~/field-guide && git init -q -b class 2>/dev/null; printf '<meta charset=utf-8>\\n<h1>Lena’s field guide</h1>\\n<p>Notes for the Containers class.</p>\\n' > index.html && cd ~ && echo DIR=$?");
		const o3 = await quiet(c.page, 0, 'docker run -d --name guide -p 8080:80 -v "$HOME/field-guide:/usr/share/nginx/html:ro" nginx:alpine >/dev/null 2>&1; echo RUN=$?', 600_000);
		step("course state", { apt: o1.match(/APT=\d+/)?.[0], dir: o2.match(/DIR=\d+/)?.[0], run: o3.match(/RUN=\d+/)?.[0] });
		if (!/APT=0/.test(o1) || !/RUN=0/.test(o3)) warn(`course state: ${o1.slice(-80)} ${o3.slice(-80)}`);
		await quiet(c.page, 0, "history -c 2>/dev/null; clear");
	}
	// The course site: the container of part one, started again; the test server's address.
	const out = await quiet(c.page, 0, "docker start guide && curl -s localhost:8080/ && getent hosts server.campus.example; clear");
	step("site", { out: out.slice(0, 300) });
	NET.test = (out.match(/(\d+\.\d+\.\d+\.\d+)\s+server\.campus\.example/) ?? [])[1] ?? null;
	if (!NET.test) {
		const o2 = await quiet(c.page, 0, "getent hosts server.campus.example; clear");
		NET.test = (o2.match(/(\d+\.\d+\.\d+\.\d+)/) ?? [])[1] ?? null;
	}
	measured("testServer", NET.test);
	// htop in its own terminal (the launcher), the Browser on 8080 (Ports), Settings unpinned.
	// The launcher's search, not its folders: a click on a folder while the launcher opens
	// lands on its backdrop and closes it.
	await c.page.locator("#dock-launcher").click();
	await c.page.locator("#launcher").waitFor({ state: "visible", timeout: 10_000 });
	await sleep(500);
	await c.page.locator("#launcher input").first().click();
	await c.page.keyboard.type("htop", { delay: 30 });
	await sleep(500);
	await c.page.locator('#launcher [data-app="htop"]').first().click();
	await c.page.waitForFunction(() => window.KW.windows.list().some((t) => /htop/.test(t.name ?? "")), null, { timeout: 30_000 }).catch(() => warn("no htop tab"));
	const ht = (await terms(c.page)).find((t) => /htop/.test(t.name ?? ""));
	T.htop = ht?.n ?? null;
	await c.page.locator("#tb-ports").click();
	await c.page.locator("#tb-ports-open-8080").click({ timeout: 90_000 });
	await c.page.locator(css("preview")).waitFor({ timeout: 20_000 }).catch(() => {});
	await c.page.frameLocator(`${css("preview")} iframe`).locator("h1").waitFor({ timeout: 30_000 }).catch(() => warn("no site in the Browser"));
	// Settings running, its pin removed (its Dock tile's menu).
	await c.page.locator("#dock-settings").click();
	await c.page.locator(css("app-settings")).waitFor({ timeout: 10_000 });
	await c.page.locator("#dock-settings").click({ button: "right" });
	const unpin = c.page.getByRole("menuitem", { name: /Remove from Dock|Unpin|Keep in Dock/ }).first();
	if (await unpin.isVisible({ timeout: 3000 }).catch(() => false)) {
		const label = await unpin.textContent();
		if (/Remove|Unpin/.test(label) || (await unpin.getAttribute("aria-checked")) === "true") await unpin.click(); else await c.page.keyboard.press("Escape");
	} else await c.page.keyboard.press("Escape");
	// Layout: the console's Terminal window right, the Browser left, Settings minimized.
	await c.page.evaluate(() => { const s = window.KW.wm.get("app-settings"); if (s) window.KW.wm.minimize?.("app-settings"); });
	await L.placeTerminal(c.page, { x: 600, y: 8, w: 670, h: 470 });
	await c.page.evaluate(() => window.KW.wm.resize?.("preview", { x: 8, y: 8, w: 580, h: 470 }));
	await c.page.evaluate(() => window.KW.windows.select(0));
	await c.page.evaluate(() => document.fonts.ready);
	await c.page.bringToFront();
	take.pointerOriginLab = await pointer.calibrate();
	await pointer.park(R.W - 90, R.H - 120, 0.3);
	// Lena's node.
	const n = await waitFor(() => node(LENA.email), { timeout: 120_000, every: 1000, what: "Lena's node" }).catch(() => null);
	if (n) { NET.name = n.name; NET.ipv4 = n.ipv4; NET.host = `${n.name}.${R.TAILNET_DOMAIN}`; }
	measured("lenaNode", { ...NET });
}

async function startInstructor(c, pointer) {
	await c.page.goto(`${BO}#/`, { waitUntil: "domcontentloaded" });
	await c.page.getByRole("heading", { level: 1, name: "Live overview" }).waitFor({ timeout: 30_000 });
	await c.page.bringToFront();
	await pointer.calibrate();
	await pointer.park(R.W - 40, 760, 0.3);
}

async function startAina(c, pointer) {
	await c.context.addInitScript({ content: `try { localStorage.setItem("kw.campus-aws-folded", "1"); localStorage.setItem("kw.desktop-theme", localStorage.getItem("kw.desktop-theme") || "campus"); } catch {}` });
	await bootLab(c);
	await c.page.waitForFunction(() => window.KW.windows.list().some((t) => t.name === "codewhale"), null, { timeout: 240_000 }).catch(() => {});
	await sleep(2000);
	await c.page.evaluate(() => window.KW.windows.select(0));
	await quiet(c.page, 0, "clear");
	// Her terminal right of her cloud card and left of the Network panel.
	const ws = await c.page.evaluate(() => { const r = document.querySelector("#workspace").getBoundingClientRect(); return { w: r.width, h: r.height }; });
	await L.placeTerminal(c.page, { x: 332, y: 6, w: Math.round(ws.w - 332 - 380 - 18), h: Math.round(Math.min(ws.h - 12, 440)) });
	await c.page.bringToFront();
	await pointer.calibrate();
	await pointer.park(R.W - 90, R.H - 120, 0.3);
	await waitFor(() => node(AINA.email), { timeout: 120_000, every: 1000, what: "Aina's node" }).catch(() => warn("Aina's node is not online"));
}

// ---------------------------------------------------------------- s00 The school's network

async function s00() {
	const id = S.s00;
	const t0 = scene(id);
	full("student");
	if (t0 != null) mark({ type: "plate", plate: "demo", dur: 3.6 });
	// Line 0 on the plate, then the site; Network.
	const l0 = await say(lineId(id, 0), { atLeast: now() + 500 });
	await pause(3800);
	const fr = P().frameLocator(`${css("preview")} iframe`).locator("h1");
	const hb = await fr.boundingBox().catch(() => null);
	if (hb) await cp.move(hb.x + hb.width + 20, hb.y + hb.height * 0.6, 0.7);
	await until(l0.end + 200);
	const l1 = await say(lineId(id, 1));
	await until(l1.end + 300);
	const l2 = await sayThen(lineId(id, 2), { lead: 900 });
	await applet("#tb-net");
	await P().locator("#tb-ts-devices").waitFor({ timeout: 10_000 }).catch(() => warn("no device list"));
	await cp.moveTo(P().locator("#tb-ts-exit-state, #tb-ts-exit").first(), { fx: 0.8, fy: 0.6 });
	measured("lenaPanel", (await P().locator("#tb-net-panel").innerText().catch(() => "")).slice(0, 600));
	await until(l2.start + secs(lineId(id, 2)) * 600);
	await cp.moveTo(P().locator("#tb-ts-devices"), { fx: 0.7, fy: 0.5 });
	await until(l2.end + 500);
	esc();
	await pause(400);
	// Action 2: ping and traceroute to the test server; the installed tools.
	await termFocus(0);
	const target = NET.test ?? "server.campus.example";
	const sinceP = (await termText(P(), 0)).length;
	await typeText(P(), `ping -c 2 ${target} && traceroute -n -m 6 -w 1 ${target}`);
	await pause(400);
	await P().keyboard.press("Enter");
	const tEcho = await waitFor(async () => (/bytes from/.test((await termText(P(), 0)).slice(sinceP)) ? now() : 0), { timeout: 20_000, every: 100, what: "echo reply" });
	const l3 = await say(lineId(id, 3), { atLeast: tEcho + 200 });
	const tTr = await promptAfter(P(), 0, sinceP, 60_000);
	const tr = (await termText(P(), 0)).slice(sinceP);
	measured("pingTrace", tr.slice(-500));
	await pointAt(0, target, { dx: 6 });
	await until(Math.max(l3.end, tTr) + 300);
	const rw = await cmd(0, "which git curl ssh mtr tmux python3 kubectl");
	measured("which", rw.output);
	const l4 = await say(lineId(id, 4), { atLeast: rw.tOut + 400 });
	await pointAt(0, "/usr/bin/ssh");
	await until(l4.end + 200);
	const l5 = await say(lineId(id, 5));
	await until(l5.end + 300);

	// Action 3: Daniel opens Lena's machine by its name on 8080.
	full("instructor");
	const l6 = await say(lineId(id, 6), { atLeast: now() + 600 });
	await until(l6.end + 200);
	full("student");
	await applet("#tb-net");
	const myRow = P().locator("#tb-net-panel").getByText(NET.name ?? "lena", { exact: false }).first();
	await cp.moveTo(myRow, { fx: 1.0, fy: 0.6, dx: 12 }).catch(() => {});
	const l7 = await say(lineId(id, 7));
	await until(l7.end + 300);
	esc();
	full("instructor");
	const url = `http://${NET.host}:8080/`;
	await dp.moveDev(700, 94, 0.6);
	await dp.click();
	R.xdo(D.instructor, ["key", "ctrl+l"]);
	await pause(300);
	// The address bar is Chrome's own: the page's keyboard does not reach it (rehearsal 3).
	for (const ch of url) { R.xdo(D.instructor, ["type", "--delay", "0", ch]); await pause(FAST ? 0 : 50 + 40 * rand()); }
	await pause(400);
	R.xdo(D.instructor, ["key", "Return"]);
	await dan.page.waitForURL(new RegExp(NET.name ?? "tn"), { timeout: 30_000 }).catch(() => warn("Daniel's page did not open"));
	await dan.page.locator("h1").waitFor({ timeout: 30_000 }).catch(() => warn("Daniel sees no heading"));
	await dp.park(R.W - 40, 760, 0.4);
	const l8 = await say(lineId(id, 8), { atLeast: now() + 600 });
	measured("danielSees", (await dan.page.locator("h1").textContent().catch(() => "")) ?? "");
	await until(l8.end + 300);

	// Action 4: Aina: her device list (no Lena), the timeout.
	full("aina");
	const ap2 = ap;
	const l9 = await sayThen(lineId(id, 9), { lead: 600 });
	await applet("#tb-net", "#tb-net-panel", aina.page, ap2);
	await ap2.moveTo(aina.page.locator("#tb-ts-devices"), { fx: 0.7, fy: 0.5 });
	measured("ainaDevices", (await aina.page.locator("#tb-ts-devices").innerText().catch(() => "")).slice(0, 400));
	await until(l9.end + 300);
	const l10 = await sayThen(lineId(id, 10), { lead: 400 });
	esc(D.aina);
	await pause(300);
	await termFocus(0, aina.page, ap2);
	const r = await cmd(0, `curl --noproxy '*' --connect-timeout 3 http://${NET.ipv4}:8080/`, { page: aina.page, timeout: 30_000 });
	measured("ainaCurl", r.output);
	await until(l10.end + 200);
	const l11 = await say(lineId(id, 11), { atLeast: r.tOut + 300 });
	await pointAt(0, "timed out", { page: aina.page, pointer: ap2 });
	await applet("#tb-net", "#tb-net-panel", aina.page, ap2);
	await ap2.moveTo(aina.page.locator("#tb-ts-devices"), { fx: 0.7, fy: 0.5 });
	await until(l11.end + 400);
	esc(D.aina);
	full("student");
}

// ---------------------------------------------------------------- s01 The desktop and the keys

async function s01() {
	const id = S.s01;
	await until(voiceFree + 200);
	scene(id);
	// Action 1: Ctrl-A: the keys; htop's digit.
	await termFocus(0);
	const l0 = await sayThen(lineId(id, 0), { lead: 600 });
	R.xdo(D.student, ["key", "ctrl+a"]);
	await P().locator("#keys-hud").waitFor({ state: "visible", timeout: 5000 }).catch(() => warn("no keys HUD"));
	await pause(FAST ? 0 : Math.max(2500, secs(lineId(id, 0)) * 1000 - 2500));
	shoot("s01-hud");
	R.xdo(D.student, ["key", String(T.htop ?? 2)]);
	await pause(600);
	const l1 = await say(lineId(id, 1), { atLeast: l0.end + 200 });
	await cp.moveTo(P().locator(`#term-tab-${T.htop}`), { fx: 0.5, fy: 1.0, dy: 8 }).catch(() => {});
	await until(l1.end + 300);
	// Action 2: the Browser: Ctrl-A Left; Settings' tile: Keep in Dock.
	const l2 = await sayThen(lineId(id, 2), { lead: 600 });
	// The Browser in front by its Dock tile: htop's window (in front after its digit) lies over
	// its title bar (rehearsal 3: the click on the title snapped htop instead).
	await cp.clickOn(P().locator('#dock [data-win="preview"]').first(), { fx: 0.5, fy: 0.5 });
	await pause(500);
	const pb = await box("preview");
	await cp.move(pb.x + pb.width * 0.5, pb.y + 14, 0.5);
	await cp.click();
	await pause(300);
	R.xdo(D.student, ["key", "ctrl+a"]);
	await pause(300);
	R.xdo(D.student, ["key", "Left"]);
	await pause(900);
	const st = P().locator("#dock-settings, #dock-app-settings").first();
	await cp.moveTo(st, { fx: 0.5, fy: 0.9 });
	await until(l2.end - 300);
	const l3 = await sayThen(lineId(id, 3), { lead: 300 });
	R.xdo(D.student, ["click", "3"]);
	const keep = P().getByRole("menuitem", { name: /Keep in Dock/ }).first();
	await keep.waitFor({ timeout: 5000 });
	await pause(600);
	await cp.clickOn(keep, { fx: 0.4, fy: 0.5 });
	await pause(700);
	await cp.moveTo(st, { fx: 0.5, fy: 0.5 });
	R.xdo(D.student, ["click", "3"]);
	await pause(1600);
	shoot("s01-pinned");
	esc();
	await pause(300);
	await until(l3.end + 300);
	// Action 3: Settings, Desktop: GNOME, KDE Plasma, Windows 2000, then Campus; Reload.
	const l4 = await sayThen(lineId(id, 4), { lead: 1500 });
	await settings("Desktop");
	for (const th of ["gnome", "kde", "win2k"]) {
		// The radio is sr-only and has a hidden twin (rehearsal 8): its label in the Settings window.
		await cp.clickOn(P().locator(css("app-settings")).locator(`label:has(#opt-desktop-${th})`).first(), { fx: 0.3, fy: 0.5 });
		await pause(2200);
		shoot(`s01-${th}`);
	}
	await until(l4.end + 200);
	const l5 = await say(lineId(id, 5));
	await until(l5.end + 200);
	const l6 = await sayThen(lineId(id, 6), { lead: 500 });
	await cp.clickOn(P().locator(css("app-settings")).locator("label:has(#opt-desktop-campus)").first(), { fx: 0.3, fy: 0.5 });
	await pause(1500);
	// Settings away (minimized), the Browser's Reload.
	await cp.clickOn(P().locator(css("app-settings")).getByRole("button", { name: "Minimize" }).first(), { fx: 0.5, fy: 0.5 }).catch(() => {});
	await pause(500);
	await cp.clickOn(P().locator("#preview-reload"), { fx: 0.5, fy: 0.5 });
	await P().frameLocator(`${css("preview")} iframe`).locator("h1").waitFor({ timeout: 20_000 });
	const hb = await P().frameLocator(`${css("preview")} iframe`).locator("h1").boundingBox();
	if (hb) await cp.move(hb.x + hb.width + 20, hb.y + hb.height * 0.6, 0.6);
	await until(l6.end + 400);
}

// ---------------------------------------------------------------- s02 Check the machine

async function s02() {
	const id = S.s02;
	await until(voiceFree + 200);
	scene(id);
	// Action 1: a request, the meters.
	const l0 = await sayThen(lineId(id, 0), { lead: 400 });
	await cp.clickOn(P().locator("#preview-reload"), { fx: 0.5, fy: 0.5 });
	await applet("#tb-cpu");
	await until(l0.end + 100);
	const l1 = await say(lineId(id, 1));
	// One panel at a time: a click on the next applet while a panel is open only closes it.
	esc();
	await pause(300);
	await applet("#tb-mem");
	await pause(1800);
	esc();
	await pause(300);
	await applet("#tb-disk");
	await until(l1.end + 1200);
	esc();
	// Action 2: Control Center: state, uptime; System, Overview: nginx.
	const l2 = await sayThen(lineId(id, 2), { lead: 600 });
	await applet("#tb-status", "#tb-cc");
	await cp.moveTo(P().locator("#tb-cc").getByText(/Running/).first(), { fx: 1.0, fy: 0.6, dx: 40 }).catch(() => {});
	await until(l2.end + 200);
	const l3 = await sayThen(lineId(id, 3), { lead: 300 });
	await cp.clickOn(P().locator("#tb-cc-system"), { fx: 0.4, fy: 0.5 });
	const sys = P().locator(css("app-system"));
	await sys.waitFor({ timeout: 10_000 });
	await pause(800);
	const ng = sys.getByText(/nginx/).first();
	await ng.scrollIntoViewIfNeeded().catch(() => {});
	await cp.moveTo(ng, { fx: 1.0, fy: 0.6, dx: 20 }).catch(() => warn("no nginx in System"));
	await until(l3.end + 400);
	// Action 3: Environment, Kernel log, Copy diagnostics.
	const l4 = await sayThen(lineId(id, 4), { lead: 300 });
	for (const tab of ["Environment", "Kernel log"]) {
		await cp.clickOn(sys.getByRole("tab", { name: tab }).or(sys.getByRole("button", { name: tab, exact: true })).first(), { fx: 0.5, fy: 0.5 });
		await pause(1500);
	}
	await until(l4.end + 100);
	const l5 = await sayThen(lineId(id, 5), { lead: 300 });
	await cp.clickOn(P().locator("#copy"), { fx: 0.5, fy: 0.5 });
	await pause(1500);
	await until(l5.end + 300);
	// Action 4: Settings, Machine: CPUs changed and back.
	const l6 = await sayThen(lineId(id, 6), { lead: 500 });
	await settings("Machine");
	// The CPUs slider (a range over stops; its value is the stop's index), in the Settings window
	// (another #opt-cpus is hidden elsewhere): a click on its thumb (no change), then one stop right
	// with the arrow key; the same key back later.
	const cpus = P().locator(css("app-settings")).locator("#opt-cpus");
	const orig = Number(await cpus.inputValue());
	const last = Number(await cpus.getAttribute("max"));
	measured("cpus", { index: orig, values: await cpus.getAttribute("data-values") });
	await cpus.waitFor({ state: "visible", timeout: 10_000 });
	const cb = await cpus.boundingBox();
	await cp.move(cb.x + (last ? orig / last : 0) * (cb.width - 12) + 6, cb.y + cb.height / 2, 0.6);
	await cp.click();
	await pause(400);
	R.xdo(D.student, ["key", "Right"]);
	await pause(800);
	if (Number(await cpus.inputValue()) === orig) warn("the CPUs slider did not move");
	await until(l6.end + 100);
	const l7 = await say(lineId(id, 7));
	R.xdo(D.student, ["key", "Left"]);
	await pause(600);
	if (Number(await cpus.inputValue()) !== orig) warn(`the CPUs slider stays at ${await cpus.inputValue()}`);
	await until(l7.end + 200);
	// Action 5: Display and sound: the font.
	const l8 = await sayThen(lineId(id, 8), { lead: 500 });
	await settings("Display and sound");
	await until(l8.end + 100);
	const l9 = await say(lineId(id, 9));
	await until(l9.end + 200);
	// Action 6: Storage: size, the bar, the status.
	const l10 = await sayThen(lineId(id, 10), { lead: 800 });
	await settings("Storage");
	await cp.moveTo(P().locator("#data-status"), { fx: 1.0, fy: 0.6, dx: 12 }).catch(() => {});
	measured("storage", (await P().locator("#data-quota").innerText().catch(() => "")).slice(0, 300));
	await until(l10.end + 100);
	const l11 = await say(lineId(id, 11));
	await until(l11.end + 300);
}

// ---------------------------------------------------------------- s03 Stop and come back

async function s03() {
	const id = S.s03;
	await until(voiceFree + 200);
	scene(id);
	await cp.clickOn(P().locator(css("app-settings")).getByRole("button", { name: "Minimize" }).first(), { fx: 0.5, fy: 0.5 }).catch(() => {});
	// Action 1: a fresh terminal, the counter, Suspend.
	const n0 = (await terms()).map((t) => t.n);
	// The console's window in front first (an empty spot of its header): System's window from R3
	// lies over its + (rehearsal 6: the click hit System).
	const cwid = await P().evaluate(() => document.querySelector("#term")?.closest('[id^="win-"]')?.id.slice(4) ?? null);
	const cmb = cwid ? await P().locator(`${css(cwid)} header`).first().getByRole("button", { name: "Minimize", exact: true }).boundingBox().catch(() => null) : null;
	if (cmb) { await cp.move(cmb.x - 70, cmb.y + cmb.height / 2, 0.5); await cp.click(); await pause(400); }
	await cp.clickOn(P().locator("#term-tab-new"), { fx: 0.5, fy: 0.5 });
	const nt = await waitFor(async () => (await terms()).find((t) => !n0.includes(t.n)), { timeout: 20_000, what: "the new tab" });
	T.counter = nt.n;
	await L.waitForPrompt(P(), { n: nt.n, timeout: 30_000 });
	const l0 = await sayThen(lineId(id, 0), { lead: 400 });
	await typeText(P(), COUNTER, { cps: 16 });
	await P().keyboard.press("Enter");
	await termShows(nt.n, /\n3\s*$/m, 0, 15_000).catch(() => {});
	await until(l0.end - 600);
	await applet("#tb-status", "#tb-cc");
	await cp.clickOn(P().locator("#tb-suspend"), { fx: 0.5, fy: 0.5 });
	const tSus = now();
	await P().locator("#tb-status").click({ trial: true }).catch(() => {});
	// Resume reloads the page (ui.ts reloadToResume): the text reads fail during the load.
	const lastNum = async () => Number(((await termText(P(), nt.n).catch(() => "")).trim().split("\n").filter((l) => /^\d+$/.test(l.trim())).at(-1) ?? "-1").trim());
	await sleep(1500);
	const before = await lastNum();
	measured("suspendedAt", before);
	const l1 = await say(lineId(id, 1), { atLeast: tSus + 600 });
	await pointAt(nt.n, String(before), { dx: 10 });
	await until(l1.end + 400);
	// Action 2: Resume, the next number, Ctrl-C, the codewhale tab.
	await applet("#tb-status", "#tb-cc");
	await cp.clickOn(P().locator("#tb-resume"), { fx: 0.5, fy: 0.5 });
	const tRes = now();
	// Resume reloads the page, and the page asks the welcome form again (v1.20.1, rehearsal 12: it
	// covered the counter's window). Lena presses Start on camera; the voice waits for the number.
	const dlg = P().locator("dialog.kw-welcome:has(#kw-welcome-title)");
	let tGo = tRes;
	if (await dlg.waitFor({ state: "visible", timeout: 60_000 }).then(() => true, () => false)) {
		measured("resumeForm", { s: Math.round(now() - tRes) / 1000 });
		await pause(900);
		await cp.moveTo(dlg.locator('button[type="submit"]'), { fx: 0.45, fy: 0.55 });
		await pause(300);
		await cp.click(60);
		tGo = now();
		await dlg.waitFor({ state: "detached", timeout: 30_000 }).catch(() => warn("the welcome form after Resume stayed"));
	} else warn("no welcome form after Resume");
	await waitFor(async () => (await lastNum()) > before, { timeout: 120_000, every: 200, what: "the counter after resume" });
	const tNext = now();
	measured("resume", { s: Math.round(tNext - tRes) / 1000, before, after: await lastNum() });
	lapse(tGo + 1500, tNext - 1200, "Resume", { dur: 1.5 });
	const l2 = await say(lineId(id, 2), { atLeast: tNext + 300 });
	await pointAt(nt.n, String(before + 1), { dx: 10 });
	await pause(1500);
	await termFocus(nt.n);
	await P().keyboard.press("Control+C");
	await pause(500);
	const cw = (await terms()).find((t) => t.name === "codewhale");
	if (cw) await cp.moveTo(P().locator(`#term-tab-${cw.n}`), { fx: 0.5, fy: 1.0, dy: 8 });
	await until(l2.end + 200);
	const l3 = await say(lineId(id, 3));
	await until(l3.end + 300);
}
async function termShows(n, re, since = 0, timeout = 60_000, page = P()) {
	return waitFor(async () => (re.test((await termText(page, n)).slice(since)) ? now() : 0), { timeout, every: 150, what: `terminal ${n}: ${re}` });
}

// ---------------------------------------------------------------- s04 Take the work out

let EXPORT = null;
async function s04() {
	const id = S.s04;
	await until(voiceFree + 200);
	scene(id);
	const n = T.counter;
	await termFocus(n);
	const l0 = await sayThen(lineId(id, 0), { lead: 600 });
	await cmd(n, "echo 'Home note 17' > ~/course-note && echo 'Disk note 42' | sudo tee /data/disk-note");
	const r = await cmd(n, "cat ~/course-note /data/disk-note");
	if (!/Home note 17/.test(r.output) || !/Disk note 42/.test(r.output)) warn(`notes: ${r.output}`);
	await until(l0.end + 100);
	const l1 = await say(lineId(id, 1), { atLeast: r.tOut + 300 });
	await pointAt(n, "Disk note 42");
	await until(l1.end + 200);
	// Action 2: Storage: Export, the download.
	const l2 = await sayThen(lineId(id, 2), { lead: 900 });
	await settings("Storage");
	let d = null;
	P().waitForEvent("download", { timeout: 900_000 }).then((x) => { d = x; }, () => {});
	// The button of the Settings window (the page has hidden twins of its controls: rehearsal 13
	// waited 20 min for a download that never started).
	const exp = P().locator(css("app-settings")).locator("#data-export").first();
	await reveal(exp);
	await cp.clickOn(exp, { fx: 0.5, fy: 0.5 });
	const tEx = now();
	const toastSays = (re) => P().evaluate((src) => new RegExp(src).test(document.querySelector("#toast")?.innerText ?? "") || [...document.querySelectorAll("[role=status],[role=alert]")].some((e) => new RegExp(src).test(e.innerText)), re.source).catch(() => false);
	if (!(await waitFor(() => toastSays(/Exporting|Saved kwdata/), { timeout: 10_000, every: 200, what: "the export toast" }).then(() => true, () => false))) {
		warn("no export toast: Export clicked again");
		try { execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "x11grab", "-video_size", `${R.W}x${R.H}`, "-i", `:${D.student}`, "-frames:v", "1", join(OUT, "export-click.png")]); } catch {}
		await exp.click({ timeout: 5000 }).catch((e) => warn(`export click: ${e.message}`));
	}
	const dir = join(R.SCRATCH, "chrome", "lena", "home", "Downloads");
	const inDir = () => (existsSync(dir) ? readdirSync(dir).map((f) => join(dir, f)).filter((f) => /kwsparse\.gz$/.test(f)).sort().at(-1) ?? null : null);
	let file = null;
	await waitFor(async () => {
		if (d) { const to = join(OUT, "export.kwsparse.gz"); if (await d.saveAs(to).then(() => true, () => false)) { file = to; return true; } }
		file = inDir();
		return !!(file && statSync(file).size > 0);
	}, { timeout: 900_000, every: 500, what: "the export file" });
	const tDone = now();
	EXPORT = file;
	measured("export", { s: Math.round(tDone - tEx) / 1000, bytes: statSync(file).size, name: file.split("/").at(-1) });
	lapse(tEx + 1500, tDone - 1000, "Disk export", { dur: 1.5 });
	await pause(1500);
	shoot("s04-download");
	await until(l2.end + 200);
	const l3 = await say(lineId(id, 3));
	await until(l3.end + 300);
}

// ---------------------------------------------------------------- s05 Move to a second computer

let first = null, firstP = null;
async function s05() {
	const id = S.s05;
	await until(voiceFree + 200);
	scene(id);
	first = cur; firstP = cp;
	overlay("first", now(), now() + 2500);
	// The library: a second, clean profile on Lena's display; the seat dialog first.
	const lib = await R.startChrome("lena2", D.student, 9344, { fresh: true, fontSize: L.FONT_SIZE + 1, noInstall: true, url: "about:blank" });
	const lp2 = new R.Pointer(D.student, lib.page, rand);
	await R.closeFlagBar(lib, lp2);
	await lib.context.addInitScript({ content: INIT(true) });
	cur = lib; cp = lp2;
	const tLib = now();
	await lib.page.goto(LAB, { waitUntil: "domcontentloaded", timeout: 60_000 });
	const seat = lib.page.locator("dialog.kw-welcome:has(#kw-seat-title)");
	const dlg = lib.page.locator("dialog.kw-welcome:has(#kw-welcome-title)");
	await seat.or(dlg).first().waitFor({ state: "visible", timeout: 120_000 });
	take.pointerOriginLib = await lp2.calibrate();
	cut(tLib, now());
	const oLib = now();
	if (!FAST) mark({ type: "plate", plate: "demo", dur: 2.4 });
	const l0 = await sayThen(lineId(id, 0), { lead: 2600 });
	if (await seat.isVisible()) {
		// The line with the other window's time (take 1: a dd/li/td locator matched nothing, and
		// moveTo's 60 s wait for it froze the dialog on screen).
		const since = seat.getByText(/since \d{1,2}:\d{2}/).first();
		if (await since.count()) await lp2.moveTo(since, { fx: 0.5, fy: 0.6 }).catch(() => {});
		else warn("seat dialog: no time line to point at");
		measured("seat", (await seat.innerText()).slice(0, 400));
	} else warn("no seat dialog in the library");
	await until(l0.end + 200);
	const l1 = await sayThen(lineId(id, 1), { lead: 1200 });
	if (await seat.isVisible()) await lp2.clickOn(seat.getByRole("button", { name: "Use this window" }), { fx: 0.5, fy: 0.5 });
	// The first window saves and ends: cut to it, then back.
	await first.page.bringToFront();
	await pause(300);
	overlay("first", now(), now() + 3500);
	await first.page.waitForURL(/ended/, { timeout: 60_000 }).catch(() => warn("the first window did not end"));
	await pause(2200);
	shoot("s05-ended");
	await lib.page.bringToFront();
	await dlg.waitFor({ state: "visible", timeout: 60_000 });
	overlay("library", now(), now() + 3000);
	await until(l1.end + 200);
	const sel = dlg.locator('select[name="practice"]');
	if ((await sel.inputValue()) !== L.WORKSHOP) { await lp2.clickOn(sel); await sel.selectOption({ label: L.WORKSHOP }).catch(() => sel.selectOption(L.WORKSHOP)); esc(); }
	await lp2.moveTo(dlg.locator('button[type="submit"]'), { fx: 0.45, fy: 0.55 });
	await pause(400);
	await lp2.click(60);
	const tStart = now();
	const l2 = await say(lineId(id, 2), { atLeast: tStart + 1500 });
	await L.waitForPrompt(lib.page, { n: 0, timeout: 900_000 });
	await lib.page.waitForFunction(() => window.KW.windows.list().some((t) => t.name === "codewhale"), null, { timeout: 600_000 }).catch(() => warn("no codewhale in the library"));
	await waitFor(async () => /WireGuard ·(?! joining)/.test(await lib.page.locator("#tb-net").getAttribute("title").catch(() => "") ?? "") || !!(await node(LENA.email)), { timeout: 180_000, every: 1000, what: "the library's node" }).catch(() => {});
	await sleep(1500);
	await lib.page.evaluate(() => window.KW.windows.select(0));
	await L.placeTerminal(lib.page, { x: 230, y: 8, w: 1040, h: 470 });
	const tReady = now();
	measured("libraryBoot", { s: Math.round(tReady - tStart) / 1000 });
	lapse(l2.end + 500, tReady - 1000, "First boot on this computer", { dur: 2.5 });
	await park();
	await pause(1200);
	// Action 2: Network: the same name and address; the empty home.
	const l3 = await sayThen(lineId(id, 3), { lead: 900 });
	await applet("#tb-net");
	const nm = P().locator("#tb-net-panel").getByText(NET.ipv4 ?? NET.name ?? "100.", { exact: false }).first();
	await cp.moveTo(nm, { fx: 1.0, fy: 0.6, dx: 12 }).catch(() => {});
	measured("libraryPanel", (await P().locator("#tb-net-panel").innerText().catch(() => "")).slice(0, 600));
	await until(l3.end - 600);
	esc();
	await termFocus(0);
	await cmd(0, "ll ~");
	const rl = await cmd(0, "ls ~/field-guide/index.html");
	const l4 = await say(lineId(id, 4), { atLeast: rl.tOut + 300 });
	await pointAt(0, "No such file or directory");
	await until(l4.end + 300);
	// Action 3: Import: the warning, the file (the rig answers the chooser), the restart.
	const l5 = await sayThen(lineId(id, 5), { lead: 900 });
	await settings("Storage");
	const fc = lib.page.waitForEvent("filechooser", { timeout: 30_000 }).catch(() => null);
	const imp = lib.page.locator(css("app-settings")).locator("#data-import").first();
	await reveal(imp, lib.page, cp, D.student);
	await cp.clickOn(imp, { fx: 0.5, fy: 0.5 });
	const ask = lib.page.locator("dialog[open]");
	if (await ask.isVisible({ timeout: 3000 }).catch(() => false)) {
		await pause(2200);
		const go = ask.getByRole("button").filter({ hasText: /Choose|Import|Replace|Continue/ }).first();
		await cp.clickOn(go, { fx: 0.5, fy: 0.5 });
	}
	const chooser = await fc;
	if (!chooser) throw new Error("no file chooser for the import");
	// Playwright sends no file over 50 MB to a browser it reaches by CDP (rehearsal 17: 110 MB):
	// Chrome reads the file itself (DOM.setFileInputFiles, the same machine), then fires change.
	const cdp = await lib.page.context().newCDPSession(lib.page);
	const { result } = await cdp.send("Runtime.evaluate", { expression: `document.querySelector('${css("app-settings")} #data-file') ?? document.querySelector('#data-file')` });
	if (!result?.objectId) throw new Error("no #data-file input for the import");
	await cdp.send("DOM.setFileInputFiles", { files: [EXPORT], objectId: result.objectId });
	await cdp.detach().catch(() => {});
	const tImp = now();
	step("import file", { name: EXPORT.split("/").at(-1) });
	await until(l5.end + 200);
	const l6 = await say(lineId(id, 6));
	await lib.page.waitForFunction(() => !!window.KW?.windows, null, { timeout: 120_000 });
	await passWelcome(lib.page, cp, 30_000);
	await sleep(2000);
	await L.waitForPrompt(lib.page, { n: 0, timeout: 600_000 });
	await lib.page.waitForFunction(() => window.KW?.wm?.get?.("terminal-1"), null, { timeout: 60_000 }).catch(() => {});
	await L.placeTerminal(lib.page, { x: 230, y: 8, w: 1040, h: 470 }).catch(() => {});
	await lib.page.evaluate(() => window.KW.windows.select(0));
	const tBack = now();
	measured("import", { s: Math.round(tBack - tImp) / 1000 });
	lapse(l6.end + 500, tBack - 1000, "Import and restart", { dur: 2 });
	overlay("practice", tBack, tBack + 4000);
	await park();
	// Action 4: the notes and the file; docker start guide.
	await termFocus(0);
	const l7 = await sayThen(lineId(id, 7), { lead: 400 });
	const rc = await cmd(0, "cat ~/course-note /data/disk-note && ls ~/field-guide/index.html");
	if (!/Home note 17/.test(rc.output) || !/Disk note 42/.test(rc.output)) warn(`after import: ${rc.output}`);
	await pointAt(0, "Disk note 42");
	await until(l7.end + 100);
	const l8 = await sayThen(lineId(id, 8), { lead: 300 });
	const sinceD = (await termText(P(), 0)).length;
	await typeText(P(), "docker start guide");
	await P().keyboard.press("Enter");
	const tDs = now();
	const tDsDone = await promptAfter(P(), 0, sinceD, 300_000);
	measured("dockerStart", { s: Math.round(tDsDone - tDs) / 1000, out: (await termText(P(), 0)).slice(sinceD, sinceD + 200) });
	lapse(tDs + 1500, tDsDone - 1000, "Container start", { dur: 1.5 });
	await until(l8.end + 300);
	// Action 5: Daniel's same address, reloaded.
	full("instructor");
	await dp.moveDev(132, 94, 0.6);
	await dp.click();
	await dan.page.waitForLoadState("load").catch(() => {});
	await dan.page.locator("h1").waitFor({ timeout: 30_000 }).catch(() => warn("Daniel's reload shows no heading"));
	measured("danielAfterMove", await dan.page.locator("h1").textContent().catch(() => ""));
	await dp.park(R.W - 40, 760, 0.4);
	const l9 = await say(lineId(id, 9), { atLeast: now() + 500 });
	await until(l9.end + 300);
	full("student");
}

// ---------------------------------------------------------------- s06 When the system breaks

async function s06() {
	const id = S.s06;
	await until(voiceFree + 200);
	scene(id);
	overlay("practice", now(), now() + 3000);
	await termFocus(0);
	const l0 = await sayThen(lineId(id, 0), { lead: 600 });
	await cmd(0, "sudo rm /bin/sh && sync");
	await applet("#tb-status", "#tb-cc");
	await cp.clickOn(P().locator("#tb-reboot"), { fx: 0.5, fy: 0.5 });
	const ask = P().locator("dialog[open]");
	await ask.waitFor({ timeout: 5000 }).catch(() => {});
	await pause(1200);
	await cp.clickOn(ask.getByRole("button", { name: /Reboot/ }).first(), { fx: 0.5, fy: 0.5 }).catch(() => warn("no reboot question"));
	const tRb = now();
	await until(l0.end + 200);
	await passWelcome(P(), cp, 15_000);
	await termShows(0, /SAFE MODE/, 0, 300_000);
	await L.waitForPrompt(P(), { n: 0, timeout: 300_000 });
	const tSafe = now();
	measured("safeBoot", { s: Math.round(tSafe - tRb) / 1000 });
	lapse(tRb + 2500, tSafe - 1200, "Reboot", { dur: 1.5 });
	const l1 = await say(lineId(id, 1), { atLeast: tSafe + 500 });
	await pointAt(0, "SAFE MODE", { dx: 200 });
	await until(l1.end + 300);
	// Action 2: the disk note, the home note missing.
	await termFocus(0);
	const l2 = await sayThen(lineId(id, 2), { lead: 400 });
	const r = await cmd(0, "cat /data/disk-note; cat ~/course-note");
	measured("safeNotes", r.output);
	await until(l2.end + 100);
	const l3 = await say(lineId(id, 3));
	await pointAt(0, "No such file");
	await until(l3.end + 200);
	// Action 3: the repair, Reboot.
	const l4 = await sayThen(lineId(id, 4), { lead: 400 });
	await cmd(0, "sudo rm -f /data/distros/debian/upper/bin/sh /data/distros/debian/upper/usr/bin/sh");
	await applet("#tb-status", "#tb-cc");
	await cp.clickOn(P().locator("#tb-reboot"), { fx: 0.5, fy: 0.5 });
	await ask.waitFor({ timeout: 5000 }).catch(() => {});
	await pause(800);
	await cp.clickOn(ask.getByRole("button", { name: /Reboot/ }).first(), { fx: 0.5, fy: 0.5 }).catch(() => {});
	const tRb2 = now();
	await until(l4.end + 200);
	const l5 = await say(lineId(id, 5));
	await passWelcome(P(), cp, 15_000);
	await sleep(1000);
	await L.waitForPrompt(P(), { n: 0, timeout: 300_000 });
	const tOk = now();
	measured("repairBoot", { s: Math.round(tOk - tRb2) / 1000, safe: /SAFE MODE/.test((await termText(P(), 0)).slice(-3000)) });
	lapse(l5.end + 500, tOk - 1200, "Restart after repair", { dur: 1.5 });
	await until(l5.end + 200);
	// Action 4: both notes.
	await termFocus(0);
	const r2 = await cmd(0, "cat ~/course-note /data/disk-note");
	if (!/Home note 17/.test(r2.output)) warn(`after repair: ${r2.output}`);
	const l6 = await say(lineId(id, 6), { atLeast: r2.tOut + 400 });
	await pointAt(0, "Home note 17");
	await until(l6.end + 300);
}

// ---------------------------------------------------------------- s07 The cloud card, and log out

async function s07() {
	const id = S.s07;
	await until(voiceFree + 200);
	scene(id);
	const tSim = now();
	// The console window away (minimized) first: it lay over the card, and its boot summary
	// ("joining", "connecting…") stayed in view (take 1).
	const twid = await P().evaluate(() => document.querySelector("#term")?.closest('[id^="win-"]')?.id.slice(4) ?? null);
	if (twid) await cp.clickOn(P().locator(`${css(twid)} header`).first().getByRole("button", { name: "Minimize", exact: true }), { fx: 0.5, fy: 0.5 }).catch((e) => warn(`s07 minimize: ${e.message}`));
	await pause(600);
	const l0 = await say(lineId(id, 0), { atLeast: now() + 600 });
	const head = P().locator("#campus-aws .campus-aws-head");
	await cp.clickOn(head, { fx: 0.4, fy: 0.5 });
	await P().locator("#campus-aws .campus-aws-body").waitFor({ timeout: 5000 }).catch(() => {});
	await pause(800);
	// The mock: Lena's lease active (off camera), then her card's own poll.
	const tStep = now();
	execFileSync(join(DEMO, "stack/aws/step.sh"), ["lena-active"], { stdio: "inherit" });
	await waitFor(async () => /left|budget|\$/i.test(await P().locator("#campus-aws").innerText().catch(() => "")), { timeout: 150_000, every: 500, what: "the active lease on the card" });
	const tCard = now();
	measured("cardPoll", { s: Math.round(tCard - tStep) / 1000, card: (await P().locator("#campus-aws").innerText()).slice(0, 600) });
	lapse(l0.end + 300, tCard - 800, "Sandbox lease update", { dur: 1.5 });
	await until(l0.end + 200);
	const l1 = await sayThen(lineId(id, 1), { lead: 400 });
	await cp.moveTo(P().locator("#campus-aws"), { fx: 0.85, fy: 0.3 });
	await until(l1.end + 200);
	const l2 = await sayThen(lineId(id, 2), { lead: 400 });
	await cp.moveTo(P().locator("#campus-aws"), { fx: 0.85, fy: 0.75 });
	await until(l2.end + 200);
	const l3 = await say(lineId(id, 3));
	await until(l3.end + 300);
	// Action 3: Log out, confirm; the signed-out page.
	const l4 = await sayThen(lineId(id, 4), { lead: 900 });
	await cp.clickOn(P().locator("#campus-who"), { fx: 0.4, fy: 0.5 });
	await P().locator("#campus-account").waitFor({ state: "visible", timeout: 10_000 });
	await pause(500);
	await cp.clickOn(P().locator("#campus-logout"), { fx: 0.5, fy: 0.5 });
	const ask = P().locator("dialog[open]");
	if (await ask.isVisible({ timeout: 3000 }).catch(() => false)) {
		await pause(900);
		await cp.clickOn(ask.getByRole("button", { name: /Log out/ }).first(), { fx: 0.5, fy: 0.5 });
	}
	const tOut = now();
	overlay("sim", tSim, tOut + 1500);
	await P().waitForURL((u) => !/\/$/.test(u.pathname) || /ended|signed|logout/.test(u.href), { timeout: 60_000 }).catch(() => {});
	await park();
	await until(l4.end + 200);
	const l5 = await say(lineId(id, 5), { atLeast: now() + 400 });
	await until(l5.end + 1500);
	mark({ type: "end" });
	step("END");
}

// ---------------------------------------------------------------- the take

const SCENES = { [S.s00]: s00, [S.s01]: s01, [S.s02]: s02, [S.s03]: s03, [S.s04]: s04, [S.s05]: s05, [S.s06]: s06, [S.s07]: s07 };
await run({ scenes: SCENES, windows: ["student", "instructor", "aina"], background: [], studentUrl: "about:blank", startStudent, startInstructor, startAina });
