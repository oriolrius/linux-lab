// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// The recording rig (README.md here): one Xvfb display per visible browser (1920x1008),
// real Google Chrome on each (headed, private HOME and profile, scale 1.5, HTTPS names of
// the demo CA), driven with Playwright over CDP; a real X pointer moved with xdotool (a
// cursor theme of our own: a 28 px arrow); one ffmpeg that grabs the displays side by side.
import { chromium } from "playwright-core";
import { spawn, execFileSync, execSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync, symlinkSync, readFileSync, openSync, copyFileSync } from "node:fs";
import { join, basename } from "node:path";
import net from "node:net";
import { HIDE_BRAND_SCRIPT, sleep } from "./lib.mjs";

export const WORK = process.env.LLDEMO_WORK ?? "/var/tmp/linuxlab-demo";
export const RIG = join(WORK, "rig");
/**
 * Scratch space in RAM for what a take writes all the time: the Chrome profiles (the
 * students' machines, the image pulls) and the capture file. On this host the disk is
 * almost full, and a take on disk saw an I/O stall of about 18 s (2026-12-11): commands in
 * the guest and the asciinema server stopped together.
 */
export const SCRATCH = process.env.LLDEMO_SCRATCH ?? "/dev/shm/lldemo";
export const SECRETS = process.env.LLDEMO_SECRETS ?? join(WORK, "secrets");
export const CHROME = process.env.CHROME_BIN ?? "/usr/bin/google-chrome";
/** Device px of each display and window; CSS px = device / SCALE. */
export const W = 1920, H = 1008, SCALE = 1.5;
/**
 * The HTTPS names (stack/proxy.mjs TLS_LISTENERS and TLS_STATIC). Each persona's Chrome maps
 * lab.campus.example to that persona's port (Lena 4761, Aina 4762: the same address in the
 * address bar, two people), backoffice.campus.example to Daniel's, docs.campus.example
 * to the docs site and ts.campus.example to headscale (the page's tailnet; port 4764 in
 * its URL too).
 */
export const HOSTS = { lab: { name: "lab.campus.example", port: 4761 }, backoffice: { name: "backoffice.campus.example", port: 4760 },
	docs: { name: "docs.campus.example", port: 4763 }, ts: { name: "ts.campus.example", port: 4764 } };
/**
 * The instructor's tailnet: Daniel's client (../stack ts-daniel) has an HTTP proxy at this
 * port, and his Chrome sends only the names under TAILNET_DOMAIN to it (a PAC rule).
 */
export const TAILNET_DOMAIN = "tn.campus.example";
export const TAILNET_PROXY = 4765;
export const TAILNET_KEYS = ["daniel"];
/**
 * The lab port of each recorded student (proxy.mjs TLS_LISTENERS). lena2: Lena's second
 * clean profile (its own folder SCRATCH/chrome/lena2), the same person and address, for
 * the session move, the import and the safe mode scene.
 */
export const LAB_PORTS = { lena: 4761, lena2: 4761, aina: 4762 };
/**
 * The one outside host that a recorded browser may reach (scope W1): the product's public
 * docs site, in Lena's Web window (her page frames it after the backoffice's check). Every
 * other host name that is not the stack's is "not found".
 */
export const PUBLIC_HOSTS = { lena: ["linuxlab.oriolrius.me"], lena2: ["linuxlab.oriolrius.me"] };
export const now = () => performance.timeOrigin + performance.now();

const here = new URL(".", import.meta.url).pathname;
const children = [];
/** Kills every process this module started (Chrome, Xvfb, ffmpeg). */
export function killAll() {
	for (const c of children.reverse()) { try { process.kill(-c.pid, "SIGKILL"); } catch {} try { c.kill("SIGKILL"); } catch {} }
	children.length = 0;
}
process.on("exit", killAll);

function bg(cmd, args, opts = {}) {
	const c = spawn(cmd, args, { detached: true, stdio: opts.stdio ?? "ignore", env: opts.env ?? process.env });
	children.push(c);
	return c;
}

/** True when nothing listens on 127.0.0.1:port. */
export function portFree(port) {
	return new Promise((ok) => {
		const s = net.connect(port, "127.0.0.1");
		s.once("connect", () => { s.destroy(); ok(false); });
		s.once("error", () => ok(true));
	});
}

// ---------------------------------------------------------------- cursor and fonts

/** The cursor theme "lldemo" in RIG/icons: one arrow (28 px tall at size 32) for every cursor name. */
export function makeCursorTheme() {
	const dir = join(RIG, "icons/lldemo/cursors");
	if (existsSync(join(dir, "left_ptr"))) return join(RIG, "icons");
	const src = join(RIG, "cursor-src");
	mkdirSync(src, { recursive: true });
	mkdirSync(dir, { recursive: true });
	const pts = ["0 0", "0 0.86", "0.21 0.67", "0.35 0.98", "0.48 0.93", "0.35 0.63", "0.62 0.62"];
	for (const [s, h, o] of [[32, 28, 2], [48, 42, 3]]) {
		const poly = pts.map((p) => p.split(" ").map((v) => Math.round((o + Number(v) * h) * 8)).join(",")).join(" ");
		execFileSync("convert", ["-size", `${s * 8}x${s * 8}`, "xc:none", "-fill", "black", "-stroke", "white", "-strokewidth", String((h * 8) / 14),
			"-draw", `stroke-linejoin round polygon ${poly}`, "-filter", "Lanczos", "-resize", `${s}x${s}`, join(src, `arrow${s}.png`)]);
	}
	writeFileSync(join(src, "arrow.cfg"), "32 2 2 arrow32.png\n48 3 3 arrow48.png\n");
	execFileSync("xcursorgen", ["arrow.cfg", join(dir, "default")], { cwd: src });
	const names = ["left_ptr", "arrow", "top_left_arrow", "left_arrow", "pointer", "hand", "hand1", "hand2", "pointing_hand", "text", "xterm", "ibeam",
		"vertical-text", "crosshair", "cross", "help", "question_arrow", "wait", "watch", "progress", "left_ptr_watch", "half-busy", "move", "fleur", "all-scroll",
		"grab", "grabbing", "openhand", "closedhand", "dnd-move", "dnd-none", "copy", "alias", "context-menu", "cell", "plus", "not-allowed", "no-drop",
		"crossed_circle", "forbidden", "col-resize", "row-resize", "sb_h_double_arrow", "sb_v_double_arrow", "ew-resize", "ns-resize", "nesw-resize",
		"nwse-resize", "e-resize", "w-resize", "n-resize", "s-resize", "ne-resize", "nw-resize", "se-resize", "sw-resize", "size_hor", "size_ver",
		"size_bdiag", "size_fdiag", "right_side", "left_side", "top_side", "bottom_side", "top_right_corner", "top_left_corner", "bottom_right_corner",
		"bottom_left_corner", "zoom-in", "zoom-out", "X_cursor", "right_ptr", "center_ptr", "sb_left_arrow", "sb_right_arrow", "sb_up_arrow", "sb_down_arrow"];
	for (const n of names) symlinkSync("default", join(dir, n));
	writeFileSync(join(RIG, "icons/lldemo/index.theme"), "[Icon Theme]\nName=lldemo\n");
	return join(RIG, "icons");
}

/** The Nerd Font symbols font: the last family of the backoffice player's font stack. */
export const NERD_FONT = process.env.LLDEMO_NERD_FONT ?? join(process.env.HOME ?? "/home", ".local/share/fonts/NerdFontsSymbols/SymbolsNerdFont-Regular.ttf");

/**
 * A fontconfig file that prefers Noto Sans for Chrome's own interface (and sans-serif), and
 * adds a copy of "Symbols Nerd Font" (RIG/fonts). The backoffice's asciinema player has no
 * web font: its stack ends with "Symbols Nerd Font", and without that font the prompt's
 * Nerd Font icons are boxes. Chrome does not take the icons from fontconfig's fallback, so
 * the font must have the name the page asks for.
 */
export function makeFontConfig() {
	const f = join(RIG, "fonts.conf");
	const fonts = join(RIG, "fonts");
	rmSync(fonts, { recursive: true, force: true });
	mkdirSync(fonts, { recursive: true });
	if (existsSync(NERD_FONT)) copyFileSync(NERD_FONT, join(fonts, basename(NERD_FONT)));
	else console.warn(`no ${NERD_FONT}: the player's icons will be boxes`);
	writeFileSync(f, `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <include ignore_missing="yes">/etc/fonts/fonts.conf</include>
  <dir>${fonts}</dir>
  <cachedir>${join(RIG, "fontcache")}</cachedir>
  <alias binding="strong"><family>sans-serif</family><prefer><family>Noto Sans</family></prefer></alias>
  <alias binding="strong"><family>Sans</family><prefer><family>Noto Sans</family></prefer></alias>
  <match target="font"><edit name="hintstyle" mode="assign"><const>hintslight</const></edit><edit name="rgba" mode="assign"><const>none</const></edit><edit name="antialias" mode="assign"><bool>true</bool></edit></match>
</fontconfig>
`);
	return f;
}

// ---------------------------------------------------------------- X displays

/**
 * Starts Xvfb :n at W x H x 24. It listens only on the abstract socket @/tmp/.X11-unix/Xn
 * (WSLg mounts /tmp/.X11-unix read-only; Xlib and XCB clients try the abstract one first).
 */
export async function startXvfb(n) {
	const lock = `/tmp/.X${n}-lock`;
	if (existsSync(lock)) {
		const pid = Number(readFileSync(lock, "utf8").trim());
		if (pid && existsSync(`/proc/${pid}`)) throw new Error(`display :${n} is in use (pid ${pid})`);
		rmSync(lock, { force: true }); // stale: its server is gone
	}
	if (readFileSync("/proc/net/unix", "utf8").includes(`@/tmp/.X11-unix/X${n}\n`)) throw new Error(`display :${n} is in use (abstract socket)`);
	bg("Xvfb", [`:${n}`, "-screen", "0", `${W}x${H}x24`, "-nolisten", "tcp", "-nolisten", "unix", "-dpi", "96", "+extension", "RANDR", "-noreset"]);
	for (let i = 0; i < 100; i++) {
		try { execFileSync("xdpyinfo", [], { env: { ...process.env, DISPLAY: `:${n}` }, stdio: "ignore" }); return; } catch {}
		await sleep(100);
	}
	throw new Error(`Xvfb :${n} did not start`);
}

export const xdo = (display, args) => execFileSync("xdotool", args, { env: { ...process.env, DISPLAY: `:${display}` } }).toString().trim();

// ---------------------------------------------------------------- Chrome

/**
 * Starts real Chrome for one persona on display :n: a fresh HOME and profile in
 * SCRATCH/chrome/<key> (fresh), the demo CA in its NSS database, our cursor theme and fonts,
 * the window at 0,0 and W x H device px, the HTTPS names mapped to the stack's TLS ports
 * and every other host name to ~NOTFOUND. Connects Playwright over CDP (127.0.0.1:cdpPort).
 * opts: { fresh = true, fontSize: kw.font (null: leave it), hideBrand = true, url,
 *   labPort (the port of lab.campus.example: LAB_PORTS[key], else Lena's),
 *   publicHosts (outside names it may reach: PUBLIC_HOSTS[key], else none),
 *   tailnet (the tailnet names through Daniel's client: default for TAILNET_KEYS) }.
 * Returns { proc, browser, context, page, display, key }.
 */
export async function startChrome(key, display, cdpPort, opts = {}) {
	const base = join(SCRATCH, "chrome", key);
	if (opts.fresh ?? true) rmSync(base, { recursive: true, force: true });
	const home = join(base, "home"), profile = join(base, "profile");
	mkdirSync(home, { recursive: true });
	mkdirSync(profile, { recursive: true });
	const nss = join(home, ".pki/nssdb");
	if (!existsSync(join(nss, "cert9.db"))) {
		mkdirSync(nss, { recursive: true });
		execFileSync("certutil", ["-N", "-d", `sql:${nss}`, "--empty-password"]);
		execFileSync("certutil", ["-A", "-d", `sql:${nss}`, "-n", "Linux Lab demo CA", "-t", "C,,", "-i", join(SECRETS, "tls/ca.crt")]);
	}
	// Quiet first run: no welcome page, no password manager, no translate, no notifications prompt.
	const prefs = join(profile, "Default/Preferences");
	if (!existsSync(prefs)) {
		mkdirSync(join(profile, "Default"), { recursive: true });
		writeFileSync(prefs, JSON.stringify({
			browser: { has_seen_welcome_page: true, check_default_browser: false, show_home_button: false },
			credentials_enable_service: false,
			autofill: { profile_enabled: false, credit_card_enabled: false },
			translate: { enabled: false },
			search: { suggest_enabled: false },
			profile: { password_manager_enabled: false, default_content_setting_values: { notifications: 2, geolocation: 2 } },
			download: { prompt_for_download: false },
			distribution: { skip_first_run_ui: true, suppress_first_run_bubble: true },
			sync_promo: { show_on_first_run_allowed: false },
			bookmark_bar: { show_on_all_tabs: false },
			privacy_sandbox: { m1: { prompt_suppressed: 1, row_notice_acknowledged: true, eea_notice_acknowledged: true, topics_enabled: false, fledge_enabled: false, ad_measurement_enabled: false } },
		}));
		writeFileSync(join(profile, "Local State"), JSON.stringify({ browser: { enabled_labs_experiments: [] } }));
	}
	if (await portFree(cdpPort) === false) throw new Error(`CDP port ${cdpPort} is in use`);
	const icons = makeCursorTheme();
	const labPort = opts.labPort ?? LAB_PORTS[key] ?? HOSTS.lab.port;
	const rules = [`MAP ${HOSTS.lab.name} 127.0.0.1:${labPort}`, `MAP ${HOSTS.backoffice.name} 127.0.0.1:${HOSTS.backoffice.port}`,
		`MAP ${HOSTS.docs.name} 127.0.0.1:${HOSTS.docs.port}`, `MAP ${HOSTS.ts.name} 127.0.0.1:${HOSTS.ts.port}`, "EXCLUDE localhost", "EXCLUDE 127.0.0.1",
		...(opts.publicHosts ?? PUBLIC_HOSTS[key] ?? []).map((h) => `EXCLUDE ${h}`), "MAP * ~NOTFOUND"].join(", ");
	const env = {
		PATH: "/usr/bin:/bin", HOME: home, DISPLAY: `:${display}`, LANG: "en_US.UTF-8", LANGUAGE: "en_US", TZ: "Europe/Madrid",
		XCURSOR_PATH: icons, XCURSOR_THEME: "lldemo", XCURSOR_SIZE: "32", FONTCONFIG_FILE: makeFontConfig(),
		DBUS_SESSION_BUS_ADDRESS: "disabled:", XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache"),
		XDG_DATA_HOME: join(home, ".local/share"), XDG_RUNTIME_DIR: join(home, ".run"), GTK_THEME: "Adwaita",
	};
	mkdirSync(env.XDG_RUNTIME_DIR, { recursive: true, mode: 0o700 });
	// Chrome takes the cursor theme and size from the GTK settings.
	for (const v of ["gtk-3.0", "gtk-4.0"]) {
		mkdirSync(join(env.XDG_CONFIG_HOME, v), { recursive: true });
		writeFileSync(join(env.XDG_CONFIG_HOME, v, "settings.ini"), "[Settings]\ngtk-cursor-theme-name=lldemo\ngtk-cursor-theme-size=32\ngtk-font-name=Noto Sans 10\ngtk-application-prefer-dark-theme=0\n");
	}
	mkdirSync(join(home, ".icons/default"), { recursive: true });
	if (!existsSync(join(home, ".icons/lldemo"))) symlinkSync(join(icons, "lldemo"), join(home, ".icons/lldemo"));
	writeFileSync(join(home, ".icons/default/index.theme"), "[Icon Theme]\nInherits=lldemo\n");
	const args = [
		`--user-data-dir=${profile}`, `--remote-debugging-port=${cdpPort}`, "--remote-debugging-address=127.0.0.1",
		"--ozone-platform=x11", `--force-device-scale-factor=${SCALE}`, "--window-position=0,0", `--window-size=${W / SCALE},${H / SCALE}`,
		`--host-resolver-rules=${rules}`, "--lang=en-US", "--accept-lang=en-US,en",
		...(opts.tailnet ?? TAILNET_KEYS.includes(key) ? [`--proxy-pac-url=data:application/x-ns-proxy-autoconfig;base64,${Buffer.from(
			`function FindProxyForURL(u, h) { return dnsDomainIs(h, ".${TAILNET_DOMAIN}") ? "PROXY 127.0.0.1:${TAILNET_PROXY}" : "DIRECT"; }`).toString("base64")}`] : []),
		"--no-first-run", "--no-default-browser-check", "--disable-sync", "--password-store=basic", "--disable-background-networking",
		"--disable-component-update", "--disable-default-apps", "--disable-search-engine-choice-screen", "--hide-crash-restore-bubble",
		"--disable-features=Translate,MediaRouter,OptimizationHints,WebRtcHideLocalIpsWithMdns,LensOverlay,Glic,GlicActor,PrivacySandboxSettings4,ChromeWhatsNewUI,HistoryEmbeddings,AutofillServerCommunication,DesktopPWAsAdditionalWindowingControls,PasswordManagerOnboarding,ReadAnythingOmniboxIcon,TabGroupsSave,IPH_DemoMode",
		// WebRtcHideLocalIpsWithMdns (above): no WebRTC candidate in WSL with mDNS names (the desktop stream).
		"--disable-gpu", "--use-gl=disabled", "--no-pings", "--disable-client-side-phishing-detection", "--disable-domain-reliability",
		opts.url ?? "about:blank",
	];
	const log = openSync(join(base, "chrome.log"), "w");
	const proc = bg(CHROME, args, { env, stdio: ["ignore", log, log] });
	let browser;
	for (let i = 0; i < 150 && !browser; i++) {
		await sleep(200);
		try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`, { timeout: 5000 }); } catch {}
	}
	if (!browser) throw new Error(`Chrome ${key} did not open CDP on ${cdpPort} (see ${base}/chrome.log)`);
	const context = browser.contexts()[0];
	if (opts.fontSize != null) await context.addInitScript({ content: `try { localStorage.setItem("kw.font", ${JSON.stringify(String(opts.fontSize))}); } catch {}` });
	if (opts.hideBrand ?? true) await context.addInitScript({ content: HIDE_BRAND_SCRIPT });
	if (opts.noInstall) await context.addInitScript({ content: NO_INSTALL_SCRIPT });
	let page = context.pages()[0];
	for (let i = 0; !page && i < 50; i++) { await sleep(100); page = context.pages()[0]; }
	return { proc, browser, context, page, display, key, base };
}

/**
 * Closes Chrome's bar "You are using an unsupported command-line flag: --host-resolver-rules"
 * with a real click on its close button (before the take; it does not come back in that
 * tab). The page's viewport is then 1280 x 585 CSS px. Returns the viewport height.
 */
export async function closeFlagBar(chrome, pointer) {
	for (let i = 0; i < 3; i++) {
		const ih = await chrome.page.evaluate(() => innerHeight);
		if (ih >= 580) return ih;
		await pointer.moveDev(W - 45, 172, 0.3);
		await pointer.click();
		await sleep(600);
	}
	const ih = await chrome.page.evaluate(() => innerHeight);
	if (ih < 580) throw new Error(`the flag bar is still there (innerHeight ${ih})`);
	return ih;
}

/**
 * Init script: removes the page's web app manifest link before the load event, so Chrome
 * shows no "Install" chip in the address bar (the lab page is an installable PWA). The page
 * itself does not use its manifest.
 */
export const NO_INSTALL_SCRIPT = `(() => {
  const kill = () => document.querySelectorAll('link[rel="manifest"]').forEach((l) => l.remove());
  const mo = new MutationObserver(kill);
  mo.observe(document, { childList: true, subtree: true });
  document.addEventListener("DOMContentLoaded", () => { kill(); mo.disconnect(); });
})();`;

/** The Chrome main window id on display :n (the largest mapped window). */
export function chromeWindow(display) {
	const ids = xdo(display, ["search", "--onlyvisible", "--class", "google-chrome"]).split("\n").filter(Boolean);
	let best = null, area = 0;
	for (const id of ids) {
		const g = xdo(display, ["getwindowgeometry", "--shell", id]);
		const m = Object.fromEntries(g.split("\n").map((l) => l.split("=")));
		const a = Number(m.WIDTH) * Number(m.HEIGHT);
		if (a > area) { area = a; best = { id, x: Number(m.X), y: Number(m.Y), w: Number(m.WIDTH), h: Number(m.HEIGHT) }; }
	}
	return best;
}

// ---------------------------------------------------------------- pointer

/** Ease in and out. */
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/**
 * The visible X pointer of one display, moved with xdotool (smooth, eased) and clicking
 * with real X button events: it works over iframes, dialogs and native popups.
 * CSS coordinates of the page map to device px with the page's origin on the screen
 * (calibrate()).
 */
export class Pointer {
	constructor(display, page, rand) { this.display = display; this.page = page; this.rand = rand ?? Math.random; this.x = W - 60; this.y = H - 60; this.ox = 0; this.oy = 0; }
	/** Finds the page viewport's origin on the screen (device px), from a real mouse event. */
	async calibrate() {
		await this.page.evaluate(() => { window.__llp = null; addEventListener("mousemove", (e) => { window.__llp = [e.clientX, e.clientY]; }, { capture: true }); });
		xdo(this.display, ["mousemove", "960", "700"]);
		await sleep(50);
		xdo(this.display, ["mousemove", "961", "701"]);
		let p = null;
		for (let i = 0; i < 40 && !p; i++) { await sleep(50); p = await this.page.evaluate(() => window.__llp); }
		if (!p) throw new Error("pointer calibration: no mousemove in the page");
		this.ox = Math.round(961 - p[0] * SCALE);
		this.oy = Math.round(701 - p[1] * SCALE);
		this.x = 961; this.y = 701;
		return { ox: this.ox, oy: this.oy };
	}
	/** Device px of a CSS point of the page. */
	dev(cx, cy) { return [Math.round(this.ox + cx * SCALE), Math.round(this.oy + cy * SCALE)]; }
	/** Moves smoothly to device px (x, y); dur in s (default by distance, 0.4 to 0.8 s). */
	async moveDev(x, y, dur) {
		const dx = x - this.x, dy = y - this.y, dist = Math.hypot(dx, dy);
		if (dist < 1) return;
		dur ??= Math.min(0.8, Math.max(0.4, 0.35 + dist / 2400));
		const steps = Math.max(2, Math.round(dur * 60));
		// A slight arc, like a hand.
		const bow = (this.rand() - 0.5) * Math.min(80, dist * 0.08);
		const nx = -dy / (dist || 1), ny = dx / (dist || 1);
		const args = [];
		for (let i = 1; i <= steps; i++) {
			const t = ease(i / steps);
			const arc = Math.sin(Math.PI * t) * bow;
			args.push("mousemove", String(Math.round(this.x + dx * t + nx * arc)), String(Math.round(this.y + dy * t + ny * arc)));
			if (i < steps) args.push("sleep", (dur / steps).toFixed(4));
		}
		await new Promise((ok, err) => {
			const c = spawn("xdotool", args, { env: { ...process.env, DISPLAY: `:${this.display}` } });
			c.on("exit", (code) => (code === 0 ? ok() : err(new Error(`xdotool exit ${code}`))));
		});
		this.x = x; this.y = y;
	}
	/** Moves to a CSS point of the page. */
	async move(cx, cy, dur) { const [x, y] = this.dev(cx, cy); return this.moveDev(x, y, dur); }
	/** Moves to a locator (fx, fy: the point inside its box, 0..1). Returns the box (CSS px). */
	async moveTo(locator, { fx = 0.5, fy = 0.5, dur, dx = 0, dy = 0 } = {}) {
		await locator.waitFor({ state: "visible", timeout: 60_000 });
		const b = await locator.boundingBox();
		if (!b) throw new Error("no box for the pointer");
		await this.move(b.x + b.width * fx + dx, b.y + b.height * fy + dy, dur);
		return b;
	}
	/** A real click (button 1) where the pointer is; a short human pause first. */
	async click(pause = 120) {
		await sleep(pause);
		xdo(this.display, ["mousedown", "1"]);
		await sleep(70 + Math.round(this.rand() * 40));
		xdo(this.display, ["mouseup", "1"]);
	}
	/** Moves to a locator and clicks it. */
	async clickOn(locator, opts = {}) { const b = await this.moveTo(locator, opts); await this.click(opts.pause); return b; }
	/** Parks the pointer (device px) where it hides nothing (default: the right edge, low). */
	async park(x = W - 70, y = H - 140, dur) { return this.moveDev(x, y, dur); }
}

// ---------------------------------------------------------------- capture

/**
 * Starts ffmpeg: the displays (left to right, in the order given) at 30 fps, side by side,
 * N x W by H (one display: W x H),
 * libx264rgb lossless (qp 0, ultrafast). The timeline is T0 (wall ms, in the future) +
 * frame / 30: each input's timestamps (wall clock, -copyts) minus T0, trimmed at 0 and
 * resampled to an exact 30 fps grid. Returns { t0, stop(), log }.
 */
export async function startCapture(out, displays, { leadMs = 1500 } = {}) {
	const t0 = now() + leadMs;
	const T0 = (t0 / 1000).toFixed(6);
	const logFile = out.replace(/\.\w+$/, ".ffmpeg.log");
	// All inputs on one clock: wall-clock timestamps (-copyts) minus T0; frames before T0
	// are dropped, then each input goes on the same exact 30 fps grid before hstack.
	const grid = displays.map((_, i) => `[${i}:v]setpts=PTS-${T0}/TB,trim=start=0,fps=30:start_time=0:round=near[v${i}]`).join(";");
	const filter = displays.length > 1 ? `${grid};${displays.map((_, i) => `[v${i}]`).join("")}hstack=inputs=${displays.length}[v]` : grid.replace(/\[v0\]$/, "[v]");
	const args = ["-hide_banner", "-loglevel", "verbose", "-nostdin", "-y",
		...displays.flatMap((d) => ["-thread_queue_size", "96", "-f", "x11grab", "-draw_mouse", "1", "-framerate", "30", "-video_size", `${W}x${H}`, "-i", `:${d}`]),
		"-copyts", "-filter_complex", filter, "-map", "[v]", "-vsync", "cfr", "-r", "30",
		"-c:v", "libx264rgb", "-qp", "0", "-preset", "ultrafast", "-threads", "0", "-g", "60", out];
	const log = openSync(logFile, "w");
	const proc = bg("ffmpeg", args, { stdio: ["ignore", log, log] });
	let exited = null;
	proc.on("exit", (code, sig) => { exited = { code, sig }; });
	await sleep(leadMs + 300);
	if (exited) throw new Error(`ffmpeg exited at once (${JSON.stringify(exited)}): see ${logFile}`);
	return {
		t0, logFile, args,
		async stop() {
			if (!exited) proc.kill("SIGINT");
			for (let i = 0; i < 600 && !exited; i++) await sleep(100);
			if (!exited) proc.kill("SIGKILL");
			return exited;
		},
		alive: () => !exited,
	};
}

/** The fps filters' counts (frames in/out, dropped, duplicated) and the last stats line of an ffmpeg log. */
export function captureStats(logFile) {
	const t = readFileSync(logFile, "utf8");
	const fps = [...t.matchAll(/Parsed_fps_\d+[^\]]*\]\s*(\d+) frames in, (\d+) frames out; (\d+) frames dropped, (\d+) frames duplicated/g)]
		.map((m) => ({ in: +m[1], out: +m[2], dropped: +m[3], duplicated: +m[4] }));
	const stats = t.split(/\r|\n/).filter((l) => /^frame=/.test(l)).at(-1) ?? "";
	const starts = [...t.matchAll(/Input #(\d+), x11grab[\s\S]*?start: ([\d.]+)/g)].map((m) => ({ input: +m[1], start: +m[2] }));
	return { fps, stats, starts, warnings: t.split("\n").filter((l) => /queue|blocking|Past duration|too large|drop|dup/i.test(l) && !/Parsed_fps/.test(l)).slice(0, 20) };
}

export { here };
