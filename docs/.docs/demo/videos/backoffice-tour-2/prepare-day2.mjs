// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// The second UTC day of the class of "Run the service" (backoffice-tour-2): Lena asks her
// assistant twice more, so that the LLM page shows two days of class work. Run on day 2
// (after 00:00 UTC), after `snapshot.sh restore` and before the take, under
// `flock /var/tmp/linuxlab-demo/stack.lock`. Lena boots headless on a fresh profile (the
// page installs Node.js first: minutes), asks through `codewhale exec` in a terminal tab and
// closes. Prints JSON lines, the last one the usage of the last 7 days by student.
import * as L from "../../record/lib.mjs";
import { UA } from "../../record/director.mjs";

const log = (o) => console.log(JSON.stringify({ t: new Date().toISOString(), ...o }));
const QUESTIONS = [
	"How do I stop and remove a container named test? Explain the two commands.",
	"Which port does a container publish? Show me how to check it with one command in a terminal.",
];

const s = await L.launch("lena", { fresh: true, userAgent: UA.linux });
const t0 = Date.now();
await L.openLab(s.page, s.persona.url, { practice: "Containers" });
await L.waitForLab(s.page);
let cw = null;
while (!cw && Date.now() - t0 < 900_000) {
	cw = (await s.page.evaluate(() => window.KW.windows.list())).find((t) => t.name === "codewhale");
	if (!cw) await L.sleep(2000);
}
log({ step: "codewhale-tab", ms: Date.now() - t0, ok: !!cw });
await L.sleep(5000);
// One new terminal tab per question, selected before typing: the codewhale tab can take the
// keyboard back, and the question would go to it.
for (const [i, q] of QUESTIONS.entries()) {
	const n = await L.openLabTerminal(s.page, { name: `lab${i + 1}` });
	await s.page.evaluate((n) => window.KW.windows.select(n), n);
	await L.sleep(500);
	const t1 = Date.now();
	const r = await L.run(s.page, `codewhale exec ${JSON.stringify(q)}`, { n, cps: 60, timeout: 300_000 }).catch((e) => ({ error: String(e) }));
	log({ step: "question", ms: Date.now() - t1, tail: (r.output ?? r.error ?? "").split("\n").filter((l) => l.trim()).slice(-3).join(" | ").slice(0, 300) });
}
await L.sleep(8000);
await s.context.close();
const llm = await (await fetch("http://localhost:4750/api/llm?days=7")).json();
log({ step: "llm", days: llm.days, students: (llm.students ?? []).map((x) => ({ email: x.email, created: x.created, active: x.active, requests: x.usage?.requests, failed: x.usage?.failed })) });
process.exit(0);
