// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// The first UTC day of the class of "Run the service" (backoffice-tour-2): real assistant
// requests of the class, so that the LLM page shows two days. On a fresh stack after
// ../../record/prepare-class.mjs. Each student boots headless on a fresh profile, waits for
// the codewhale tab (the page installs Node.js first: minutes through the exit node) and asks
// Codewhale through `codewhale exec` in a terminal tab. Omar's key is made here too: it is
// the "older key" of the take. Prints JSON lines. Run under
// `flock /var/tmp/linuxlab-demo/stack.lock`, then save the stack's data
// (backoffice-tour-2/snapshot.sh save) for the take on the next UTC day.
import * as L from "../../record/lib.mjs";
import { UA } from "../../record/director.mjs";

const log = (o) => console.log(JSON.stringify({ t: new Date().toISOString(), ...o }));
const PLAN = [
	{ who: "lena", practice: "Containers", ua: UA.linux, questions: [
		"How do I list the containers that run on my machine? Show me with one command in a terminal.",
		"Which images does Docker keep on my machine, and how much space do they use? One command in a terminal.",
		"How do I see the last lines of a container's log? Show me on a container of mine if there is one.",
	] },
	{ who: "aina", practice: "Containers", ua: UA.mac, questions: ["How much memory is free on my machine? One command in a terminal, and explain it."] },
	{ who: "marc", practice: "Networking", ua: UA.win, questions: ["Which network interfaces does my machine have? One command in a terminal."] },
	{ who: "omar", practice: "Linux shell", ua: UA.win, questions: ["How many files are in /etc? One command in a terminal."] },
];

async function student(step) {
	const s = await L.launch(step.who, { fresh: true, userAgent: step.ua });
	const t0 = Date.now();
	await L.openLab(s.page, s.persona.url, { practice: step.practice });
	await L.waitForLab(s.page);
	let cw = null;
	while (!cw && Date.now() - t0 < 900_000) {
		cw = (await s.page.evaluate(() => window.KW.windows.list())).find((t) => t.name === "codewhale");
		if (!cw) await L.sleep(2000);
	}
	log({ step: "codewhale-tab", who: step.who, ms: Date.now() - t0, ok: !!cw });
	await L.sleep(5000);
	const n = await L.openLabTerminal(s.page, { name: "lab" });
	for (const q of step.questions) {
		const t1 = Date.now();
		const r = await L.run(s.page, `codewhale exec ${JSON.stringify(q)}`, { n, cps: 60, timeout: 300_000 }).catch((e) => ({ error: String(e) }));
		log({ step: "question", who: step.who, ms: Date.now() - t1, tail: (r.output ?? r.error ?? "").split("\n").filter((l) => l.trim()).slice(-3).join(" | ").slice(0, 300) });
		await L.run(s.page, "clear", { n, cps: 60 });
	}
	await L.sleep(8000);
	await s.context.close();
}

await Promise.all(PLAN.map((p) => student(p).catch((e) => log({ step: "failed", who: p.who, error: String(e) }))));
const llm = await (await fetch("http://localhost:4750/api/llm?days=7")).json();
log({ step: "llm", students: (llm.students ?? []).map((x) => ({ email: x.email, created: x.created, active: x.active, requests: x.usage?.requests, failed: x.usage?.failed, spend: x.usage?.spend })) });
