// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// The load check of the local stack (check 6 of the stack items W3, W4 and W5): five
// students at once and a capture of the three rig windows for --minutes (default 10).
//   - Rig (real Chrome, captured): Omar :91 (http://localhost:4755), Daniel :92 (Lena's live
//     desktop in the backoffice), Aina :93 (https://lab.campus.example on her port).
//   - Headless: Lena on her kept profile (Node.js there, so Codewhale's tools work), Marc and
//     Yuki on fresh profiles.
// Each minute: the time from a change in Lena's terminal to Daniel's player (the desktop
// stream), an HTTP request from Daniel's tailnet client to Lena's machine by its name (the
// relay), the live desktops and online machines, the host's load. In the middle: one
// assistant run in Lena's page (codewhale exec, the question of verify-assistant.mjs). At the
// end: the capture's frames against the expected number. The capture is in RAM
// (/dev/shm/lldemo/verify-load.mkv), deleted at the end.
// Run under `flock /var/tmp/linuxlab-demo/stack.lock`. Prints JSON lines.
import * as L from "./lib.mjs";
import * as R from "./rig.mjs";
import { execFileSync } from "node:child_process";
import { loadavg } from "node:os";
import { join } from "node:path";
import { mkdirSync, rmSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i < 0 ? d : args[i + 1]; };
const DUR = Number(opt("--minutes", 10)) * 60_000;
const QUESTION = "Which processes use the most memory in my machine right now? Show me in a terminal, one command at a time, and explain what you see.";
const log = (o) => console.log(JSON.stringify({ t: new Date().toISOString(), ...o }));
const BO = "http://localhost:4750";
process.on("exit", () => R.killAll());
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => process.exit(1));

for (const d of [91, 92, 93]) await R.startXvfb(d);
const omar = await R.startChrome("omar", 91, 9341, { fresh: true, url: "about:blank" });
const dan = await R.startChrome("daniel", 92, 9342, { fresh: true, url: "about:blank" });
const aina = await R.startChrome("aina", 93, 9343, { fresh: true, url: "about:blank" });
const lena = await L.launch("lena", { fresh: false });
const marc = await L.launch("marc", { fresh: true });
const yuki = await L.launch("yuki", { fresh: true });
const t0 = Date.now();
await Promise.all([
	[omar.page, "http://localhost:4755/"], [aina.page, `https://${R.HOSTS.lab.name}/`], [lena.page, lena.persona.url],
	[marc.page, marc.persona.url], [yuki.page, yuki.persona.url],
].map(async ([p, u]) => { await L.openLab(p, u); await L.waitForLab(p); }));
log({ step: "five-booted", ms: Date.now() - t0 });

// Lena: wait for the codewhale tab (it takes the keyboard), then her terminals.
while (Date.now() - t0 < 120_000 && !(await lena.page.evaluate(() => window.KW.windows.list().some((t) => t.name === "codewhale")))) await L.sleep(500);
const sel = (n) => lena.page.evaluate((n) => window.KW.windows.select(n), n);
const nW = await L.openLabTerminal(lena.page, { name: "load" });
await L.run(lena.page, "mkdir -p /tmp/site && echo '<h1>Lena site</h1>' > /tmp/site/index.html && (cd /tmp/site && nohup python3 -m http.server 8080 >/dev/null 2>&1 &)", { n: nW, timeout: 60_000 });
const nA = await L.openLabTerminal(lena.page, { name: "ask" });

const tn = await (await fetch(`${BO}/api/tailnet`)).json();
const lenaNode = (tn.nodes ?? []).find((n) => n.email === lena.persona.email);
const lenaURL = lenaNode && `http://${lenaNode.name}.${R.TAILNET_DOMAIN}:8080/`;
let desk = null;
for (let i = 0; i < 60 && !desk; i++) {
	desk = ((await (await fetch(`${BO}/api/status`)).json()).desktops ?? []).filter((d) => d.email === lena.persona.email).at(-1) ?? null;
	if (!desk) await L.sleep(1000);
}
await dan.page.goto(`https://${R.HOSTS.backoffice.name}/#/?desk=${desk.id}`);
await dan.page.locator("dialog video").waitFor({ state: "visible", timeout: 30_000 });
const frameHash = () => dan.page.evaluate(() => {
	const v = document.querySelector("dialog video");
	if (!v?.videoWidth) return null;
	const c = document.createElement("canvas");
	c.width = 96; c.height = 54;
	const g = c.getContext("2d");
	g.drawImage(v, 0, 0, 96, 54);
	const d = g.getImageData(0, 0, 96, 54).data;
	let h = 0;
	for (let i = 0; i < d.length; i += 4) h = (h * 31 + d[i] + d[i + 1] * 7 + d[i + 2] * 13) >>> 0;
	return h;
});

mkdirSync(R.SCRATCH, { recursive: true });
const master = join(R.SCRATCH, "verify-load.mkv");
const cap = await R.startCapture(master, [91, 92, 93]);
log({ step: "capture-started", lenaURL, desk: desk.id });

/** Change Lena's screen; ms until Daniel's frame changes (null: none in 10 s). */
async function deskDelay(i) {
	await sel(nW);
	const before = await frameHash();
	const t = Date.now();
	await L.typeHuman(lena.page, i % 2 ? "clear" : "clear; ls -la /usr/bin | head -40", { cps: 200, enter: true });
	while (Date.now() - t < 10_000) {
		const h = await frameHash();
		if (h != null && h !== before) return Date.now() - t;
		await L.sleep(50);
	}
	return null;
}
function relay() {
	try {
		const out = execFileSync("curl", ["-s", "-m", "10", "-o", "/dev/null", "-w", "%{http_code} %{time_total}", "-x", `http://127.0.0.1:${R.TAILNET_PROXY}`, lenaURL], { encoding: "utf8" });
		const [code, s] = out.trim().split(" ");
		return { code: Number(code), ms: Math.round(Number(s) * 1000) };
	} catch (e) { return { code: 0, error: String(e.status) }; }
}
const minutes = [];
let asked = null;
const tEnd = Date.now() + DUR;
for (let i = 0; Date.now() < tEnd; i++) {
	const st = await (await fetch(`${BO}/api/status`)).json();
	const nodes = ((await (await fetch(`${BO}/api/tailnet`)).json()).nodes ?? []).filter((n) => n.email && n.online).length;
	const m = { minute: i, deskMs: await deskDelay(i), relay: relay(), desktops: (st.desktops ?? []).length, live: st.live?.count, onlineMachines: nodes,
		load1: Number(loadavg()[0].toFixed(1)), capturing: cap.alive() };
	minutes.push(m);
	log({ step: "minute", ...m });
	if (i === 3 && !asked) {
		// The assistant during the load: Enter to the first typed command and to the prompt.
		await sel(nA);
		const lens = await lena.page.evaluate(() => Object.fromEntries(window.KW.windows.list().map((t) => [t.n, window.KW.windows.text(t.n).length])));
		await L.typeHuman(lena.page, `codewhale exec ${JSON.stringify(QUESTION)}`, { cps: 80, enter: false });
		const since = (await L.termText(lena.page, nA)).length;
		await lena.page.keyboard.press("Enter");
		const ta = Date.now();
		let first = null;
		for (;;) {
			const typed = await lena.page.evaluate(({ b, skip }) => window.KW.windows.list().filter((t) => !skip.includes(t.n))
				.flatMap((t) => window.KW.windows.text(t.n).slice(b[t.n] ?? 0).split("\n").map((l) => l.match(/\$ (\S.*)$/)?.[1]).filter(Boolean)), { b: lens, skip: [nA, nW] });
			if (first == null && typed.length) first = Date.now() - ta;
			const lines = (await L.termText(lena.page, nA)).slice(since).split("\n").map((l) => l.trimEnd()).filter(Boolean);
			if (lines.length > 1 && /(\$|#)\s*$/.test(lines.at(-1))) { asked = { firstTypedMs: first, totalMs: Date.now() - ta, typed: typed.slice(0, 4) }; break; }
			if (Date.now() - ta > 300_000) { asked = { firstTypedMs: first, timeout: true }; break; }
			await L.sleep(500);
		}
		log({ step: "assistant-under-load", ...asked });
	}
	await L.sleep(Math.max(0, 60_000 - ((Date.now() - cap.t0) % 60_000))); // the minute grid of the capture
}
const exit = await cap.stop();
const secs = (Date.now() - cap.t0) / 1000;
let frames = null;
try {
	frames = Number(execFileSync("ffprobe", ["-v", "error", "-count_packets", "-select_streams", "v:0", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", master], { encoding: "utf8" }).trim());
} catch {}
const dl = minutes.map((m) => m.deskMs).filter((x) => x != null).sort((a, b) => a - b);
log({ step: "summary", minutes: minutes.length, deskMs: { median: dl[Math.floor((dl.length - 1) / 2)] ?? null, max: dl.at(-1) ?? null, missed: minutes.filter((m) => m.deskMs == null).length },
	relayFails: minutes.filter((m) => m.relay.code !== 200).length, minDesktops: Math.min(...minutes.map((m) => m.desktops)), minMachines: Math.min(...minutes.map((m) => m.onlineMachines)),
	maxLoad1: Math.max(...minutes.map((m) => m.load1)), capture: { exit, seconds: Math.round(secs), frames, expected: Math.round(secs * 30) }, assistant: asked });
rmSync(master, { force: true });
for (const c of [omar, dan, aina]) await c.browser.close().catch(() => {});
for (const c of [lena, marc, yuki]) await c.context.close().catch(() => {});
process.exit(0);
