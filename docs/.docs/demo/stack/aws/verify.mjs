#!/usr/bin/env node
// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 Oriol Rius
//
// The verification of the cloud sandbox (scope W6) on the running demo stack, with the real
// handlers: the instructor's calls go through proxy.mjs's port 4750 (Daniel), the student
// card's call through each student's port (4751 Lena, 4752 Aina), the take steps to the mock
// (127.0.0.1:4770). The block check counts the entries of this run; GET /_demo/blocked
// gives the totals since the mock started (zero before a take). It changes the mock's state and the backoffice's database (an approval,
// scans, a credentials request), and leaves the mock in the scene "backoffice" (Lena's
// request waits). Before a take, start from clean data (README.md, "Before the takes").
//
//   node verify.mjs            prints one line for each check; exit 1 when one fails
//
// Env: AWSSIM_URL, BACKOFFICE_URL, LENA_URL, AINA_URL, BACKOFFICE_DB (the SQLite file, read
// only, for the audit check).

import { DatabaseSync } from "node:sqlite";

const MOCK = process.env.AWSSIM_URL ?? "http://127.0.0.1:4770";
const BO = process.env.BACKOFFICE_URL ?? "http://127.0.0.1:4750";
const LENA = process.env.LENA_URL ?? "http://127.0.0.1:4751";
const AINA = process.env.AINA_URL ?? "http://127.0.0.1:4752";
const DB = process.env.BACKOFFICE_DB ?? "/var/tmp/linuxlab-demo/data/backoffice/backoffice.db";
const MARC_ACCT = "100000000001";
const LENA_ACCT = "100000000003";

let failed = 0;
const check = (ok, what, detail = "") => {
	if (!ok) failed++;
	console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail ? `: ${detail}` : ""}`);
};
const info = (what) => console.log(`      ${what}`);

async function call(method, url, body) {
	const r = await fetch(url, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
	const text = await r.text();
	if (!r.ok) throw new Error(`${method} ${url}: HTTP ${r.status}: ${text.slice(0, 200)}`);
	return text ? JSON.parse(text) : null;
}
const get = (u) => call("GET", u);
const post = (u, b) => call("POST", u, b);
const card = async (base) => (await get(`${base}/api/student/aws`)).leases?.[0] ?? null;
const money = (v) => (v == null ? "-" : `$${Number(v).toFixed(2)}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const blocked0 = await get(`${MOCK}/_demo/blocked`);
const calls0 = (await get(`${MOCK}/_demo/state`)).awsCalls;

// The backoffice files: Lena's request waits; Daniel's earlier credentials request on Marc's account.
await post(`${MOCK}/_demo/reset?scene=backoffice`);
await post(`${BO}/api/aws/refresh`);
await post(`${BO}/api/aws/accounts/${MARC_ACCT}/scan`);
await post(`${BO}/api/aws/accounts/${MARC_ACCT}/credentials`, {});

let lena = await card(LENA);
check(lena?.status === "PendingApproval" && !lena.detail, "Lena's card before the approval: the request waits", lena && `${lena.status}, ${lena.template}`);
let aws = await get(`${BO}/api/aws`);
check(aws.session?.connected && aws.session.user?.displayName === "Daniel Reyes", "AWS page: signed in with no browser (token mode)", `${aws.session?.user?.displayName} (${aws.session?.user?.roles?.join(", ")})`);
const req = aws.pending?.find((p) => p.email === "lena.hoffmann@campus.example");
check(!!req, "AWS page: Lena's request to review", req && `${req.template}, budget ${money(req.maxSpend)}, ${req.hours} h, "${req.comments}"`);
check(aws.withoutAccess === 1 && !aws.leases.some((l) => l.email === "aina.puig@campus.example"), "AWS page: Aina's lease is not in the table; the count line says 1", `withoutAccess ${aws.withoutAccess}`);

// O5: approve with the backoffice's own route (the Approve button), then the card's own call.
const t0 = Date.now();
await post(`${BO}/api/aws/leases/review`, { leaseId: req.leaseId, action: "Approve" });
let seen = null;
for (let i = 0; i < 35; i++) {
	lena = await card(LENA);
	if (lena?.status === "Active") {
		seen = Date.now() - t0;
		break;
	}
	await sleep(2000);
}
check(seen != null && lena.accountId === LENA_ACCT, "Approve: lease active, and Lena's card call gives it (no reload of the backoffice)", seen != null ? `Active ${seen} ms after the approval, account ${lena.accountId}, ${money(lena.cost)} of ${money(lena.maxSpend)}` : `still ${lena?.status}`);
info("The card polls every 60 s (AwsWidget.tsx), so the page shows it at its next poll, within 1 minute.");
aws = await get(`${BO}/api/aws`);
check(!aws.pending.some((p) => p.email === "lena.hoffmann@campus.example") && aws.leases.some((l) => l.email === "lena.hoffmann@campus.example" && l.status === "Active"), "AWS page: the request left the list; Lena's lease is in the active leases");

try {
	const db = new DatabaseSync(DB, { readOnly: true });
	const uuid = JSON.parse(Buffer.from(req.leaseId, "base64url").toString()).uuid;
	const row = db.prepare("SELECT at, who, action, target, detail FROM aws_audit WHERE action = 'approve' AND target = ? ORDER BY id DESC LIMIT 1").get(`lease:${uuid}`);
	check(!!row, "Audit table: the approval with the lease as its target", row && `${row.at} ${row.who} ${row.action} ${row.target} (${row.detail})`);
	db.close();
} catch (e) {
	check(false, "Audit table: the approval with the lease as its target", e.message);
}

// Marc's account page: the scanned account.
const acct = await get(`${BO}/api/aws/accounts/${MARC_ACCT}`);
const sc = acct.scan;
const nonZero = (sc?.cost?.daily ?? []).filter((d) => d.amount > 0).length;
check(sc?.cost?.daily?.length > 1 && nonZero > 1, "Marc's account: spend by day", `${sc?.cost?.daily?.length} days, ${nonZero} with spend, this month ${money(sc?.cost?.mtd)}`);
check(sc?.cost?.byService?.length > 1, "Marc's account: spend by service", sc?.cost?.byService?.map((l) => `${l.key} ${money(l.last30)}`).join("; "));
check(sc?.cost?.byRegion?.length > 1, "Marc's account: spend by region", sc?.cost?.byRegion?.map((l) => `${l.key} ${money(l.last30)}`).join("; "));
check(!!sc?.at && !!sc?.costAt, "Marc's account: scan time and cost time", `scan ${sc?.at}, cost ${sc?.costAt}`);
const active = (sc?.resources ?? []).filter((r) => r.active);
check(active.length === 1, "Marc's account: one resource that bills now", active.map((r) => `${r.service} ${r.type} ${r.name || r.id} ${r.region}`).join("; ") + ` (${sc?.resources?.length} resources in all)`);
check((sc?.activity ?? []).length >= 1, "Marc's account: recent activity (write events)", `${sc?.activity?.length} events, newest ${sc?.activity?.[0]?.name} by ${sc?.activity?.[0]?.user}`);
check(!sc?.errors, "Marc's account: the scan has no error", JSON.stringify(sc?.errors ?? {}));
const cred = (acct.audit ?? []).find((a) => a.action === "credentials" && a.who === "daniel.reyes");
check(!!cred, '"Your actions on this account": Daniel\'s credentials request', cred && `${cred.at} ${cred.action} ${cred.detail}`);

// Aina: the spend only.
const aina = await card(AINA);
check(aina?.status === "Active" && !aina.detail && !aina.scan, "Aina's card: the total against the budget, no detail (the note on the spend only)", aina && `${money(aina.cost)} of ${money(aina.maxSpend)}, detail ${aina.detail}`);

// The console files: no lease, then R8's step.
await post(`${MOCK}/_demo/reset?scene=console`);
await post(`${BO}/api/aws/refresh`);
lena = await card(LENA);
check(lena === null, "Console files: Lena has no lease", lena ? lena.status : "no lease");
await post(`${MOCK}/_demo/lena-active`);
await post(`${BO}/api/aws/refresh`);
await post(`${BO}/api/aws/accounts/${LENA_ACCT}/scan`);
lena = await card(LENA);
const ls = lena?.scan;
check(
	lena?.status === "Active" && lena.detail && ls?.byService?.length > 0 && ls?.active >= 1 && !!ls?.at,
	"R8: Lena's card after the step: active, time left, spend of the budget, by service, resources, scan time",
	lena && `${money(lena.cost)} of ${money(lena.maxSpend)}, ends ${lena.expiration}; ${ls?.byService?.map((l) => `${l.key} ${money(l.mtd)}`).join("; ")}; ${ls?.active} running (${ls?.resources?.map((r) => `${r.service} ${r.name || r.id}`).join(", ")}); scanned ${ls?.at}`,
);

// Leave the start state of the backoffice files.
await post(`${MOCK}/_demo/reset?scene=backoffice`);
await post(`${BO}/api/aws/refresh`);

const blocked = await get(`${MOCK}/_demo/blocked`);
const calls = (await get(`${MOCK}/_demo/state`)).awsCalls;
check(calls > calls0, "The AWS calls of the scans went to the mock", `${calls - calls0} calls in this run`);
const newDNS = blocked.dnsQueries - blocked0.dnsQueries;
const newConn = blocked.connections - blocked0.connections;
check(newDNS === 0 && newConn === 0, "No call to a real AWS host during this run (the block log)", `${newDNS} AWS names asked, ${newConn} connections; since the mock started: ${blocked.dnsQueries} and ${blocked.connections}`);
console.log(failed ? `${failed} checks failed` : "all checks passed");
process.exit(failed ? 1 : 0);
