// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Checks the catalogue page build (stack item W8), headless, from a fresh profile
// of Lena (--runs N times, default 1): the version in the top bar, the launcher's groups,
// one click on the text editor (l3afpad: the installer window, then the editor's Wayland
// window; the time from the click), htop (its own Terminal window, no install) and the
// Kubernetes tile (dim or not, and its tooltip). Run under
// `flock /var/tmp/linuxlab-demo/stack.lock`. Prints JSON lines.
import * as L from "./lib.mjs";

const args = process.argv.slice(2);
const runs = Number(args[args.indexOf("--runs") + 1] || 1);
const log = (o) => console.log(JSON.stringify({ t: new Date().toISOString(), ...o }));

for (let run = 0; run < runs; run++) {
	const lena = await L.launch("lena", { fresh: true, hideBrand: true });
	const p = lena.page;
	await L.openLab(p, lena.persona.url);
	await L.waitForLab(p);
	// The codewhale tab comes in front about 13 s after the first boot: wait for it first.
	await p.waitForFunction(() => window.KW.windows.list().some((t) => t.name === "codewhale"), null, { timeout: 90_000 });
	await L.sleep(1500);
	const version = await p.evaluate(() => document.body.innerText.match(/\bv\d+\.\d+\.\d+\S*/)?.[0] ?? null);
	await p.click("#dock-launcher");
	await L.sleep(1500);
	const folders = await p.$$eval("#launcher [data-folder]", (es) => es.map((e) => e.getAttribute("data-folder")));
	const apps = await p.$$eval("#launcher-grid [data-app]", (es) => es.map((e) => e.getAttribute("data-app")));
	log({ run, step: "launcher", version, folders: folders.length, folderIds: folders, systemApps: apps });

	/** Opens a folder and returns its tile of `app`. */
	const tile = async (folder, app) => {
		await p.click(`#launcher [data-folder="${folder}"]`);
		await L.sleep(1000);
		return p.locator(`#launcher [data-app="${app}"]`).first();
	};
	// Kubernetes: dim or not, and why.
	const k = await tile("linux", "k3s");
	const k3s = { dim: await k.getAttribute("aria-disabled"), tooltip: await k.getAttribute("title") };
	// htop: in the image, its own Terminal window.
	const before = await p.evaluate(() => window.KW.wm.list().map((w) => w.id));
	const h = p.locator(`#launcher [data-app="htop"]`).first();
	const ht = Date.now();
	await h.click();
	let htop = null;
	while (Date.now() - ht < 20_000 && !htop) {
		const ws = await p.evaluate((b) => window.KW.wm.list().filter((w) => !b.includes(w.id)).map((w) => ({ id: w.id, title: w.title })), before);
		if (ws.length) htop = { ms: Date.now() - ht, windows: ws };
		else await L.sleep(250);
	}
	log({ run, step: "linux-group", k3s, htop, cpus: await p.evaluate(() => navigator.hardwareConcurrency) });
	await p.keyboard.press("Escape");
	// The text editor: one click, the installer, the editor's window.
	await p.click("#dock-launcher");
	await L.sleep(1000);
	const before2 = await p.evaluate(() => window.KW.wm.list().map((w) => w.id));
	const e = await tile("desktop", "l3afpad");
	const t0 = Date.now();
	await e.click();
	const seen = [];
	let editor = null;
	while (Date.now() - t0 < 600_000 && !editor) {
		const ws = await p.evaluate((b) => window.KW.wm.list().filter((w) => !b.includes(w.id)).map((w) => ({ id: w.id, title: w.title })), before2);
		const wl = await p.evaluate(() => (window.KW.wayland?.windows?.() ?? []).map((w) => w.title ?? w.appId ?? String(w)));
		for (const w of ws) if (!seen.some((s) => s.id === w.id)) { seen.push(w); log({ run, step: "window", ms: Date.now() - t0, ...w }); }
		if (wl.some((x) => /l3afpad|untitled/i.test(String(x)))) editor = { ms: Date.now() - t0, wayland: wl };
		else await L.sleep(500);
	}
	const installerLog = await p.evaluate(() => [...document.querySelectorAll("pre, .log, [role=log]")].map((e) => e.textContent).join("\n").slice(-600));
	log({ run, step: "editor", editor, installerLogTail: installerLog });
	await lena.context.close();
}
