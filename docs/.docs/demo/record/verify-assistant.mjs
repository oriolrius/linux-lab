// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Checks the assistant of the local stack (stack item W4), headless. Lena boots
// (fresh profile unless --keep); her page sets Codewhale up with her own key of the stack's
// LiteLLM and opens the `codewhale` tab. Then, --runs N times (default 3), a terminal tab runs
// `codewhale exec "<question>"` (--question to change it) and the check watches the
// terminals of Lena's page but the asking one and the codewhale tab, new or open before
// (only the text after the question counts; the kwterm MCP server: type_in_terminal):
//   - typed: the commands that the agent typed in a terminal that Lena sees;
//   - firstTypedMs: Enter of the question to the first typed command;
//   - totalMs: Enter to the prompt after `codewhale exec`.
// --tui: one more run in the `codewhale` tab itself (the scene's way): the question is typed
// into the TUI. At the end it reads Lena's usage from the backoffice (GET /api/llm, which
// reads the local LiteLLM) and the local LiteLLM's spend for her key.
// --talk: Daniel (headless, the backoffice) opens Lena's page, clicks "Talk to Codewhale" and
// sends a request; the check watches Lena's terminals for the commands the agent types.
// --revoke: Daniel revokes Lena's key (the backoffice's DELETE /api/llm/keys/<email>, the
// action of "Revoke key"); her next `codewhale exec` must fail; then a cold boot (the page
// again): a new key, "active", the usage kept (GET /api/llm).
// Run under `flock /var/tmp/linuxlab-demo/stack.lock`. Prints JSON lines.
import * as L from "./lib.mjs";
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i < 0 ? def : args[i + 1]; };
const runs = Number(opt("--runs", 3));
const question = opt("--question", "Which processes use the most memory in my machine right now? Show me in a terminal, one command at a time, and explain what you see.");
const log = (o) => console.log(JSON.stringify({ t: new Date().toISOString(), ...o }));
const BO = "http://localhost:4750";
const master = readFileSync("/var/tmp/linuxlab-demo/secrets/litellm_master_key", "utf8").trim();

const lena = await L.launch("lena", { fresh: !args.includes("--keep") });
let t0 = Date.now();
await L.openLab(lena.page, lena.persona.url);
await L.waitForLab(lena.page);
const list = () => lena.page.evaluate(() => window.KW.windows.list());
let cw = null;
while (!cw && Date.now() - t0 < 120_000) {
	cw = (await list()).find((t) => t.name === "codewhale");
	if (!cw) await L.sleep(500);
}
log({ step: "codewhale-tab", ms: Date.now() - t0, tab: cw });

/**
 * The terminals the agent may type in: all but the asking tab and the codewhale tab, each
 * with its text after `before` (a map number -> text length when the question went).
 */
async function agentTerms(before) {
	return lena.page.evaluate(({ b, skip }) => window.KW.windows.list().filter((t) => !skip.includes(t.n))
		.map((t) => ({ ...t, isNew: !(t.n in b), text: window.KW.windows.text(t.n).slice(b[t.n] ?? 0) })), { b: before, skip: [tab, cw?.n] });
}
const lengths = () => lena.page.evaluate(() => Object.fromEntries(window.KW.windows.list().map((t) => [t.n, window.KW.windows.text(t.n).length])));
/** The commands typed in the agent's terminals: lines after a prompt "$ ". */
const typed = (terms) => terms.flatMap((t) => t.text.split("\n").map((l) => l.match(/\$ (\S.*)$/)?.[1]).filter(Boolean));

const results = [];
const tab = await L.openLabTerminal(lena.page, { name: "ask" });
for (let i = 0; i < runs; i++) {
	await lena.page.evaluate((n) => window.KW.windows.select(n), tab);
	await L.run(lena.page, "clear", { cps: 60 });
	const before = await lengths();
	const cmd = `codewhale exec ${JSON.stringify(question)}`;
	await L.typeHuman(lena.page, cmd, { cps: 80, enter: false });
	const since = (await L.termText(lena.page, tab)).length;
	await lena.page.keyboard.press("Enter");
	t0 = Date.now();
	let first = null;
	for (;;) {
		const terms = await agentTerms(before);
		if (first == null && typed(terms).length) first = Date.now() - t0;
		const out = (await L.termText(lena.page, tab)).slice(since);
		const lines = out.split("\n").map((l) => l.trimEnd()).filter(Boolean);
		if (lines.length > 1 && /(\$|#)\s*$/.test(lines.at(-1))) break;
		if (Date.now() - t0 > 300_000) { log({ step: "timeout", run: i }); break; }
		await L.sleep(500);
	}
	const terms = await agentTerms(before);
	const answer = (await L.termText(lena.page, tab)).slice(since);
	const used = terms.filter((t) => typed([t]).length);
	const r = { run: i, firstTypedMs: first, totalMs: Date.now() - t0, agentTerminals: used.map((t) => `${t.name}${t.isNew ? " (new)" : ""}`), typed: typed(terms),
		answerTail: answer.split("\n").filter((l) => l.trim()).slice(-6).join(" | ").slice(0, 600) };
	results.push(r);
	log({ step: "run", ...r });
	// Close the agent's terminals, so the next run starts the same way.
	for (const t of terms.filter((t) => t.isNew)) await lena.page.evaluate((n) => window.KW.windows.close?.(n, { force: true }), t.n).catch(() => {});
}
const ok = results.filter((r) => r.typed.length > 0);
const med = (a) => { const s = a.filter((x) => x != null).sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
log({ step: "summary", runs: results.length, withTypedCommand: ok.length, medianFirstTypedMs: med(results.map((r) => r.firstTypedMs)) });

if (args.includes("--tui")) {
	const before = await lengths();
	await lena.page.evaluate((n) => window.KW.windows.select(n), cw.n);
	await L.sleep(1000);
	await L.typeHuman(lena.page, question, { cps: 40, enter: false });
	await lena.page.keyboard.press("Enter");
	t0 = Date.now();
	let first = null;
	while (Date.now() - t0 < 180_000) {
		if (typed(await agentTerms(before)).length) { first = Date.now() - t0; break; }
		await L.sleep(500);
	}
	await L.sleep(30_000);
	const terms = await agentTerms(before);
	log({ step: "tui", firstTypedMs: first, typed: typed(terms), tuiTail: (await L.termText(lena.page, cw.n)).split("\n").filter((l) => l.trim()).slice(-12).join(" | ").slice(0, 900) });
}

const dan = await L.launch("daniel", { viewport: { width: 1280, height: 800 } });
const enc = encodeURIComponent(lena.persona.email);
const llmMe = async () => ((await (await dan.page.request.get(`${BO}/api/llm?days=2`)).json()).students ?? []).find((x) => x.email === lena.persona.email) ?? null;
const brief = (x) => x && { alias: x.alias, created: x.created, active: x.active, requests: x.usage?.requests, cost: x.usage?.cost ?? x.usage?.spend };

if (args.includes("--talk")) {
	await dan.page.goto(`${BO}/#/students/${enc}`);
	const talk = dan.page.getByRole("button", { name: "Talk to Codewhale" });
	await talk.waitFor({ state: "visible", timeout: 60_000 });
	await talk.click();
	const box = dan.page.locator("#say-box");
	await box.waitFor({ state: "visible", timeout: 30_000 });
	await dan.page.waitForFunction(() => !document.querySelector("#say-box")?.disabled, null, { timeout: 30_000 });
	const before = await lengths();
	await box.fill("Show the disk usage of this machine in a terminal, one command, and tell me what you see.");
	await box.press("Enter");
	t0 = Date.now();
	let first = null;
	while (Date.now() - t0 < 180_000) {
		if (typed(await agentTerms(before)).length) { first = Date.now() - t0; break; }
		await L.sleep(500);
	}
	await L.sleep(15_000);
	const terms = await agentTerms(before);
	log({ step: "talk", firstTypedMs: first, typed: typed(terms), controlError: await dan.page.locator(".control-error").textContent().catch(() => null) });
	await dan.page.getByRole("button", { name: "Close" }).click().catch(() => {});
}

if (args.includes("--revoke")) {
	const was = await llmMe();
	const del = await dan.page.request.delete(`${BO}/api/llm/keys/${enc}`);
	const after = await llmMe();
	await lena.page.evaluate((n) => window.KW.windows.select(n), tab);
	await L.run(lena.page, "clear", { cps: 60 });
	const since = (await L.termText(lena.page, tab)).length;
	const r = await L.run(lena.page, 'codewhale exec "Say hello in three words."', { n: tab, cps: 80, timeout: 180_000 });
	const out = (await L.termText(lena.page, tab)).slice(since);
	log({ step: "revoke", status: del.status(), before: brief(was), after: brief(after), nextRequestMs: r.ms,
		nextRequestTail: out.split("\n").map((l) => l.trim()).filter((l) => l && !/user@unkernel|^\$/.test(l)).slice(-4).join(" | ").slice(0, 400) });
	// Cold boot: the page again (the same profile), the boot asks for the key again.
	t0 = Date.now();
	await L.openLab(lena.page, lena.persona.url);
	await L.waitForLab(lena.page);
	let now = null;
	while (Date.now() - t0 < 120_000) {
		now = await llmMe();
		if (now?.active) break;
		await L.sleep(2000);
	}
	log({ step: "cold-boot", ms: Date.now() - t0, key: brief(now), newKey: !!now && now.created !== was?.created });
}

// The usage: the backoffice's LLM page (its data) and the local LiteLLM's own spend.
await L.sleep(5000);
const llm = await (await dan.page.request.get(`${BO}/api/llm?days=2`)).json();
log({ step: "backoffice-llm", totals: llm.totals ?? llm.total ?? null, students: (llm.students ?? []).map((s) => ({ email: s.email, ...(s.usage ?? s) })).slice(0, 5) });
const sp = await (await dan.page.request.get("http://localhost:4756/global/spend/keys?limit=10", { headers: { authorization: `Bearer ${master}` } })).json().catch((e) => ({ error: String(e) }));
log({ step: "litellm-spend", keys: Array.isArray(sp) ? sp.map((k) => ({ alias: k.key_alias, spend: k.total_spend ?? k.spend })) : sp });
await dan.context.close();
await lena.context.close();
log({ step: "blocked", requests: L.blockedRequests.length, sample: L.blockedRequests.slice(0, 5).map((b) => b.url) });
