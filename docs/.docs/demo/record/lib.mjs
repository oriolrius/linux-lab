// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Playwright helpers for the Linux Lab demo (local stack: ../stack, README.md there).
// One persona = one browser context with its own fresh profile (its own origin and data
// disk). The video's framing is the default: a viewport of 1280x585 CSS px at device scale
// factor 1.5 (1920x878 device px), terminal font 17 px. Node 24, playwright-core
// (package.json here), the Chromium of ~/.cache/ms-playwright (CHROME_PATH: another one).
// Never uses the user's own browser profile. The browser reaches only localhost and
// 127.0.0.1: every other request fails, and launch() lists it (blockedRequests).
import { chromium } from "playwright-core";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const here = new URL(".", import.meta.url).pathname;
export const personas = JSON.parse(readFileSync(join(here, "../stack/personas.json"), "utf8"));
/** The video's framing (CSS px) and scale. */
export const VIEWPORT = { width: 1280, height: 585 };
export const SCALE = 1.5;
/** The terminal font size of the video (the page's preference kw.font: "auto" or 9 to 24 px). */
export const FONT_SIZE = 17;
/** The workshop Lena chooses in the welcome form (compose.yaml PRACTICES). */
export const WORKSHOP = "Containers";
export const WORK = process.env.LLDEMO_WORK ?? "/var/tmp/linuxlab-demo";
/** The stack's own ports (../stack/compose.yaml): requests to other localhost ports are listed too. */
const STACK_PORTS = new Set(["4750", "4751", "4752", "4753", "4754", "4755", "4759"]);
/** Every request the browsers of this process tried outside the stack: { persona, url } (it failed). */
export const blockedRequests = [];

/** A persona by user name or first name ("lena", "daniel.reyes"...). */
export function persona(name) {
	const all = [personas.instructor, ...personas.students];
	const p = all.find((x) => x.username === name || x.first.toLowerCase() === name.toLowerCase());
	if (!p) throw new Error(`no persona ${name}`);
	return { ...p, url: `http://localhost:${p.port}/`, instructor: p === personas.instructor };
}

/** The newest Chromium in ~/.cache/ms-playwright (CHROME_PATH overrides). */
export function chromePath() {
	if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
	const base = join(homedir(), ".cache/ms-playwright");
	const dirs = readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
	for (const d of dirs) {
		const p = join(base, d, "chrome-linux64/chrome");
		if (existsSync(p)) return p;
	}
	throw new Error("no Chromium in ~/.cache/ms-playwright");
}

// Hosts that the browsers never resolve: the production hosts that a deployment's page or
// its bookmarks name. LLDEMO_BLOCK_HOSTS: patterns of Chrome's --host-resolver-rules,
// separated by commas (the default is an example).
const BLOCK = (process.env.LLDEMO_BLOCK_HOSTS ?? "*.lab.example.com,lab.example.com").split(",").map((h) => h.trim()).filter(Boolean);
// The stack's headscale (the page's tailnet, ../stack proxy.mjs TLS port 4764): reached
// directly (not through the dead proxy), with the demo certificate accepted.
const TAILNET_HOST = "ts.campus.example", TAILNET_PORT = 4764;

/**
 * Starts a persona's browser: a persistent context in WORK/profiles/<username>, or
 * $LLDEMO_PROFILES/<username> (fresh: delete it first, so a student's machine starts
 * clean), en-US.
 * opts: { headless = true, fresh = false, viewport = VIEWPORT, scale = SCALE,
 *         fontSize = FONT_SIZE (kw.font before the page loads; null: leave it),
 *         hideBrand = false, recordVideo: {dir}, slowMo, userAgent (the default says
 *         "HeadlessChrome", which the backoffice shows) }.
 * Outside requests: Chrome sends everything but loopback to a proxy that does not exist
 * (127.0.0.1:9), so they fail; each is logged in blockedRequests (and the returned
 * `blocked`). The one exception: ts.campus.example, the stack's headscale (TAILNET_HOST). The guest's own network goes through Wisp on the server: not affected.
 * Returns { context, page, persona, blocked }.
 */
export async function launch(name, opts = {}) {
	const p = persona(name);
	const dir = join(process.env.LLDEMO_PROFILES ?? join(WORK, "profiles"), p.username);
	if (opts.fresh) rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir, { recursive: true });
	const viewport = opts.viewport ?? VIEWPORT;
	const context = await chromium.launchPersistentContext(dir, {
		executablePath: chromePath(),
		headless: opts.headless ?? true,
		viewport,
		screen: viewport,
		deviceScaleFactor: opts.scale ?? SCALE,
		locale: "en-US",
		timezoneId: "Europe/Madrid",
		colorScheme: "light",
		slowMo: opts.slowMo,
		userAgent: opts.userAgent,
		recordVideo: opts.recordVideo ? { size: viewport, ...opts.recordVideo } : undefined,
		args: [
			"--proxy-server=http://127.0.0.1:9", // nothing listens: only loopback (never proxied) works
			`--host-resolver-rules=${[`MAP ${TAILNET_HOST} 127.0.0.1:${TAILNET_PORT}`, ...BLOCK.map((h) => `MAP ${h} ~NOTFOUND`)].join(", ")}`,
			`--proxy-bypass-list=${TAILNET_HOST}`,
			"--ignore-certificate-errors", // the demo CA (only the stack's own names are reached)
			`--window-size=${viewport.width},${viewport.height}`,
			"--hide-scrollbars",
			// WebRtcHideLocalIpsWithMdns: in WSL, Chrome gathers no WebRTC candidate while it hides
			// the local addresses behind mDNS names (the desktop stream to Kurento, ../stack).
			"--disable-features=Translate,MediaRouter,OptimizationHints,WebRtcHideLocalIpsWithMdns",
			"--disable-background-networking",
			"--disable-component-update",
			"--disable-sync",
			"--no-first-run",
			"--no-default-browser-check",
		],
	});
	const blocked = [];
	context.on("request", (r) => {
		const u = r.url();
		if (/^(data|blob|about|chrome|devtools):/.test(u)) return;
		let url;
		try { url = new URL(u); } catch { return; }
		const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
		if (local && STACK_PORTS.has(url.port)) return;
		if (url.hostname === TAILNET_HOST) return;
		const e = { persona: p.username, url: u, ...(local ? { note: "localhost outside the stack's ports (not blocked)" } : {}) };
		blocked.push(e);
		blockedRequests.push(e);
	});
	const fontSize = opts.fontSize === undefined ? FONT_SIZE : opts.fontSize;
	if (fontSize != null) await context.addInitScript({ content: `try { localStorage.setItem("kw.font", ${JSON.stringify(String(fontSize))}); } catch {}` });
	if (opts.hideBrand) await context.addInitScript({ content: HIDE_BRAND_SCRIPT });
	const page = context.pages()[0] ?? (await context.newPage());
	return { context, page, persona: p, blocked };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export { sleep };

/** ms of human-like pause around `base`. */
const jitter = (base) => Math.max(15, Math.round(base * (0.6 + Math.random() * 0.8)));

/**
 * Types `text` with the keyboard at a human pace (cps: characters per second, about 9),
 * a longer pause after spaces and punctuation. enter: press Enter at the end (default true).
 */
export async function typeHuman(page, text, { cps = 9, enter = true, pauseBefore = 250 } = {}) {
	await sleep(pauseBefore);
	const base = 1000 / cps;
	for (const ch of text) {
		await page.keyboard.type(ch);
		await sleep(jitter(/[ \-|&;>]/.test(ch) ? base * 1.8 : base));
	}
	if (enter) {
		await sleep(jitter(350));
		await page.keyboard.press("Enter");
	}
}

// ---------------------------------------------------------------- student page

/**
 * Terminal n's text (KW.windows.text: history and screen; 0 is the console), without the
 * screen's empty rows at the end, so that offsets into it stay valid as output comes;
 * "" before the boot module runs.
 */
export async function termText(page, n = 0) {
	return page.evaluate((n) => (window.KW?.windows ? window.KW.windows.text(n).replace(/\s+$/, "") : ""), n);
}

/** The terminal the student sees now (KW.windows.list current), else 0. */
export async function currentTerm(page) {
	return page.evaluate(() => window.KW?.windows?.list().find((t) => t.current)?.n ?? 0);
}

/** The shell prompt's last line: Debian's kw-shell prompt ends with "$ " or "# " (or "❯ "). */
const PROMPT_RE = /(\$|#|❯|➜)\s*$/;

/** Waits until terminal n shows the prompt on its last non-empty line (after `since` chars of text, when given). */
export async function waitForPrompt(page, { n, timeout = 600_000, since = 0 } = {}) {
	const t0 = Date.now();
	n ??= await currentTerm(page);
	for (;;) {
		const t = await termText(page, n);
		if (t.length < since) since = 0; // the text shrank (clear, Ctrl-L): look at all of it
		const lines = t.slice(since).split("\n").map((l) => l.replace(/\s+$/, "")).filter(Boolean);
		if (lines.length && PROMPT_RE.test(lines.at(-1))) return Date.now() - t0;
		if (Date.now() - t0 > timeout) throw new Error(`no prompt in terminal ${n} after ${timeout} ms; last: ${lines.slice(-3).join(" | ")}`);
		await sleep(250);
	}
}

/** Waits until terminal n's text (after `since` chars) matches `re` (a RegExp or a string). Returns the ms waited. */
export async function waitForText(page, re, { n, timeout = 300_000, since = 0 } = {}) {
	const t0 = Date.now();
	n ??= await currentTerm(page);
	const rx = typeof re === "string" ? new RegExp(re.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) : re;
	for (;;) {
		const t = (await termText(page, n)).slice(since);
		if (rx.test(t)) return Date.now() - t0;
		if (Date.now() - t0 > timeout) throw new Error(`no ${rx} in terminal ${n} after ${timeout} ms`);
		await sleep(200);
	}
}

/**
 * Types a command in the current terminal (human pace), presses Enter and waits for the
 * next prompt. Returns { ms (Enter to prompt), output (the text the command added) }.
 */
export async function run(page, cmd, { n, timeout = 600_000, cps } = {}) {
	n ??= await currentTerm(page);
	await typeHuman(page, cmd, { cps, enter: false });
	const since = (await termText(page, n)).length;
	await page.keyboard.press("Enter");
	const t0 = Date.now();
	await sleep(300);
	await waitForPrompt(page, { n, timeout, since });
	const ms = Date.now() - t0;
	const output = (await termText(page, n)).slice(since);
	return { ms, output };
}

/**
 * Opens the student's page and passes the welcome form: waits for the dialog
 * (dialog.kw-welcome), chooses the workshop and clicks Start. Returns the ms from
 * navigation to the form. The machine boots meanwhile.
 */
export async function openLab(page, url, { practice = WORKSHOP, pauseOnForm = 0, onForm } = {}) {
	const t0 = Date.now();
	await page.goto(url, { waitUntil: "domcontentloaded" });
	// The session dialog (seat.ts) comes first when the student's session is still held
	// by a window closed less than 90 s ago: take it over.
	const seat = page.locator("dialog.kw-welcome:has(#kw-seat-title)");
	const dlg = page.locator("dialog.kw-welcome:has(#kw-welcome-title)");
	await seat.or(dlg).first().waitFor({ state: "visible", timeout: 120_000 });
	if (await seat.isVisible()) {
		await seat.getByRole("button", { name: "Use this window" }).click();
		await dlg.waitFor({ state: "visible", timeout: 60_000 });
	}
	const formMs = Date.now() - t0;
	if (pauseOnForm) await sleep(pauseOnForm);
	if (onForm) await onForm(dlg);
	await dlg.locator('select[name="practice"]').selectOption(practice);
	await sleep(400);
	await dlg.locator('button[type="submit"]').click();
	await dlg.waitFor({ state: "detached", timeout: 30_000 });
	return formMs;
}

/** Waits until the console's shell prompt shows and the terminal has the focus. Returns ms. */
export async function waitForLab(page, { timeout = 900_000 } = {}) {
	const t0 = Date.now();
	await page.waitForFunction(() => !!window.KW?.windows, null, { timeout });
	const n = await currentTerm(page);
	await waitForPrompt(page, { n, timeout });
	return Date.now() - t0;
}

/**
 * Opens a terminal tab (a login shell over vsock, no boot banner and no kernel messages,
 * unlike the console) in the Terminal window and waits for its prompt. via "plus": a
 * visible click on the tab strip's "+" (tab "tty N"; the video's way), "keys": Ctrl-A n
 * (tab "tty N"), "api": KW.windows.open (nothing on screen but the new tab; name labels
 * the tab). N is the lowest free number: after tty 1 ends, the next tab is tty 1 again.
 * Returns the terminal's number.
 */
export async function openLabTerminal(page, { name = "lab", via = "api" } = {}) {
	let n;
	if (via === "keys" || via === "plus") {
		const before = await page.evaluate(() => window.KW.windows.list().map((t) => t.n));
		if (via === "plus") {
			// The "+" at the end of the Terminal window's tab strip (#term-tab-new): a new tab at
			// once, no name prompt, named "tty N" like Ctrl-A n. Right click or hold: a new window.
			const plus = page.locator("#term-tab-new");
			await plus.hover();
			await sleep(jitter(500));
			await plus.click();
		} else await prefix(page, "n");
		await page.waitForFunction((b) => window.KW.windows.list().some((t) => !b.includes(t.n) && t.state === "open"), before, { timeout: 60_000 });
		n = await page.evaluate((b) => window.KW.windows.list().find((t) => !b.includes(t.n)).n, before);
	} else {
		n = await page.evaluate((name) => window.KW.windows.open({ name, select: true }).then((t) => t.n), name);
	}
	await waitForPrompt(page, { n, timeout: 60_000 });
	await page.evaluate((n) => window.KW.windows.select(n), n);
	return n;
}

/** Clicks into the current terminal so that it has the keyboard focus. */
export async function focusTerminal(page) {
	const n = await currentTerm(page);
	await page.evaluate((n) => window.KW.windows.select(n), n);
}

/** The page's prefix key (Ctrl-A on Linux and Windows), then `key`. */
export async function prefix(page, key) {
	await page.keyboard.press("Control+a");
	await sleep(jitter(250));
	await page.keyboard.press(key);
}

/** The Terminal window's WM id (termtabs.ts CONSOLE_WIN). */
export const TERMINAL_WIN = "terminal-1";

/**
 * Places the Terminal window (default: nearly the whole workspace, 6 px margins). The page
 * keeps no window geometry (nothing in localStorage, the session keeps only the tabs): set
 * it after each load, here through the window manager (KW.wm.resize), or by a drag of the
 * title bar and the edges. The workspace is the viewport less the top bar (40 px) and the
 * Dock (60 px): 1280x485 at the video's viewport. Measured (2026-12-11) at 1280x585, font
 * 17: default window 947x438 = 99x19 terminal; 1268x473 = 134x21; maximized = 135x25;
 * font 18 at 1268 px = 126 columns. Returns { x, y, w, h }.
 */
export async function placeTerminal(page, g = null) {
	return page.evaluate(([id, g]) => {
		const ws = document.querySelector("#workspace").getBoundingClientRect();
		const geom = g ?? { x: 6, y: 6, w: Math.round(ws.width) - 12, h: Math.round(ws.height) - 12 };
		window.KW.wm.resize(id, geom);
		const w = window.KW.wm.get(id);
		return { x: w.x, y: w.y, w: w.w, h: w.h };
	}, [TERMINAL_WIN, g]);
}

/**
 * Opens the Browser window with the mouse: the top bar's Ports applet (#tb-ports, shown
 * only while a guest server listens; about 5 s after it starts) lists the port; its
 * "Open" (#tb-ports-open-<port>) opens the Browser window on http://localhost:<port>/.
 * After that, the Dock has a Browser tile (#dock-preview). The app grid has no Browser.
 * Returns the window's iframe (a FrameLocator).
 */
export async function openBrowserFromPorts(page, { port = 8080, timeout = 60_000 } = {}) {
	const applet = page.locator("#tb-ports");
	await applet.waitFor({ state: "visible", timeout });
	await applet.hover();
	await sleep(jitter(500));
	await applet.click();
	const open = page.locator(`#tb-ports-open-${port}`);
	await open.waitFor({ state: "visible", timeout });
	await sleep(jitter(700));
	await open.hover();
	await sleep(jitter(400));
	await open.click();
	await page.locator("iframe[data-kw-preview]").waitFor({ state: "visible", timeout });
	return page.frameLocator("iframe[data-kw-preview]");
}

/**
 * Opens the lab's Browser window (guest preview, Ctrl-A p) and goes to
 * http://localhost:<port><path> inside the student's machine. Returns the window's
 * iframe (a FrameLocator).
 */
export async function openBrowserWindow(page, { port = 8080, path = "/" } = {}) {
	await page.evaluate((port) => localStorage.setItem("kw.previewPort", String(port)), port);
	await prefix(page, "p");
	const frame = page.frameLocator("iframe[data-kw-preview]");
	await page.locator("iframe[data-kw-preview]").waitFor({ state: "visible", timeout: 60_000 });
	if (path !== "/") await page.evaluate(({ port, path }) => window.KW.preview.open(`${port}${path}`), { port, path });
	return frame;
}

// ---------------------------------------------------------------- backoffice

/**
 * Opens the backoffice's Live overview (hash #/, h1 "Live overview") and waits until
 * `online` students show in "Online students" (default 1). Returns the count.
 */
export async function openOverview(page, base = persona("daniel").url, { online = 1, timeout = 120_000 } = {}) {
	if (!page.url().startsWith(base)) await page.goto(`${base}#/`, { waitUntil: "domcontentloaded" });
	else await page.evaluate(() => { location.hash = "#/"; });
	await page.getByRole("heading", { level: 1, name: "Live overview" }).waitFor({ timeout: 30_000 });
	const count = page.locator("h2:has-text('Online students') .count");
	await page.waitForFunction((n) => Number(document.querySelector("h2 .count")?.textContent ?? 0) >= n, online, { timeout });
	return Number(await count.textContent());
}

/** The overview's row of a student (by email). */
export const studentRow = (page, email) => page.locator("tbody tr", { has: page.locator(`small.cell-meta:text-is("${email}")`) });

/**
 * In the overview, opens a student's live terminal (default the console: the button
 * "Console" in "Watch live"; term: a number for a terminal tab). The player is a
 * dialog (.terminal-dialog, hash #/?watch=<stream id>). Returns the stream id.
 */
export async function openLiveTerminal(page, email, { term = 0, timeout = 60_000 } = {}) {
	const row = studentRow(page, email);
	const btn = row.locator("button.watch-btn", { hasText: term === 0 ? "Console" : String(term) }).first();
	await btn.waitFor({ timeout });
	await btn.hover();
	await sleep(400);
	await btn.click();
	await page.locator("dialog.terminal-dialog[open]").waitFor({ timeout: 15_000 });
	await page.locator("dialog.terminal-dialog .screen .ap-term, dialog.terminal-dialog .screen pre, dialog.terminal-dialog .screen .ap-wrapper").first().waitFor({ timeout: 30_000 });
	return Number(new URLSearchParams(page.url().split("?")[1] ?? "").get("watch"));
}

/** In the player, clicks "Take control" and waits for "Release control". */
export async function takeControl(page) {
	const dlg = page.locator("dialog.terminal-dialog[open]");
	await dlg.getByRole("button", { name: "Take control" }).click();
	await dlg.getByRole("button", { name: "Release control" }).waitFor({ timeout: 20_000 });
	await dlg.locator(".screen").focus();
}

/** In the player with control: types `text` into the student's terminal (human pace), then Enter. */
export async function typeInControl(page, text, opts = {}) {
	await page.locator("dialog.terminal-dialog[open] .screen").focus();
	await typeHuman(page, text, opts);
}

/** In the player: clicks "Release control" and waits for "Take control". */
export async function releaseControl(page) {
	const dlg = page.locator("dialog.terminal-dialog[open]");
	await dlg.getByRole("button", { name: "Release control" }).click();
	await dlg.getByRole("button", { name: "Take control" }).waitFor({ timeout: 10_000 });
}

/** Closes the player (button "Close"). */
export async function closePlayer(page) {
	await page.locator("dialog.terminal-dialog[open]").getByRole("button", { name: "Close", exact: true }).click();
	await page.locator("dialog.terminal-dialog[open]").waitFor({ state: "detached", timeout: 10_000 }).catch(() => {});
}

/** The player's screen text (asciinema player). */
export async function playerText(page) {
	return page.locator("dialog.terminal-dialog[open] .screen").innerText();
}

/** Opens a student's page (hash #/students/<email>, h1 the student's name). */
export async function openStudentPage(page, email, base = persona("daniel").url) {
	if (!page.url().startsWith(base)) await page.goto(`${base}#/students/${encodeURIComponent(email)}`, { waitUntil: "domcontentloaded" });
	else await page.evaluate((h) => { location.hash = h; }, `#/students/${encodeURIComponent(email)}`);
	await page.locator(".profile-facts").waitFor({ timeout: 30_000 });
	await page.evaluate(() => scrollTo(0, 0));
}

/**
 * On a student's page, plays a recording: a button "Play recording · <duration>" of the
 * sessions list, newest first (index 0); name: only the sessions of the terminal with that
 * name ("Console", or a tab's name such as "lab"). Waits (the page reloads its list) until
 * one exists: a stream's recording exists once that stream ended (measured 2026-12-11:
 * 2.5 to 6.6 s after `exit` or the tab's close button). Tab names come back (tty 1 again):
 * more = recordingCount() before the stream ended waits for a new one. Only the newest
 * workshop's group is open on the page. Starts the playback (it plays at once).
 * Returns the recording id (hash ?rec=<id>).
 */
export async function playRecording(page, { name, index = 0, more = 0, timeout = 120_000 } = {}) {
	const btns = recordingButtons(page, name);
	const t0 = Date.now();
	while ((await btns.count()) <= more) {
		if (Date.now() - t0 > timeout) throw new Error("no recording on the student's page");
		await sleep(2000);
	}
	const n = await btns.count();
	const btn = btns.nth(index < 0 ? n + index : index);
	await btn.scrollIntoViewIfNeeded();
	await btn.hover();
	await sleep(400);
	await btn.click();
	const dlg = page.locator("dialog.terminal-dialog[open]");
	await dlg.waitFor({ timeout: 15_000 });
	// asciinema-player: start the playback when it waits for a click.
	const start = dlg.locator(".ap-overlay-start, .ap-play-button").first();
	if (await start.isVisible().catch(() => false)) await start.click();
	return Number(new URLSearchParams(page.url().split("?")[1] ?? "").get("rec"));
}

const recordingButtons = (page, name) =>
	(name ? page.locator("li", { has: page.locator(`strong:text-is("${name}")`) }) : page.locator("main")).getByRole("button", { name: /^Play recording/ });

/** On a student's page: how many "Play recording" buttons there are (of the terminal `name`). */
export const recordingCount = (page, name) => recordingButtons(page, name).count();

/**
 * In the recording player (asciinema-player): jumps to `fraction` (0 to 1) of the
 * recording with a visible click on the progress bar. The keyboard works too once the
 * player's .ap-wrapper has the focus (a click on the picture does not give it): 0-9 jump
 * to 0-90 %, ArrowLeft/ArrowRight 5 s back/on, Space pause. Returns the elapsed time shown.
 */
export async function seekRecording(page, fraction) {
	const dlg = page.locator("dialog.terminal-dialog[open]");
	const bar = dlg.locator(".ap-progressbar").first();
	const bb = await bar.boundingBox();
	await page.mouse.move(bb.x + bb.width * fraction, bb.y + bb.height / 2, { steps: 12 });
	await sleep(jitter(300));
	await page.mouse.click(bb.x + bb.width * fraction, bb.y + bb.height / 2);
	await sleep(500);
	return dlg.locator(".ap-time-elapsed").innerText();
}

// ---------------------------------------------------------------- brand

// A deployment builds the page and the backoffice with its brand pack (KW_BRAND, BRAND_DIR):
// a logo, a wallpaper, fonts and names. A pack can hold a customer's logo, a photo of its
// campus and licensed fonts: they are for that customer's own workshops only.
// For a product video, launch(..., { hideBrand: true }) injects this CSS into every
// page of the context: no logo, a plain navy gradient instead of the photo, Geist (OFL,
// the docs site's font) for the interface text, no link to a server with a real host name
// (the asciinema server, Grafana, the media server's page, the sandbox portal), and the
// backoffice's Docs link to the stack's docs site (https://docs.campus.example). Every
// student page needs it before it streams: the live desktop and the clips paint the page. Geist comes from docs/node_modules (pnpm install in docs/) as
// a data URL: no outside request. The terminals keep their own font (VictorMono Nerd Font
// Mono). Nothing else changes (no product code, no build). The console's banner "Linux Lab"
// is terminal text. The public brand pack ("Linux Lab") has nothing to hide: the rules then
// change the font and the wallpaper only.
const GEIST_FILE = join(here, "../../../node_modules/.pnpm/node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2");
const GEIST_URL = existsSync(GEIST_FILE) ? `data:font/woff2;base64,${readFileSync(GEIST_FILE).toString("base64")}` : null;
if (!GEIST_URL) console.warn(`lib.mjs: no ${GEIST_FILE} (run pnpm install in docs/): the system sans-serif replaces Geist`);
// Its own family name: the student page ships "Geist Variable" too (subsets), and one name
// for one face lets a check (document.fonts.check('16px "LL Geist"')) mean something.
const SANS = '"LL Geist", "Geist Variable", "Liberation Sans", Arial, system-ui, sans-serif';
const GEIST_FACE = GEIST_URL ? `@font-face { font-family: "LL Geist"; font-style: normal; font-display: block; font-weight: 100 900; src: url(${GEIST_URL}) format("woff2"); }` : "";
export const HIDE_BRAND_CSS = `
${GEIST_FACE}
/* student page (the campus desktop theme) */
:root[data-desktop="campus"] { --font-sans: ${SANS} !important; }
:root[data-desktop="campus"] .campus-logo { display: none !important; }
:root[data-desktop="campus"] { --c-brand-w: 150px !important; }
:root[data-desktop="campus"] #campus-brand .campus-product { border-left: 0 !important; padding-left: 0 !important; }
:root[data-desktop="campus"] #campus-mark strong { font-family: ${SANS} !important; }
/* the welcome and session dialogs (welcome.ts, seat.ts) set system-ui of their own */
dialog.kw-welcome { font-family: ${SANS} !important; }
:root[data-desktop="campus"] #app, :root[data-desktop="campus"] .wallpaper > .wp-default {
  background: radial-gradient(1200px 700px at 78% 30%, rgb(59 130 246 / 18%), transparent 70%),
    linear-gradient(160deg, #1d1f73 0%, #151652 50%, #0b0c33 100%) !important;
}
/* the Default wallpaper's thumbnail in Settings, Desktop (the theme draws the campus in it) */
:root[data-desktop="campus"] button[aria-label="Default"] > span:first-child {
  background: radial-gradient(60px 40px at 78% 30%, rgb(59 130 246 / 18%), transparent 70%),
    linear-gradient(160deg, #1d1f73 0%, #151652 50%, #0b0c33 100%) !important;
}
/* backoffice */
.masthead .brand-logo { display: none !important; }
.masthead .brand-product { border-left: 0 !important; padding-left: 0 !important; margin-left: 0 !important; }
.overview-head::after { background: linear-gradient(135deg, #1d1f73, #3b82f6) !important; }
/* links to servers with a real host name: the asciinema server's admin (nav), Grafana and
   the media server's page (Kurento), the sandbox portal (AWS) go; the links to a student's
   asciinema account and streams stay as plain text (no hover address) */
.primary-nav a[aria-label^="asciinema"], .page-heading .links a[target="_blank"], .session-actions a[target="_blank"] { display: none !important; }
a[href*="localhost:4759"] { pointer-events: none !important; color: inherit !important; text-decoration: none !important; }
a[href*="localhost:4759"] > span[aria-hidden="true"] { display: none !important; }
/* the sandbox card on the student's desktop: its links go to the portal */
#campus-aws .campus-aws-link { display: none !important; }
body:has(.masthead), body:has(.masthead) h1, body:has(.masthead) h2, body:has(.masthead) h3,
body:has(.masthead) button, body:has(.masthead) input, body:has(.masthead) textarea, body:has(.masthead) select { font-family: ${SANS} !important; }
/* the numbers and tiles that name the brand's font themselves (style.css .num, Dashboard.vue) */
body:has(.masthead) .num, body:has(.masthead) .metrics dd, body:has(.masthead) .workshop-tile strong { font-family: ${SANS} !important; }
`;
/** The tab title's brand words: LLDEMO_BRAND_WORDS, a comma list (the names of the page's brand; default none). */
const BRAND_WORDS = (process.env.LLDEMO_BRAND_WORDS ?? "").split(",").map((w) => w.trim()).filter(Boolean);
/** Each brand word with the space after it (a RegExp source), or null. */
const BRAND_RE = BRAND_WORDS.length ? `(?:${BRAND_WORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")}) ` : null;
/** A host name in parentheses, with the space before it (a RegExp source). */
const HOST_RE = " \\((?:[a-z0-9-]+\\.)+[a-z]{2,}(?::\\d+)?\\)";
/** The stack's docs site (rig.mjs HOSTS.docs). */
const DOCS_SITE = "https://docs.campus.example";
/**
 * Init script: adds HIDE_BRAND_CSS as the last style of the document, and keeps the tab title
 * without the brand words (a deployment's backoffice has its brand in the title).
 */
export const HIDE_BRAND_SCRIPT = `(() => {
  const css = ${JSON.stringify(HIDE_BRAND_CSS)};
  const brand = ${JSON.stringify(BRAND_RE)};
  const host = new RegExp(${JSON.stringify(HOST_RE)}, "i");
  const docs = ${JSON.stringify(DOCS_SITE)};
  const add = () => {
    const root = document.head || document.documentElement;
    if (!root) return false;
    let s = document.getElementById("lldemo-hide-brand");
    if (!s) { s = document.createElement("style"); s.id = "lldemo-hide-brand"; s.textContent = css; }
    root.append(s);
    return true;
  };
  // The backoffice's Docs link (App.vue: the brand pack's docsUrl) goes to the stack's docs
  // site, whatever its host, and the LLM page's intro does not name the gateway's host
  // (Llm.vue: "LiteLLM (<host>)").
  const links = () => {
    for (const a of document.querySelectorAll('.primary-nav a[aria-label^="Docs"]')) {
      if (a.href.startsWith(docs)) continue;
      try { const u = new URL(a.href); a.href = docs + u.pathname + u.search + u.hash; } catch {}
    }
    for (const e of document.querySelectorAll(".page-heading p")) {
      for (const n of e.childNodes) if (n.nodeType === 3 && host.test(n.data)) n.data = n.data.replace(host, "");
    }
  };
  const fix = () => {
    if (document.head && document.head.lastElementChild?.id !== "lldemo-hide-brand") add();
    if (brand && new RegExp(brand).test(document.title)) document.title = document.title.replace(new RegExp(brand, "g"), "");
    links();
  };
  const watchBody = () => { if (document.body) new MutationObserver(links).observe(document.body, { childList: true, subtree: true }); links(); };
  if (document.body) watchBody(); else document.addEventListener("DOMContentLoaded", watchBody);
  let watching = false;
  const watch = () => {
    if (watching || !document.head) return;
    watching = true;
    fix();
    new MutationObserver(fix).observe(document.head, { childList: true, subtree: true, characterData: true });
  };
  // At document start there may be no element yet: wait for the head.
  if (!add() || !document.head) {
    const mo = new MutationObserver(() => { if (document.head) { mo.disconnect(); add(); watch(); } });
    mo.observe(document, { childList: true, subtree: true });
    document.addEventListener("DOMContentLoaded", () => { add(); watch(); });
  } else watch();
})();`;
