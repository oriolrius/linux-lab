// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Runs the demo's lab flow once in the local stack (../stack), headless, with screenshots
// and timings: the check before a recording. The video's framing and font (lib.mjs
// VIEWPORT, SCALE, FONT_SIZE), Lena's workshop lib.mjs WORKSHOP, her terminal a tab opened
// with the "+" (tty 1), the Browser window opened from the top bar's Ports applet.
// Start from clean data (../stack/down.sh --reset && ../stack/up.sh). Usage (Node 24):
//   node verify-flow.mjs [--shots DIR] [--no-background] [--brand] [--keep-lena]
// --brand keeps the first customer's brand (default: hidden, as in the video).
// --keep-lena reuses Lena's browser profile (default: a fresh one, a clean machine).
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import * as L from "./lib.mjs";

const arg = (k) => process.argv.includes(k);
const opt = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const SHOTS = opt("--shots", "/var/tmp/linuxlab-demo/stack-shots");
const hideBrand = !arg("--brand");
const times = {};
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const shot = async (page, name) => { await page.screenshot({ path: `${SHOTS}/${name}.png` }); log("shot", name); };

/** Busy share of all CPUs over `ms` (/proc/stat), the load average, and the RSS of the browsers. */
async function load(ms = 10_000) {
	const read = () => readFileSync("/proc/stat", "utf8").split("\n")[0].trim().split(/\s+/).slice(1).map(Number);
	const a = read();
	await L.sleep(ms);
	const b = read();
	const d = b.map((x, i) => x - a[i]);
	const total = d.reduce((s, x) => s + x, 0);
	const idle = d[3] + d[4];
	// Only the demo's browsers: the processes under those started with a profile in WORK/profiles.
	const ps = execSync("ps -eo pid=,ppid=,rss=,args=").toString().trim().split("\n").map((l) => {
		const [pid, ppid, rss, ...args] = l.trim().split(/\s+/);
		return { pid, ppid, rss: Number(rss), args: args.join(" ") };
	});
	const mine = new Set(ps.filter((p) => p.args.includes(`--user-data-dir=${L.WORK}/profiles/`)).map((p) => p.pid));
	for (let grew = true; grew;) {
		grew = false;
		for (const p of ps) if (!mine.has(p.pid) && mine.has(p.ppid)) { mine.add(p.pid); grew = true; }
	}
	const rss = ps.filter((p) => mine.has(p.pid)).reduce((s, p) => s + p.rss, 0) / 1024 / 1024;
	return { cpuBusyPct: Math.round((1000 * (total - idle)) / total) / 10, cpus: d.length ? (await import("node:os")).cpus().length : 0,
		load1: readFileSync("/proc/loadavg", "utf8").split(" ")[0], demoBrowsersRssGiB: Math.round(rss * 100) / 100 };
}

const lenaEmail = L.persona("lena").email;
log("load before any browser", JSON.stringify(await load()));

// ---- Lena boots
const lena = await L.launch("lena", { fresh: !arg("--keep-lena"), hideBrand });
let t0 = Date.now();
times.welcomeFormMs = await L.openLab(lena.page, lena.persona.url, { onForm: async () => { await L.sleep(800); await shot(lena.page, "01-welcome-form"); } });
await L.waitForLab(lena.page);
times.pageLoadToPromptMs = Date.now() - t0;
await L.sleep(1000);
const bootText = await L.termText(lena.page, 0);
await shot(lena.page, "02a-boot-console");
// The top bar shows the workshop once the page asks the backoffice again (30 s after the load, then every 5 min).
const workshopShown = lena.page.locator(".campus-workshop").waitFor({ timeout: 120_000 }).then(() => (times.topBarWorkshopAfterLoadMs = Date.now() - t0)).catch(() => {});
times.terminalWindow = await L.placeTerminal(lena.page);
const term = await L.openLabTerminal(lena.page, { via: "plus" });
const termName = await lena.page.evaluate((n) => window.KW.windows.list().find((t) => t.n === n).name, term);
times.terminalColsRows = (await L.run(lena.page, "stty size", { n: term, cps: 30 })).output.trim().split("\n")[0];
await L.sleep(1000);
await shot(lena.page, "02-desktop-terminal-prompt");
log("load, 1 student at the prompt", JSON.stringify((times.load1 = await load())));

// ---- the background class
const background = [];
if (!arg("--no-background")) {
	for (const name of ["aina", "marc", "yuki", "omar"]) {
		const b = await L.launch(name, { hideBrand });
		await L.openLab(b.page, b.persona.url, { practice: ["Linux shell", "Containers", "Networking"][background.length % 3] });
		background.push(b);
	}
	for (const b of background) await L.waitForLab(b.page);
	await L.sleep(5000);
	log("load, 5 students at the prompt", JSON.stringify((times.load5 = await load())));
}

// ---- Lena: the planned mistake
const p = lena.page;
await L.focusTerminal(p);
await L.run(p, "mkdir hello && cd hello", { n: term });
await L.run(p, "echo '<h1>Hello, world!</h1>' > index.html", { n: term });
{
	await L.typeHuman(p, 'docker run -d --name hello -v "$PWD":/usr/share/nginx/html:ro nginx:alpine', { enter: false });
	const since = (await L.termText(p, term)).length;
	await p.keyboard.press("Enter");
	const t = Date.now();
	const mark = {};
	const loadDuringPull = load(15_000);
	for (;;) {
		const out = (await L.termText(p, term)).slice(since);
		if (!mark.dockerd && /Unable to find image|Pulling from/.test(out)) mark.dockerd = Date.now() - t;
		if (!mark.pulled && /Status: Downloaded/.test(out)) mark.pulled = Date.now() - t;
		const lines = out.split("\n").map((l) => l.trimEnd()).filter(Boolean);
		if (/^[0-9a-f]{64}$/.test(lines.find((l) => /^[0-9a-f]{64}$/.test(l)) ?? "") && /\$\s*$/.test(lines.at(-1) ?? "")) { mark.started = Date.now() - t; break; }
		if (Date.now() - t > 900_000) throw new Error("docker run did not end");
		await L.sleep(100);
	}
	times.dockerRun = { dockerdStartMs: mark.dockerd, imagePullMs: mark.pulled - mark.dockerd, containerStartMs: mark.started - mark.pulled, totalMs: mark.started };
	times.loadDuringPull = await loadDuringPull;
	log("docker run", JSON.stringify(times.dockerRun), "load", JSON.stringify(times.loadDuringPull));
}
let r = await L.run(p, "curl localhost:8080", { n: term });
times.curlFailMs = r.ms;
log("curl (fails)", JSON.stringify(r.output.trim().split("\n")[0]));
await L.sleep(600);
await shot(p, "03-curl-fails");
r = await L.run(p, "docker ps", { n: term });
log("docker ps", JSON.stringify(r.output.trim().split("\n").slice(0, 2)));

// ---- Daniel: overview, live terminal, take control
const dan = await L.launch("daniel", { fresh: true, hideBrand });
const online = await L.openOverview(dan.page, dan.persona.url, { online: background.length + 1 });
log("online students", online);
await L.sleep(1500);
await shot(dan.page, "04-backoffice-overview");
const streamId = await L.openLiveTerminal(dan.page, lenaEmail, { term });
log("live terminal", streamId, dan.page.url());
await L.sleep(2500);
await shot(dan.page, "05-live-terminal-before-control");
await L.takeControl(dan.page);
await L.sleep(1200);
await shot(p, "07a-student-toast-take-control");
const toastOn = await p.locator("body").innerText().then((t) => t.match(/The instructor[^\n]*took control[^\n]*/)?.[0]);
await L.typeInControl(dan.page, "# Daniel here. Look at the ports of your container:");
await L.waitForText(p, "Look at the ports", { n: term });
await L.typeInControl(dan.page, "docker port hello");
await L.waitForPrompt(p, { n: term });
await L.typeInControl(dan.page, "# Nothing is published. Add -p 8080:80 to your docker run.");
await L.sleep(1500);
await shot(dan.page, "06-live-terminal-during-control");
await shot(p, "07-student-during-control");
await L.releaseControl(dan.page);
await L.sleep(1000);
const toastOff = await p.locator("body").innerText().then((t) => t.match(/The instructor[^\n]*let go[^\n]*/)?.[0]);
await shot(p, "07b-student-after-release");
log("toasts", JSON.stringify({ toastOn, toastOff }));
await L.closePlayer(dan.page);

// ---- Lena fixes it
await L.focusTerminal(p);
await L.run(p, "docker rm -f hello", { n: term });
r = await L.run(p, 'docker run -d --name hello -p 8080:80 -v "$PWD":/usr/share/nginx/html:ro nginx:alpine', { n: term });
times.dockerRunPublishedMs = r.ms;
r = await L.run(p, "curl localhost:8080", { n: term });
times.curlOkMs = r.ms;
log("curl (works)", JSON.stringify(r.output.trim().split("\n")[0]));
await L.sleep(600);
await shot(p, "08-curl-works");
const frame = await L.openBrowserFromPorts(p, { port: 8080 });
await frame.locator("h1", { hasText: "Hello, world!" }).waitFor({ timeout: 60_000 });
await L.sleep(1000);
await shot(p, "09-browser-window-hello");

// ---- the recording: the stream's recording exists once the stream ended (exit in the tab)
await L.openStudentPage(dan.page, lenaEmail);
const recBefore = await L.recordingCount(dan.page, termName);
await L.focusTerminal(p);
await L.typeHuman(p, "exit", { n: term });
const tEnd = Date.now();
const recId = await L.playRecording(dan.page, { name: termName, more: recBefore });
times.recordingReadyAfterTabCloseMs = Date.now() - tEnd;
log("recording", recId, dan.page.url());
await L.sleep(6000);
await shot(dan.page, "11-recording-playback");
// The instructor's part, later in the recording (a click on the progress bar at 70 %).
log("seek to", await L.seekRecording(dan.page, 0.7));
await L.sleep(1500);
await shot(dan.page, "11b-recording-playback-later");
await L.closePlayer(dan.page);
await dan.page.evaluate(() => scrollTo(0, 0));
await L.sleep(1000);
await shot(dan.page, "10-student-page");

await workshopShown;
console.log(JSON.stringify(times, null, 2));
console.log("BOOT SCREEN (terminal 0 at the prompt) >>>\n" + bootText + "\n<<<");
console.log("BLOCKED REQUESTS (outside the stack):", L.blockedRequests.length ? "" : "none");
for (const b of L.blockedRequests) console.log(`  ${b.persona}  ${b.url}${b.note ? `  (${b.note})` : ""}`);
for (const b of background) await b.context.close();
await dan.context.close();
await lena.context.close();
