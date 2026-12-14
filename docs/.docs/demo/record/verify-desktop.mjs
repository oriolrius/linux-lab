// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Checks the desktop video of the local stack (stack item W3), headless:
//   1. Lena boots (fresh profile unless --keep): her page streams its frames to the local
//      Kurento (WebRTC).
//   2. Daniel opens Lena's live desktop in the backoffice (#/?desk=<id>): the <video> must
//      show a frame that is not one colour.
//   3. Lena types a line that changes many pixels; the time until Daniel's frame changes is
//      measured (the target: 2 s or less; one frame a second).
//   4. A second viewer (Daniel's second tab): the viewers count of the stream on the Kurento
//      page goes to 2, then 1 when the tab closes.
//   5. --clip: Lena's tab closes; the clip must go to object storage ("In object storage"),
//      its download size must equal the object's size (S3 listing with up.sh's secret).
// Run under `flock /var/tmp/linuxlab-demo/stack.lock`. Prints JSON lines.
import * as L from "./lib.mjs";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const keep = args.includes("--keep"), clip = args.includes("--clip");
const log = (o) => console.log(JSON.stringify({ t: new Date().toISOString(), ...o }));
const BO = "http://localhost:4750";

const lena = await L.launch("lena", { fresh: !keep });
let t0 = Date.now();
await L.openLab(lena.page, lena.persona.url);
const bootMs = await L.waitForLab(lena.page);
log({ step: "lena-booted", ms: Date.now() - t0, bootMs });
const n = await L.openLabTerminal(lena.page, { name: "check" });
await L.placeTerminal(lena.page);

const dan = await L.launch("daniel", { viewport: { width: 1280, height: 720 } });
const status = async () => (await dan.page.request.get(`${BO}/api/status`)).json();
await dan.page.goto(`${BO}/#/`);
let desk = null;
t0 = Date.now();
while (!desk && Date.now() - t0 < 60_000) {
	const st = await status();
	desk = (st.desktops ?? []).filter((d) => d.email === lena.persona.email).at(-1) ?? null;
	if (!desk) await L.sleep(1000);
}
if (!desk) throw new Error("no live desktop of Lena in /api/status after 60 s");
log({ step: "desktop-live", ms: Date.now() - t0, id: desk.id });

await dan.page.goto(`${BO}/#/?desk=${desk.id}`);
const video = dan.page.locator("dialog video");
await video.waitFor({ state: "visible", timeout: 30_000 });
/** Daniel's current frame: { w, h, distinct colours (sampled), a hash of a downsampled copy }. */
const frame = () => dan.page.evaluate(() => {
	const v = document.querySelector("dialog video");
	if (!v || !v.videoWidth) return null;
	const c = document.createElement("canvas");
	c.width = 192; c.height = 108;
	const g = c.getContext("2d");
	g.drawImage(v, 0, 0, c.width, c.height);
	const d = g.getImageData(0, 0, c.width, c.height).data;
	const colours = new Set();
	let h = 0;
	for (let i = 0; i < d.length; i += 4) {
		colours.add((d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | (d[i + 2] >> 4));
		h = (h * 31 + (d[i] >> 3) + (d[i + 1] >> 3) * 7 + (d[i + 2] >> 3) * 13) >>> 0;
	}
	return { w: v.videoWidth, h: v.videoHeight, colours: colours.size, hash: h };
});
t0 = Date.now();
let f = null;
while (Date.now() - t0 < 30_000 && !(f = await frame())) await L.sleep(250);
if (!f) throw new Error("the player shows no frame after 30 s");
log({ step: "first-frame", ms: Date.now() - t0, ...f, oneColour: f.colours < 2 });

// The change: Lena clears her terminal and prints a block of text.
const runs = [];
for (let i = 0; i < 5; i++) {
	await L.sleep(2500);
	const before = (await frame()).hash;
	await lena.page.keyboard.type(i % 2 ? "clear" : "seq 1 40 | paste -sd' '; ls -la /etc | head -20");
	const t = Date.now();
	await lena.page.keyboard.press("Enter");
	let ms = null;
	while (Date.now() - t < 10_000) {
		const x = await frame();
		if (x && x.hash !== before) { ms = Date.now() - t; break; }
		await L.sleep(100);
	}
	runs.push(ms);
}
log({ step: "change-to-player", runsMs: runs, max: Math.max(...runs.map((x) => x ?? 1e9)) });

// A second viewer: the Kurento page's viewers count.
const viewers = async () => {
	const k = await (await dan.page.request.get(`${BO}/api/kurento`)).json();
	const pipes = k.sample?.pipelines ?? k.pipelines ?? [];
	const p = pipes.find((x) => x.desktop === desk.id);
	const st = (await status()).desktops?.find((d) => d.id === desk.id);
	return { kurentoPage: p ? p.viewers : null, overview: st ? st.viewers : null };
};
const tab2 = await dan.context.newPage();
await tab2.goto(`${BO}/#/?desk=${desk.id}`);
await tab2.locator("dialog video").waitFor({ state: "visible", timeout: 30_000 });
await L.sleep(20_000); // the Kurento sample (KURENTO_SAMPLE, 15 s)
const two = await viewers();
await tab2.close();
await L.sleep(20_000);
log({ step: "viewers", withSecondTab: two, afterClose: await viewers() });

if (clip) {
	await dan.page.goto(`${BO}/#/`);
	await lena.page.close();
	await lena.context.close();
	t0 = Date.now();
	let stored = null;
	const enc = encodeURIComponent(lena.persona.email);
	while (!stored && Date.now() - t0 < 180_000) {
		const s = await (await dan.page.request.get(`${BO}/api/students/${enc}`)).json();
		// The student's page groups the sessions by workshop: find the desktop session anywhere.
		const found = [];
		JSON.stringify(s, (k, v) => { if (v && typeof v === "object" && v.id === desk.id && Array.isArray(v.clips)) found.push(v); return v; });
		const m = found.flatMap((d) => d.clips).find((c) => c.status === "stored");
		if (m) stored = m;
		else await L.sleep(2000);
	}
	log({ step: "clip-stored", ms: Date.now() - t0, clip: stored && { id: stored.id, status: stored.status, bytes: stored.bytes, duration: stored.duration } });
	if (stored?.video) {
		const r = await dan.page.request.get(`${BO}${stored.video}`);
		const body = await r.body();
		const seek = await dan.page.request.get(`${BO}${stored.video}`, { headers: { range: "bytes=1000-1999" } });
		log({ step: "clip-download", status: r.status(), bytes: body.length, type: r.headers()["content-type"], rangeStatus: seek.status(), rangeBytes: (await seek.body()).length });
	}
	const env = Object.fromEntries(readFileSync("/var/tmp/linuxlab-demo/secrets/compose.env", "utf8").trim().split("\n").map((l) => l.split(/=(.*)/s).slice(0, 2)));
	const list = execFileSync("docker", ["run", "--rm", "--network", "lldemo", "-e", "S3_ACCESS_KEY=lldemo-desktops", "-e", `S3_SECRET=${env.S3_SECRET}`,
		"-v", `${new URL("../stack/s3-bucket.mjs", import.meta.url).pathname}:/s3-bucket.mjs:ro`, "node:24.12-bookworm-slim",
		"node", "/s3-bucket.mjs", "list", "http://s3:9000", process.env.LLDEMO_S3_BUCKET ?? "lab-desktops"], { encoding: "utf8" });
	log({ step: "bucket", objects: list.trim().split("\n").filter(Boolean) });
} else {
	await lena.context.close();
}
await dan.context.close();
log({ step: "blocked", requests: L.blockedRequests.length, sample: L.blockedRequests.slice(0, 5).map((b) => b.url) });
