// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// The scenes of the first video, "Linux Lab: Lena serves her first page" (script.json
// here): scenes s03 to s11 in one continuous take of two real browser windows, Lena's
// (the student) and Daniel's (the instructor), with four students online in the
// background. The core (clock, marks, voice lines, setup, capture, sync proof) is
// ../../record/director.mjs (../../record/README.md).
//
//   cd docs/.docs/demo/record && node take.mjs --video linux-lab-demo [options]
import * as L from "../../record/lib.mjs";
import * as R from "../../record/rig.mjs";
import {
	BO, CLASS, D, FAST, GAP, KEEP_LENA, LAB, LENA, PROMPT, SCENE_IDS, dan, danCmd, dp, full, lena, lenaCmd, lineId,
	lp, mark, marks, now, pause, popupGeometry, promptAfter, rand, rel, run, say, sayThen, scene, scrollOverview,
	secs, setTty, setView, shoot, sleep, splitCrops, step, take, termText, textBox, tty, typeText, until, voiceFree,
} from "../../record/director.mjs";

// ---------------------------------------------------------------- scenes

const S = Object.fromEntries(SCENE_IDS.map((id) => [id.slice(0, 3), id]));

/** s03: the lab address, the sign-in plate, the welcome form, Start, the boot screen, a new tab. */
async function s03() {
	const id = S.s03;
	const tScene = scene(id);
	full("student");
	const dlg = lena.page.locator("dialog.kw-welcome:has(#kw-welcome-title)");
	const l0 = await sayThen(lineId(id, 0), { lead: 450 });
	// The plate (the school's sign-in page) covers the window from the scene mark until the
	// line ends: the browser's start page, with the name of its maker, is not in the video.
	if (tScene !== null) marks.push({ t: tScene, type: "plate", plate: "signin", dur: Math.round((rel(l0.end) - tScene) * 1000) / 1000 });
	// Under the plate: the address bar, then the navigation 2.5 s before the line ends.
	await lp.moveDev(760, 94, FAST ? 0.1 : 0.7);
	await lp.click();
	await until(l0.end - 2500);
	const tNav = now();
	const nav = lena.page.goto(LAB, { waitUntil: "commit", timeout: 60_000 });
	step("navigation", { url: LAB });
	await nav;
	// Under the plate: the form, the Terminal window's size, the address bar loses the focus.
	await dlg.waitFor({ state: "visible", timeout: 60_000 });
	const tForm = now();
	await lena.page.waitForFunction(() => !!window.KW?.wm?.get?.("terminal-1"), null, { timeout: 60_000 });
	const geom = await L.placeTerminal(lena.page);
	await lena.page.bringToFront();
	await dlg.locator("p.note").waitFor({ state: "visible" });
	take.pointerOriginLab = await lp.calibrate(); // hidden by the plate
	await lena.page.evaluate(() => document.fonts.ready);
	const tComplete = now();
	step("welcome form", { form: rel(tForm), complete: rel(tComplete), plateEnd: rel(l0.end), terminal: geom });
	take.measured.navToForm = Math.round(tForm - tNav);
	if (!FAST && tComplete > l0.end - 100) take.warnings = [...(take.warnings ?? []), "the welcome form was not complete before the plate ended"];

	// Line 1: her name, then the recording notice.
	const l1 = await sayThen(lineId(id, 1), { lead: 450 });
	await lp.moveTo(dlg.locator("dl.who dd").first(), { fx: 0.5, fy: 0.85, dy: 6 });
	await until(l1.start + 2000);
	await lp.moveTo(dlg.locator("p.note"), { fx: 0.62, fy: 1, dy: 8 });
	await until(l1.end + 250);

	// The workshop list (a native popup), "Containers".
	const sel = dlg.locator('select[name="practice"]');
	await lp.clickOn(sel, { fx: 0.3, fy: 0.55 });
	await pause(650);
	const pop = popupGeometry(D.student);
	const options = await sel.evaluate((s) => [...s.options].map((o) => o.text));
	const idx = options.indexOf(L.WORKSHOP);
	if (pop && idx >= 0) {
		const ih = pop.h / options.length;
		await lp.moveDev(pop.x + Math.round(pop.w * 0.16), Math.round(pop.y + ih * (idx + 0.55)), FAST ? 0.1 : 0.45);
		await pause(250);
		await lp.click();
		step("workshop chosen in the popup", { popup: pop, item: idx });
	} else {
		step("no popup window found: keyboard", { pop, idx });
		for (let i = 0; i < idx; i++) { R.xdo(D.student, ["key", "Down"]); await pause(250); }
		R.xdo(D.student, ["key", "Return"]);
	}
	await pause(500);
	if ((await sel.inputValue()) !== L.WORKSHOP) throw new Error(`workshop not chosen: ${await sel.inputValue()}`);

	// Start: line 2 starts with the click.
	const start = dlg.locator('button[type="submit"]');
	await lp.moveTo(start, { fx: 0.45, fy: 0.55 });
	await pause(200);
	const l2 = await say(lineId(id, 2));
	await lp.click(60);
	const tStart = now();
	step("Start");
	await dlg.waitFor({ state: "detached", timeout: 30_000 });
	await lp.park(R.W - 90, R.H - 70);
	await L.waitForLab(lena.page);
	const tPrompt = now();
	take.measured.startToPromptMs = Math.round(tPrompt - tStart);
	step("console prompt", { startToPromptMs: take.measured.startToPromptMs });
	await say(lineId(id, 3));

	// Line 4: the "+" of the Terminal window's tab strip, a new tab "tty 1".
	const l4 = await sayThen(lineId(id, 4), { lead: 450 });
	const before = await lena.page.evaluate(() => window.KW.windows.list().map((t) => t.n));
	await lp.clickOn(lena.page.locator("#term-tab-new"));
	await lena.page.waitForFunction((b) => window.KW.windows.list().some((t) => !b.includes(t.n) && t.state === "open"), before, { timeout: 60_000 });
	setTty(await lena.page.evaluate((b) => window.KW.windows.list().find((t) => !b.includes(t.n)).n, before));
	await L.waitForPrompt(lena.page, { n: tty, timeout: 60_000 });
	const tTab = now();
	take.measured.tabName = await lena.page.evaluate((n) => window.KW.windows.list().find((t) => t.n === n).name, tty);
	take.measured.tabStream = rel(tTab);
	step("terminal tab", { n: tty, name: take.measured.tabName });
	await lp.park(R.W - 90, R.H - 70);
	if (KEEP_LENA) {
		// Rehearsal on a used machine: remove the work of the last run (visible, not a take).
		const since = (await termText(lena.page, tty)).length;
		await lena.page.keyboard.type("cd; rm -rf hello; docker rm -f hello >/dev/null 2>&1; clear\n");
		await promptAfter(lena.page, tty, 0, 120_000);
		void since;
	}
	await until(l4.end + 300);
}

/** s04: the folder, the page, cat. */
async function s04() {
	const id = S.s04;
	await until(voiceFree + 200);
	scene(id);
	await pause(500);
	await sayThen(lineId(id, 0));
	let r = await lenaCmd("mkdir hello && cd hello");
	await sayThen(lineId(id, 1), { notBefore: r.tOut + 1000 });
	r = await lenaCmd("echo '<h1>Hello, world!</h1>' > index.html");
	await sayThen(lineId(id, 2), { notBefore: r.tOut + 1000 });
	r = await lenaCmd("cat index.html");
	await say(lineId(id, 3));
	const l4 = await say(lineId(id, 4));
	await until(l4.end + 300);
}

/** s05: docker run, the wait for dockerd and the image, the container id. */
async function s05() {
	const id = S.s05;
	await until(voiceFree + 200);
	scene(id);
	await pause(500);
	await sayThen(lineId(id, 0));
	const cmd = 'docker run -d --name hello -v "$PWD":/usr/share/nginx/html:ro nginx:alpine';
	const typing = typeText(lena.page, cmd);
	const l1 = say(lineId(id, 1));
	await typing;
	await l1;
	await pause(350 + 200 * rand());
	const since = (await termText(lena.page, tty)).length;
	const tEnter = now();
	await lena.page.keyboard.press("Enter");
	step("docker run: Enter");
	// The wait in real time: lines 2 to 4 go with it.
	const w = { enter: rel(tEnter) };
	const watch = (async () => {
		for (;;) {
			const out = (await termText(lena.page, tty)).slice(since);
			if (!w.dockerd && /Unable to find image|Pulling from/.test(out)) w.dockerd = rel(now());
			if (!w.pulled && /Status: Downloaded/.test(out)) w.pulled = rel(now());
			if (/toomanyrequests/.test(out)) throw new Error("Docker Hub pull limit (toomanyrequests)");
			const lines = out.split("\n").map((l) => l.trimEnd()).filter(Boolean);
			if (lines.some((l) => /^[0-9a-f]{64}$/.test(l)) && PROMPT.test(lines.at(-1) ?? "")) { w.done = rel(now()); return now(); }
			if (/Error|error response/.test(out) && PROMPT.test(lines.at(-1) ?? "")) throw new Error(`docker run failed: ${lines.slice(-3).join(" | ")}`);
			await sleep(50);
		}
	})();
	await say(lineId(id, 2), { atLeast: tEnter + 500 });
	await say(lineId(id, 3));
	const l4 = await say(lineId(id, 4));
	const tDone = await watch;
	w.waitS = Math.round(tDone - tEnter) / 1000;
	take.measured.s05 = w;
	step("docker run: container id", w);
	shoot("s05-id", 300);
	// Hold 1.5 s on the container id (and until the last line has ended).
	await until(Math.max(tDone + 1500, l4.end + 300));
}

/** s06: curl fails, docker ps. */
async function s06() {
	const id = S.s06;
	await until(voiceFree + 200);
	scene(id);
	await pause(500);
	await sayThen(lineId(id, 0));
	const r = await lenaCmd("curl localhost:8080");
	const l1 = await say(lineId(id, 1), { atLeast: r.tOut + 500 });
	// "Let me check whether the container is still running": she types docker ps.
	await until(Math.max(l1.start + 1500, r.tOut + 1000));
	const p = await lenaCmd("docker ps");
	take.measured.dockerPs = { enter: rel(p.tEnter), out: rel(p.tOut), typing: rel(p.tType) };
	await say(lineId(id, 2), { atLeast: p.tOut + 400 });
	const l3 = await say(lineId(id, 3));
	// Out of view: Daniel's overview scrolled to the table again (Lena's row was added).
	await scrollOverview();
	await until(l3.end + 300);
}

/** s07: Daniel's overview, Lena's live terminal, the PORTS column. */
async function s07() {
	const id = S.s07;
	await until(voiceFree + 200);
	scene(id);
	full("instructor");
	await pause(500);
	const online = await L.openOverview(dan.page, BO, { online: 5 });
	take.measured.online = online;
	const row = L.studentRow(dan.page, LENA.email);
	const first = dan.page.locator("tbody tr").first();
	const l0 = await sayThen(lineId(id, 0), { lead: 450 });
	// Down the table to Lena's row, then her terminal "1" (the tab, not "Console").
	// Over the empty right part of the "Watch live" cells: not on a link (Chrome would show
	// the link's status bubble) and not on text.
	await dp.moveTo(first.locator("td").nth(2), { fx: 0.9, fy: 0.5, dur: 0.6 });
	await pause(500);
	await dp.moveTo(row.locator("td").nth(2), { fx: 0.9, fy: 0.5, dur: 0.7 });
	await pause(500);
	const btn = row.locator("button.watch-btn", { hasText: String(tty) }).filter({ hasNotText: "Console" }).first();
	await dp.moveTo(btn, { fx: 0.5, fy: 0.55, dur: 0.6 });
	await until(l0.end - 250);
	await dp.click(60);
	step("open live terminal");
	await dan.page.locator("dialog.terminal-dialog[open]").waitFor({ timeout: 15_000 });
	await dan.page.locator("dialog.terminal-dialog[open] .ap-term").first().waitFor({ timeout: 30_000 });
	await dan.page.waitForFunction(() => /80\/tcp/.test(document.querySelector("dialog.terminal-dialog[open] .screen")?.innerText ?? ""), null, { timeout: 30_000 });
	step("live terminal shows docker ps");
	await dp.park(R.W - 30, 640);
	await say(lineId(id, 1));
	await say(lineId(id, 2));
	const l3 = await say(lineId(id, 3));
	// "...that ports column together": the pointer at 80/tcp.
	await until(l3.start + 2800);
	const pos = await textBox(dan.page, "dialog.terminal-dialog[open] .ap-term", "80/tcp");
	if (pos) await dp.move(pos.x + 2, pos.y + pos.h + 3, 0.7);
	await until(l3.end + 300);
}

/** s08: Take control, the notice, the split view while Daniel types, Release control. */
async function s08() {
	const id = S.s08;
	await until(voiceFree + 200);
	scene(id);
	await pause(400);
	const dlg = dan.page.locator("dialog.terminal-dialog[open]");
	const takeBtn = dlg.getByRole("button", { name: "Take control" });
	const l0 = await sayThen(lineId(id, 0), { lead: 450 });
	await dp.moveTo(takeBtn, { fx: 0.5, fy: 0.55, dur: 0.7 });
	await until(l0.start + 0.6 * secs(lineId(id, 0)) * 1000);
	await dp.click(40);
	const tTake = now();
	step("Take control");
	await dlg.getByRole("button", { name: "Release control" }).waitFor({ timeout: 20_000 });
	await lena.page.getByText(/took control of terminal/).first().waitFor({ timeout: 10_000 });
	const tNotice = now();
	take.measured.takeControlNotice = { click: rel(tTake), shown: rel(tNotice) };
	step("notice: took control", take.measured.takeControlNotice);
	await dp.park(R.W - 30, 640, 0.5);
	await until(l0.end + 60);
	full("student");
	shoot("s08-notice-on", 700);
	const l1 = await say(lineId(id, 1));
	await until(l1.end + 250);

	const crops = await splitCrops();
	take.measured.splitCrops = crops;
	if (crops.b.y < 131 + 100) {
		// The live player's last row is high: its terminal is not full (a stream that
		// reconnected starts empty), and crop b reaches into the browser's own bar.
		take.warnings = [...(take.warnings ?? []), `crop b starts at y ${crops.b.y}: the live terminal is not full`];
		console.warn("WARN", take.warnings.at(-1));
	}
	setView({ layout: "split", a: { source: "student", crop: crops.a }, b: { source: "instructor", crop: crops.b } });
	await pause(300);
	await sayThen(lineId(id, 2), { lead: 400 });
	let r = await danCmd("# Daniel here. Look at the ports of your container:");
	await sayThen(lineId(id, 3), { notBefore: r.tOut + 1000 });
	r = await danCmd("docker port hello");
	await say(lineId(id, 4), { atLeast: r.tOut + 500 });
	await sayThen(lineId(id, 5), { notBefore: now() + 1000 });
	r = await danCmd("# Nothing is published. Add -p 8080:80 to your docker run.");
	await until(Math.max(r.tOut + 1000, voiceFree - GAP + 200));
	full("instructor");
	await pause(300);
	const l6 = await sayThen(lineId(id, 6), { lead: 350 });
	const rel_ = dlg.getByRole("button", { name: "Release control" });
	await dp.moveTo(rel_, { fx: 0.5, fy: 0.55, dur: 0.6 });
	await pause(150);
	await dp.click(40);
	const tRelease = now();
	full("student", tRelease + 100);
	step("Release control");
	await dlg.getByRole("button", { name: "Take control" }).waitFor({ timeout: 10_000 });
	await lena.page.getByText(/let go of terminal/).first().waitFor({ timeout: 10_000 });
	take.measured.releaseNotice = { click: rel(tRelease), shown: rel(now()) };
	shoot("s08-notice-off", 1000);
	await until(Math.max(now() + 2000, l6.end + 300));
}

/** s09: the fixed container and the successful request. */
async function s09() {
	const id = S.s09;
	await until(voiceFree + 100);
	scene(id);
	// Out of view: Daniel closes the live terminal; his pointer goes back to a quiet place.
	const closing = L.closePlayer(dan.page).then(() => dp.park(R.W - 40, 760, 0.3));
	await lena.page.evaluate((n) => window.KW.windows.select(n), tty);
	await pause(400);
	await sayThen(lineId(id, 0));
	let r = await lenaCmd("docker rm -f hello");
	await sayThen(lineId(id, 1), { notBefore: r.tOut + 1000 });
	r = await lenaCmd('docker run -d --name hello -p 8080:80 -v "$PWD":/usr/share/nginx/html:ro nginx:alpine');
	take.measured.dockerRunPublishedMs = Math.round(r.tOut - r.tEnter);
	await sayThen(lineId(id, 2), { notBefore: r.tOut + 1000 });
	r = await lenaCmd("curl localhost:8080");
	if (!/<h1>Hello, world!<\/h1>/.test(r.output)) throw new Error(`curl: ${r.output}`);
	const l3 = await say(lineId(id, 3), { atLeast: r.tOut + 400 });
	await closing;
	await until(l3.end + 300);
}

/** s10: the Ports applet, Open, the Browser window. */
async function s10() {
	const id = S.s10;
	await until(voiceFree + 200);
	scene(id);
	const applet = lena.page.locator("#tb-ports");
	await applet.waitFor({ state: "visible", timeout: 60_000 });
	await pause(400);
	await sayThen(lineId(id, 0), { lead: 450 });
	await lp.clickOn(applet, { dur: 0.75 });
	const open = lena.page.locator("#tb-ports-open-8080");
	await open.waitFor({ state: "visible", timeout: 30_000 });
	await pause(600);
	await lp.clickOn(open, { dur: 0.5 });
	const frame = lena.page.frameLocator("iframe[data-kw-preview]");
	await frame.locator("h1", { hasText: "Hello, world!" }).waitFor({ timeout: 60_000 });
	const tShow = now();
	step("Browser window shows the page");
	// The pointer rests inside the Browser window, below the heading.
	const ifr = await lena.page.locator("iframe[data-kw-preview]").boundingBox();
	if (ifr) await lp.move(ifr.x + ifr.width * 0.72, ifr.y + ifr.height * 0.7, 0.6);
	await say(lineId(id, 1), { atLeast: tShow + 400 });
	const l2 = await say(lineId(id, 2));
	await until(l2.end + 300);
}

/** s11: exit (out of view), Students, Lena, Play recording, the seek to docker ps. */
async function s11() {
	const id = S.s11;
	await until(voiceFree + 200);
	scene(id);
	full("instructor");
	// Out of view: Lena ends her tab, so its stream ends and the recording appears.
	await lena.page.evaluate((n) => window.KW.windows.select(n), tty);
	await typeText(lena.page, "exit", { cps: 20 });
	await lena.page.keyboard.press("Enter");
	const tExit = now();
	step("exit in Lena's tab");
	await pause(500);
	const l0 = await sayThen(lineId(id, 0), { lead: 450 });
	await dp.clickOn(dan.page.locator('.primary-nav a[href="#/students"]'), { dur: 0.7 });
	const link = dan.page.locator(`main a[href*="${encodeURIComponent(LENA.email)}"]`, { hasText: "Lena Hoffmann" }).first();
	await link.waitFor({ timeout: 30_000 });
	await pause(700);
	await dp.clickOn(link, { dur: 0.6 });
	await dan.page.locator(".profile-facts").waitFor({ timeout: 30_000 });
	step("Lena's page");
	await dp.park(R.W - 30, 560, 0.5);
	// The recording of her tab ("tty 1"): it appears once the stream has ended.
	const name = take.measured.tabName ?? "tty 1";
	const btns = dan.page.locator("li", { has: dan.page.locator(`strong:text-is("${name}")`) }).getByRole("button", { name: /^Play recording/ });
	const t0 = now();
	while ((await btns.count()) === 0) {
		if (now() - t0 > 120_000) throw new Error("no recording of the tab");
		await sleep(250);
	}
	take.measured.recordingReadyAfterExitMs = Math.round(now() - tExit);
	step("recording listed", { afterExitMs: take.measured.recordingReadyAfterExitMs });
	const btn = btns.first();
	const bb = await btn.boundingBox();
	if (bb && bb.y + bb.height > 560) {
		// Below the fold: a few wheel steps, as a hand would do.
		await dp.move(900, 380, 0.5);
		for (let i = 0; i < 12 && (await btn.boundingBox()).y + 40 > 560; i++) { R.xdo(D.instructor, ["click", "5"]); await pause(90); }
		await pause(400);
	}
	await until(l0.end - 600);
	const l1 = await sayThen(lineId(id, 1), { lead: 450 });
	await dp.clickOn(btn, { dur: 0.6 });
	const dlg = dan.page.locator("dialog.terminal-dialog[open]");
	await dlg.waitFor({ timeout: 15_000 });
	const recId = Number(new URLSearchParams(dan.page.url().split("?")[1] ?? "").get("rec"));
	const tPlay = now();
	step("Play recording", { rec: recId });
	await dlg.locator(".ap-progressbar").first().waitFor({ timeout: 15_000 });
	await dp.park(R.W - 30, 560, 0.5);
	// The moment of docker ps on the player's timeline (idle time limit 2 s, Player.vue).
	const seek = await seekPoint(recId);
	take.measured.seek = seek;
	step("seek point", seek);
	if (seek.dockerPsTyped == null) {
		// The asciinema server makes a new recording when a stream reconnects (an I/O stall
		// of the host did that once): then this recording has no "docker ps".
		take.warnings = [...(take.warnings ?? []), `recording ${recId} has no "docker ps" after the failed curl: the seek goes to 0`];
		console.warn("WARN", take.warnings.at(-1));
	}
	await until(l1.end - 200);
	const l2 = await sayThen(lineId(id, 2), { lead: 450 });
	const bar = await dlg.locator(".ap-progressbar").first().boundingBox();
	await dp.move(bar.x + bar.width * seek.fraction, bar.y + bar.height / 2, 0.7);
	await pause(200);
	await dp.click(60);
	const tSeek = now();
	step("seek click", { fraction: seek.fraction });
	await pause(600);
	take.measured.seek.elapsedShown = await dlg.locator(".ap-time-elapsed").innerText().catch(() => null);
	// Off the terminal text: the right edge, outside the dialog.
	await dp.park(R.W - 30, 700, 0.6);
	const l3 = await say(lineId(id, 3), { atLeast: tSeek + 800 });
	void tPlay;
	await until(l3.end + 1500);
	mark({ type: "end" });
	step("END");
}

/**
 * The fraction of the recording's (idle-limited) timeline at which Lena starts to type
 * "docker ps": from the cast file the backoffice serves (the player's own source).
 */
async function seekPoint(recId) {
	const res = await fetch(`${L.persona("daniel").url}api/recordings/${recId}.cast`);
	const rows = (await res.text()).split("\n").filter(Boolean);
	const head = JSON.parse(rows[0]);
	const v3 = head.version === 3;
	const limit = 2;
	let abs = 0, prev = 0, adj = 0, buf = "";
	const ev = []; // { adj, from } for each output event: its time and where its text starts in buf
	for (const row of rows.slice(1)) {
		let e;
		try { e = JSON.parse(row); } catch { continue; }
		if (!Array.isArray(e)) continue;
		abs = v3 ? abs + e[0] : e[0];
		adj += Math.min(limit, abs - prev);
		prev = abs;
		if (e[1] !== "o") continue;
		ev.push({ adj, from: buf.length });
		buf += e[2];
	}
	const at = (pos) => { let t = null; for (const x of ev) { if (x.from <= pos) t = x.adj; else break; } return t; };
	const fail = buf.indexOf("Could not connect");
	const typedPos = buf.indexOf("docker ps", fail);
	const outPos = buf.indexOf("CONTAINER ID", typedPos);
	const typed = typedPos >= 0 ? at(typedPos) : null, out = outPos >= 0 ? at(outPos) : null;
	const total = adj;
	const seek = Math.max(0, (typed ?? out ?? 0) - 1.0);
	return { castVersion: head.version, total: Math.round(total * 100) / 100, dockerPsTyped: typed, dockerPsOutput: out, at: Math.round(seek * 100) / 100,
		fraction: Math.round((seek / total) * 10000) / 10000 };
}

const SCENES = { [S.s03]: s03, [S.s04]: s04, [S.s05]: s05, [S.s06]: s06, [S.s07]: s07, [S.s08]: s08, [S.s09]: s09, [S.s10]: s10, [S.s11]: s11 };

/** After a take, on the sorted marks: the s05 time-lapse decision. */
function adjustMarks(sorted) {
	// s05: a time-lapse only when the wait is more than 8 s longer than lines 2 to 4.
	const w = take.measured.s05;
	if (w?.done) {
		const ids = [2, 3, 4].map((i) => lineId(S.s05, i));
		const linesTotal = ids.reduce((s, x) => s + secs(x), 0) + 2 * GAP / 1000;
		const wait = w.done - w.enter;
		take.measured.s05.linesTotal = Math.round(linesTotal * 100) / 100;
		if (wait > linesTotal + 8) {
			const t = Math.round((w.enter + 2) * 1000) / 1000, to = Math.round((w.done - 2) * 1000) / 1000;
			const dur = Math.round((linesTotal + 1.0) * 1000) / 1000;
			const lines = [];
			let at = 0.3;
			for (const x of ids) { lines.push({ id: x, at: Math.round(at * 1000) / 1000 }); at += secs(x) + GAP / 1000; }
			for (const x of ids) { const k = sorted.findIndex((m) => m.type === "line" && m.id === x); if (k >= 0) sorted.splice(k, 1); }
			sorted.push({ t, type: "timelapse", to, dur, lines });
			take.measured.s05.timelapse = { t, to, dur, speed: Math.round(((to - t) / dur) * 100) / 100 };
		} else take.measured.s05.timelapse = null;
	}
}

await run({ scenes: SCENES, windows: ["student", "instructor"], background: CLASS, adjustMarks });
