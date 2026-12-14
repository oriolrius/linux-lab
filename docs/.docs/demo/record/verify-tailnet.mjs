// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Checks the private network of the local stack (stack item W5) on the real rig
// (Lena :91, Daniel :92, Aina :93; real Chrome with the demo CA, no capture):
//   1. Lena and Aina boot: their page joins the local headscale (the network state), and the
//      backoffice's Tailnet data lists two student machines online.
//   2. Lena serves a page on port 8080 in her machine; Daniel's Chrome opens it by the
//      machine's tailnet name (through his client, ../stack ts-daniel): the status.
//   3. Aina's request to Lena's machine gets no answer, and Aina's device list has no student.
//   4. Lena's exit node; her ping and traceroute to the test server (server.campus.example),
//      a ping to a private address of the stack (it must fail).
//   5. The browsers are fresh profiles: after an earlier run, the students' machines keep
//      their names and addresses (the backoffice gives the kept identity), and the students'
//      join keys do not grow (the "students" of the Tailnet data, before and after).
// Run under `flock /var/tmp/linuxlab-demo/stack.lock`, on a running stack. Prints JSON lines.
import * as L from "./lib.mjs";
import * as R from "./rig.mjs";

const log = (o) => console.log(JSON.stringify({ t: new Date().toISOString(), ...o }));
const BO = "http://localhost:4750";
const LAB = `https://${R.HOSTS.lab.name}/`;
const DISP = { student: 91, instructor: 92, aina: 93 }, CDP = { student: 9341, instructor: 9342, aina: 9343 };

process.on("exit", () => R.killAll());
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => process.exit(1)); // the browsers go with the run
/** The last k lines of a command's output, without the prompt's lines. */
const tail = (r, k = 4) => (r?.output ?? "").split("\n").map((l) => l.trim()).filter((l) => l && l !== "$" && !/user@unkernel/.test(l)).slice(-k).join(" | ");
for (const d of Object.values(DISP)) await R.startXvfb(d);
const lena = await R.startChrome("lena", DISP.student, CDP.student, { fresh: true, url: "about:blank" });
const aina = await R.startChrome("aina", DISP.aina, CDP.aina, { fresh: true, url: "about:blank" });
const dan = await R.startChrome("daniel", DISP.instructor, CDP.instructor, { fresh: true, url: "about:blank" });

/** The page's tailnet items as the person sees them (the top bar and its panel): their text. */
const tsView = (p) => p.evaluate(() => [...document.querySelectorAll('[id*="tailscale" i], [class*="tailscale" i], [aria-label*="tailscale" i], [title*="tailnet" i]')]
	.map((e) => (e.getAttribute("aria-label") || e.getAttribute("title") || e.textContent || "").trim().replace(/\s+/g, " ").slice(0, 160)).filter(Boolean).slice(0, 6));
/** The backoffice's Tailnet data (GET /api/tailnet). */
const tailnet = async () => (await fetch(`${BO}/api/tailnet`)).json();
const boot = async (c, who, email) => {
	const t0 = Date.now();
	await L.openLab(c.page, LAB);
	await L.waitForLab(c.page);
	let node = null;
	while (Date.now() - t0 < 120_000) {
		node = ((await tailnet()).nodes ?? []).find((n) => n.email === email && n.online) ?? null;
		if (node) break;
		await L.sleep(1000);
	}
	// The codewhale tab opens a few seconds after the boot and takes the keyboard: wait for it
	// before any typing.
	const t2 = Date.now();
	while (Date.now() - t2 < 90_000 && !(await c.page.evaluate(() => window.KW.windows.list().some((t) => t.name === "codewhale")))) await L.sleep(500);
	log({ step: "boot", who, onlineMs: node ? Date.now() - t0 : null, node: node && { name: node.name, ipv4: node.ipv4, tags: node.tags }, page: await tsView(c.page) });
	return node;
};
const before = (await tailnet()).students ?? null;
await Promise.all([boot(lena, "lena", L.persona("lena").email), boot(aina, "aina", L.persona("aina").email)]);

// 1. The backoffice's Tailnet data.
const tn = await tailnet();
const nodes = (tn.nodes ?? []).map((n) => ({ name: n.name, email: n.email || null, ipv4: n.ipv4, online: n.online, tags: n.tags, user: n.user, approved: n.approved }));
log({ step: "backoffice-tailnet", url: tn.url, domain: tn.domain, studentsOnline: nodes.filter((n) => n.email && n.online).length, nodes });
const lenaNode = nodes.find((n) => n.email === L.persona("lena").email);
const lenaIP = lenaNode?.ipv4;
const lenaHost = lenaNode && `${lenaNode.name}.${R.TAILNET_DOMAIN}`;

// 2. Lena's page on :8080; Daniel opens it by name.
const nL = await L.openLabTerminal(lena.page, { name: "net" });
/** A command in terminal n of a page, that terminal selected first (a short timeout). */
const run = async (page, n, cmd, timeout = 60_000) => {
	await page.evaluate((n) => window.KW.windows.select(n), n);
	return L.run(page, cmd, { n, timeout });
};
const tools = await run(lena.page, nL, "command -v python3 curl ping traceroute | tr '\\n' ' '; echo");
log({ step: "lena-tools", out: tail(tools, 1) });
await run(lena.page, nL, "mkdir -p /tmp/site && echo '<h1>Lena site</h1>' > /tmp/site/index.html && (cd /tmp/site && nohup python3 -m http.server 8080 >/dev/null 2>&1 &)");
await L.sleep(2000);
let danStatus = null, danText = null;
if (lenaHost) {
	for (let i = 0; i < 5 && danStatus !== 200; i++) {
		try {
			const r = await dan.page.goto(`http://${lenaHost}:8080/`, { timeout: 20_000 });
			danStatus = r?.status() ?? null;
			danText = (await dan.page.textContent("body").catch(() => ""))?.trim().slice(0, 80);
		} catch (e) { danStatus = String(e.message).split("\n")[0].slice(0, 120); await L.sleep(3000); }
	}
}
log({ step: "daniel-opens-lena", url: lenaHost && `http://${lenaHost}:8080/`, status: danStatus, text: danText });

// 3. Aina: no answer from Lena's machine, no student in her device list.
const nA = await L.openLabTerminal(aina.page, { name: "net" });
const ainaTry = lenaIP ? await run(aina.page, nA, `curl -s -m 8 -o /dev/null -w '%{http_code}\\n' http://${lenaIP}:8080/; echo exit=$?`, 30_000) : null;
// Aina's tailnet names come from her netmap: a student's name must not resolve, Daniel's must.
const ainaNames = await run(aina.page, nA, `timeout 10 getent hosts ${lenaHost} || echo "no ${lenaNode?.name}"; timeout 10 getent hosts daniel-laptop.${R.TAILNET_DOMAIN} || echo "no daniel"`, 60_000);
log({ step: "aina-isolated", target: lenaIP, out: tail(ainaTry, 2), names: tail(ainaNames, 2), page: await tsView(aina.page) });

// 4. Lena's exit node, ping and traceroute.
const lv = await tsView(lena.page);
const lenaNames = await run(lena.page, nL, `timeout 10 getent hosts lab-exit.${R.TAILNET_DOMAIN}; timeout 10 getent hosts daniel-laptop.${R.TAILNET_DOMAIN}; ip route | head -3`, 60_000);
const ping = await run(lena.page, nL, "ping -c 3 -W 2 server.campus.example; echo exit=$?", 30_000);
const trace = await run(lena.page, nL, "traceroute -n -w 2 -q 1 -m 6 server.campus.example; echo exit=$?", 60_000);
const http = await run(lena.page, nL, "curl -s -m 8 http://server.campus.example/; echo exit=$?", 30_000);
const priv = await run(lena.page, nL, "ping -c 2 -W 2 10.47.0.10; echo exit=$?", 30_000);
log({ step: "lena-exit", page: lv, names: tail(lenaNames, 5), ping: tail(ping), traceroute: tail(trace, 7), http: tail(http, 2), pingPrivate: tail(priv) });
log({ step: "students-keys", before, after: (await tailnet()).students ?? null });
log({ step: "blocked", requests: L.blockedRequests.length });
for (const c of [lena, aina, dan]) await c.browser.close().catch(() => {});
process.exit(0);
