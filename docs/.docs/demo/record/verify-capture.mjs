// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Checks the capture rules (stack item W1) on the real rig: three recorded windows
// (Lena :91, Daniel :92, Aina :93, real Chrome, the brand rules on), one capture of the three
// side by side, a walk through every backoffice page, a live desktop, the Docs link, Lena's
// launcher, account menu and Web window (the public docs site, then an outside host that
// must not load), and Aina's lab. Then, from the capture:
//   - the sync flash of each window at the start and the end (offsets in frames);
//   - text recognition (tesseract) on one frame a second of each window: the forbidden words;
//   - a contact sheet of each window (one frame each 2 s) for a person to look at.
// Writes to /var/tmp/linuxlab-demo/verify-capture/ (--out); the capture is in RAM
// (/dev/shm/lldemo/verify-capture.mkv, deleted at the end unless --keep-master). Run under
// `flock /var/tmp/linuxlab-demo/stack.lock`, on a running stack. Prints JSON lines.
import * as L from "./lib.mjs";
import * as R from "./rig.mjs";
import { xconnect } from "./xflash.mjs";
import { findFlash } from "./sync.mjs";
import { execFileSync, execSync } from "node:child_process";
import { mkdirSync, renameSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i < 0 ? def : args[i + 1]; };
const OUT = opt("--out", join(R.WORK, "verify-capture"));
const log = (o) => console.log(JSON.stringify({ t: new Date().toISOString(), ...o }));
/**
 * Words that no frame may show: the names of the page's brand, real host names (not the
 * public docs site), the gateway's host. LLDEMO_FORBIDDEN: regular expressions (case
 * ignored), separated by commas. The words of the takes are not in the repository: the
 * default is an example, which finds nothing.
 */
const FORBIDDEN = (process.env.LLDEMO_FORBIDDEN ?? "lab\\.example\\.com").split(",").map((s) => s.trim()).filter(Boolean).map((s) => new RegExp(s, "i"));
if (!process.env.LLDEMO_FORBIDDEN) console.warn("verify-capture: LLDEMO_FORBIDDEN is not set: the text check looks for an example word only");
const BO = `https://${R.HOSTS.backoffice.name}/`, LAB = `https://${R.HOSTS.lab.name}/`;
const WIN = ["student", "instructor", "aina"], DISP = { student: 91, instructor: 92, aina: 93 }, CDP = { student: 9341, instructor: 9342, aina: 9343 };

rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, "frames"), { recursive: true });
process.on("exit", () => R.killAll());
for (const w of WIN) await R.startXvfb(DISP[w]);
const flashers = {};
for (const w of WIN) flashers[w] = await xconnect(DISP[w]);
const rand = (() => { let s = 20261212; return () => ((s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32); })();
const lena = await R.startChrome("lena", DISP.student, CDP.student, { fresh: true, fontSize: 18, noInstall: true, url: "about:blank" });
const dan = await R.startChrome("daniel", DISP.instructor, CDP.instructor, { fresh: true, url: "about:blank" });
const aina = await R.startChrome("aina", DISP.aina, CDP.aina, { fresh: true, fontSize: 18, noInstall: true, url: "about:blank" });
for (const [c, d] of [[lena, DISP.student], [dan, DISP.instructor], [aina, DISP.aina]]) await R.closeFlagBar(c, new R.Pointer(d, c.page, rand));
log({ step: "chrome", windows: WIN });

mkdirSync(R.SCRATCH, { recursive: true });
const master = join(R.SCRATCH, "verify-capture.mkv");
const cap = await R.startCapture(master, WIN.map((w) => DISP[w]));
const flash = async () => Object.fromEntries(await Promise.all(WIN.map(async (w) => [w, (await flashers[w].flash()) - cap.t0])));
await L.sleep(2000);
const sync = { start: await flash() };
const marks = [];
const mark = (who, what) => { marks.push({ t: Math.round(R.now() - cap.t0) / 1000, who, what }); log({ step: "mark", who, what }); };

async function walkLena() {
	const p = lena.page;
	mark("student", "open lab");
	await L.openLab(p, LAB);
	await L.waitForLab(p);
	await L.sleep(3000);
	mark("student", "account menu");
	await p.click("#campus-who");
	await L.sleep(2500);
	await p.keyboard.press("Escape");
	mark("student", "launcher");
	await p.click("#dock-launcher");
	await L.sleep(3000);
	await p.keyboard.type("web", { delay: 120 });
	await L.sleep(1500);
	await p.keyboard.press("Enter");
	const addr = p.locator('input[aria-label="Address"]');
	await addr.waitFor({ state: "visible", timeout: 20_000 });
	mark("student", "web home");
	await L.sleep(3000);
	await addr.fill("https://linuxlab.oriolrius.me/teaching/first-lab/");
	await addr.press("Enter");
	mark("student", "public docs site");
	const frame = p.frameLocator("iframe[id$=\"-frame\"]").first();
	let title = null;
	try { title = await frame.locator("h1").first().textContent({ timeout: 30_000 }); } catch (e) { title = `no h1: ${e.message.split("\n")[0]}`; }
	await L.sleep(4000);
	await addr.fill("https://example.org/");
	await addr.press("Enter");
	mark("student", "outside host");
	await L.sleep(6000);
	const other = await frame.locator("body").textContent({ timeout: 5000 }).catch((e) => `no body: ${e.message.split("\n")[0]}`);
	return { publicTitle: title?.trim(), outsideBody: (other ?? "").trim().slice(0, 120) };
}

async function walkAina() {
	const p = aina.page;
	mark("aina", "open lab");
	await L.openLab(p, LAB);
	await L.waitForLab(p);
	await L.sleep(2000);
	await p.click("#dock-launcher");
	await L.sleep(2500);
	await p.keyboard.press("Escape");
	return { ok: true };
}

async function walkDaniel() {
	const p = dan.page;
	mark("instructor", "overview");
	await p.goto(`${BO}#/`, { waitUntil: "domcontentloaded" });
	await L.sleep(8000);
	const nav = await p.$$eval(".primary-nav a", (as) => as.filter((a) => a.offsetParent).map((a) => ({ text: a.textContent.trim(), href: a.getAttribute("href") })));
	for (const [hash, what, wait] of [["#/students", "students", 4000], [`#/students/${encodeURIComponent(L.persona("lena").email)}`, "lena", 5000],
		["#/aws", "aws", 5000], ["#/llm", "llm", 5000], ["#/tailnet", "tailnet", 4000], ["#/kurento", "kurento", 6000]]) {
		mark("instructor", what);
		await p.goto(`${BO}${hash}`, { waitUntil: "domcontentloaded" });
		await p.evaluate(() => window.scrollTo(0, 0));
		await L.sleep(wait / 2);
		await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
		await L.sleep(wait / 2);
	}
	// Lena's live desktop.
	const st = await p.evaluate(() => fetch("/api/status").then((r) => r.json()));
	const desk = (st.desktops ?? []).filter((d) => d.email === L.persona("lena").email).at(-1);
	if (desk) {
		mark("instructor", "live desktop");
		await p.goto(`${BO}#/?desk=${desk.id}`, { waitUntil: "domcontentloaded" });
		await L.sleep(8000);
		await p.keyboard.press("Escape");
	}
	// The Docs link: a new tab with the stack's docs site.
	mark("instructor", "docs link");
	await p.goto(`${BO}#/`, { waitUntil: "domcontentloaded" });
	await L.sleep(1500);
	const [docs] = await Promise.all([dan.context.waitForEvent("page"), p.click('.primary-nav a[target="_blank"]:visible')]);
	await docs.waitForLoadState("domcontentloaded").catch(() => {});
	await L.sleep(6000);
	const docsUrl = docs.url(), docsTitle = await docs.title().catch(() => null);
	await docs.close();
	return { nav, docsUrl, docsTitle, desk: desk?.id ?? null };
}

const [lr, ar, dr] = await Promise.all([walkLena(), walkAina(), (async () => { await L.sleep(15_000); return walkDaniel(); })()]);
log({ step: "walks", lena: lr, aina: ar, daniel: dr });
await L.sleep(1000);
sync.end = await flash();
await L.sleep(1500);
await cap.stop();
// The capture stays in RAM (R.SCRATCH); --keep-master keeps it after the check.
const file = master;
for (const c of [lena, dan, aina]) await c.browser.close().catch(() => {});

// Sync proof: the first magenta frame of each window near each flash.
const proof = {};
for (const [k, times] of Object.entries(sync)) {
	proof[k] = {};
	WIN.forEach((w, i) => {
		const f = findFlash(file, i * R.W, R.W, times[w] / 1000);
		proof[k][w] = f ? Math.round((f.t * 1000 - times[w]) / (1000 / 30) * 100) / 100 : null; // frames
	});
}
log({ step: "sync", offsetsInFrames: proof, capture: R.captureStats(cap.logFile).fps });

// One frame a second of each window, text recognition, the forbidden words.
const hits = [];
for (const [i, w] of WIN.entries()) {
	const dir = join(OUT, "frames", w);
	mkdirSync(dir, { recursive: true });
	execFileSync("ffmpeg", ["-loglevel", "error", "-i", file, "-vf", `crop=${R.W}:${R.H}:${i * R.W}:0,fps=1`, join(dir, "%04d.png")]);
	execSync(`ls ${dir}/*.png | xargs -P 12 -I{} sh -c 'tesseract {} {}.ocr --psm 3 >/dev/null 2>&1'`);
	execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", file, "-vf", `crop=${R.W}:${R.H}:${i * R.W}:0,fps=0.5,scale=480:-1,tile=6x8`, "-frames:v", "1", join(OUT, `contact-${w}.png`)]);
	for (const f of execSync(`ls ${dir}/*.ocr.txt`).toString().trim().split("\n")) {
		const text = readFileSync(f, "utf8");
		for (const re of FORBIDDEN) {
			const m = text.match(new RegExp(`.{0,30}${re.source}.{0,30}`, re.flags));
			if (m) hits.push({ window: w, second: Number(f.match(/(\d+)\.png/)[1]) - 1, word: re.source, context: m[0].replace(/\s+/g, " ") });
		}
	}
}
writeFileSync(join(OUT, "result.json"), JSON.stringify({ marks, sync: proof, walks: { lena: lr, aina: ar, daniel: dr }, hits }, null, 1));
log({ step: "ocr", frames: execSync(`ls ${OUT}/frames/*/*.png | wc -l`).toString().trim(), hits: hits.length, sample: hits.slice(0, 12) });
if (!args.includes("--keep-master")) rmSync(file, { force: true });
log({ step: "done", out: OUT, master: args.includes("--keep-master") ? file : "deleted" });
process.exit(0);
