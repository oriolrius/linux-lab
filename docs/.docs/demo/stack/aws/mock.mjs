// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 Oriol Rius
//
// The AWS mock of the local demo stack: a local simulation of the AWS Innovation Sandbox
// (ISB) and of the AWS services the backoffice reads, with state. No real AWS account,
// invented amounts (data.mjs). The demo backoffice (compose.aws.yaml) calls it through its
// endpoint settings and its token mode (deploy/README.md, AWS):
//
//   - ISB API (ISB_PORTAL=http://awssim:4770, /api/...): leases of every user, a lease
//     request, review (Approve or Deny), lease templates, configuration (regions, budgets).
//   - Access portal API (ISB_SSO_URL=http://awssim:4770/sso): the accounts where the
//     instructor has a role, the roles, temporary credentials.
//   - AWS services (AWS_ENDPOINT_URL=http://awssim:4770): Cost Explorer (cost by day, by
//     service and by region), EC2, ELB, RDS, Lambda, EKS, ECS, SageMaker, DynamoDB,
//     ElastiCache, OpenSearch, S3, the tagging API (Smithy RPC v2 CBOR) and CloudTrail, for
//     the account of the credentials (the key id names it) and the region of the request's
//     signature.
//   - The console link (AWS_SIGNIN_URL, AWS_CONSOLE_URL): a page that says it is a simulation.
//   - /_demo/...: the steps of the takes (reset to a scene, Lena's active lease, a request)
//     and the block log.
//
// The block: the backoffice's DNS server is this process (DNS_PORT, compose.aws.yaml
// `dns:`). It answers every AWS name (BLOCKED below) with this container's address, and
// forwards every other name to Docker's resolver. A connection to that address on port 80
// or 443 is a call to a real AWS host that the settings missed: the mock logs it ("BLOCK")
// and closes it. GET /_demo/blocked gives the counts; zero is the proof that no call went
// to AWS. Signatures are not checked; the bearer tokens must be those of tokens.json.

import { createServer } from "node:http";
import { createServer as createTcpServer } from "node:net";
import { createSocket } from "node:dgram";
import { readFileSync } from "node:fs";
import { DAY, HOUR, MIN, ACCOUNTS, TEMPLATES, CONFIGURATION, MANAGER, ROLE, PROFILES, sceneLeases, lenaActive, pendingLease, uuidFor, noise } from "./data.mjs";

const PORT = Number(process.env.MOCK_PORT ?? 4770);
const DNS_PORT = Number(process.env.DNS_PORT ?? 53);
const SINK_IP = process.env.SINK_IP ?? "127.0.0.1";
const UPSTREAM_DNS = process.env.UPSTREAM_DNS ?? "127.0.0.11";
const BLOCK_PORTS = (process.env.BLOCK_PORTS ?? "80,443").split(",").filter(Boolean).map(Number);
const TOKENS = JSON.parse(readFileSync(new URL("./tokens.json", import.meta.url), "utf8"));

/** AWS name suffixes the DNS answers with the sinkhole (the ISB portal is on CloudFront). */
const BLOCKED = ["amazonaws.com", "amazonaws.com.cn", "amazon.com", "aws", "awsapps.com", "cloudfront.net", "amazontrust.com", "aws.dev"];

const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---------------------------------------------------------------- state

let state;
function reset(scene = "backoffice") {
	const now = Date.now();
	state = { scene, at: now, leases: sceneLeases(scene, now) };
	log(`state: scene ${scene}, ${state.leases.length} leases`);
}
reset(process.env.SCENE ?? "backoffice");

const account = (id) => ACCOUNTS.find((a) => a.id === id);
const leaseId = (l) => Buffer.from(JSON.stringify({ userEmail: l.email, uuid: l.uuid })).toString("base64url");
const iso = (t) => (t ? new Date(t).toISOString() : undefined);
const day = (t) => new Date(t).toISOString().slice(0, 10);
const dayStart = (t) => Math.floor(t / DAY) * DAY;

/** The status at `now`: an active lease past its end is expired. */
function statusOf(l, now) {
	if ((l.status === "Active" || l.status === "Frozen") && l.end && now > l.end) return "Expired";
	return l.status;
}
const live = (l, now) => ["Active", "Frozen"].includes(statusOf(l, now));

/** The cost lines of a lease: [{date, service, region, amount}], from its start to now or its end. */
function costLines(l, now) {
	if (!l.start) return [];
	const stop = Math.min(now, l.endedAt ?? l.end ?? now);
	const out = [];
	for (const c of PROFILES[l.profile].cost) {
		if (c.once != null) {
			const t = l.start + c.at * DAY;
			if (t <= stop) out.push({ date: day(t), service: c.service, region: c.region, amount: c.once });
			continue;
		}
		const from = l.start + (c.from ?? 0) * DAY;
		const to = Math.min(stop, c.to != null ? l.start + c.to * DAY : Infinity);
		for (let d = dayStart(from); d < to; d += DAY) {
			const part = Math.min(to, d + DAY) - Math.max(from, d);
			if (part <= 0) continue;
			const k = 1 + (c.jitter ?? 0) * noise(`${l.uuid}|${c.service}|${c.region}|${day(d)}`);
			out.push({ date: day(d), service: c.service, region: c.region, amount: (c.perDay * part * k) / DAY });
		}
	}
	return out;
}

const round2 = (v) => Math.round(v * 100) / 100;

/** A lease as the ISB API gives it. */
function leaseView(l, now) {
	const st = statusOf(l, now);
	const cost = costLines(l, now).reduce((s, c) => s + c.amount, 0);
	const t = l.tpl;
	return {
		uuid: l.uuid,
		leaseId: leaseId(l),
		userEmail: l.email,
		status: st,
		originalLeaseTemplateUuid: t.uuid,
		originalLeaseTemplateName: t.name,
		awsAccountId: l.account,
		leaseDurationInHours: t.leaseDurationInHours,
		maxSpend: t.maxSpend,
		comments: l.comments,
		approvedBy: l.start ? l.approvedBy : undefined,
		startDate: iso(l.start),
		expirationDate: iso(l.end),
		endDate: st === "Expired" ? iso(l.endedAt ?? l.end) : st === "ApprovalDenied" ? iso(l.endedAt) : undefined,
		lastCheckedDate: l.start ? iso(Math.max(l.start, Math.floor(now / (10 * MIN)) * 10 * MIN)) : undefined,
		totalCostAccrued: round2(cost),
		meta: { createdTime: iso(l.created), lastEditTime: iso(l.edited ?? l.start ?? l.created), schemaVersion: 1 },
		budgetThresholds: [
			{ dollarsSpent: round2(t.maxSpend * 0.8), action: "ALERT" },
			{ dollarsSpent: t.maxSpend, action: "FREEZE_ACCOUNT" },
		],
		durationThresholds: [{ hoursRemaining: 24, action: "ALERT" }],
	};
}

/** Approve gives the request the first pool account with no live lease. */
function review(l, action, now) {
	if (action === "Approve") {
		const busy = new Set(state.leases.filter((x) => x.account && live(x, now)).map((x) => x.account));
		const acct = ACCOUNTS.find((a) => a.pool && !busy.has(a.id));
		if (!acct) throw new Error("no free sandbox account");
		Object.assign(l, { status: "Active", account: acct.id, start: now, end: now + l.tpl.leaseDurationInHours * HOUR, approvedBy: MANAGER.email, edited: now });
	} else {
		Object.assign(l, { status: "ApprovalDenied", endedAt: now, edited: now });
	}
	log(`isb: ${action} ${l.email} (${l.tpl.name})${l.account ? ` -> account ${l.account}` : ""}`);
}

// What a live lease has (resources) and did (events), with absolute times.
function resourcesOf(acct, now) {
	const out = [];
	for (const l of state.leases) {
		if (l.account !== acct || !live(l, now)) continue;
		for (const r of PROFILES[l.profile].resources) {
			const t = l.start + r.at * HOUR;
			if (t <= now) out.push({ ...r, created: t });
		}
	}
	return out;
}
function eventsOf(acct, now) {
	const out = [];
	for (const l of state.leases) {
		if (l.account !== acct || !l.start) continue;
		for (const e of PROFILES[l.profile].events) {
			const t = e.ago != null ? now - e.ago * HOUR : l.start + e.at * HOUR;
			if (t <= now && t >= l.start) out.push({ ...e, time: t, user: l.email, id: uuidFor(l.uuid, e.name, t) });
		}
	}
	return out.sort((a, b) => b.time - a.time);
}

// ---------------------------------------------------------------- HTTP helpers

const json = (res, code, v, type = "application/json") => {
	res.writeHead(code, { "content-type": type, "x-amzn-requestid": uuidFor("req", Date.now(), Math.random()) });
	res.end(JSON.stringify(v));
};
const xml = (res, code, body) => {
	res.writeHead(code, { "content-type": "text/xml;charset=UTF-8", "x-amzn-requestid": uuidFor("req", Date.now(), Math.random()) });
	res.end(`<?xml version="1.0" encoding="UTF-8"?>\n${body}`);
};
const html = (res, code, title, body) => {
	res.writeHead(code, { "content-type": "text/html; charset=utf-8" });
	res.end(`<!doctype html><meta charset="utf-8"><title>${esc(title)}</title><style>body{font:15px system-ui;margin:2em;max-width:60em}td,th{padding:.2em .6em;text-align:left}.sim{background:#fff3cd;padding:.5em 1em;border-radius:6px}</style><h1>${esc(title)}</h1><p class="sim">Local simulation: no real AWS account, invented amounts.</p>${body}`);
};
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const xesc = esc;

// ---------------------------------------------------------------- ISB API and access portal

const isbData = (res, data) => json(res, 200, { status: "success", data });
const isbFail = (res, code, message) => json(res, code, { status: "fail", data: { errors: [{ message }] } });

function isbAPI(req, res, path, body) {
	if (req.headers.authorization !== `Bearer ${TOKENS.isb}`) return isbFail(res, 401, "Unauthorized");
	const now = Date.now();
	const seg = path.split("/").filter(Boolean).map(decodeURIComponent); // ["api", "leases", id, "review"]
	if (req.method === "GET" && path === "/api/leases") return isbData(res, { result: state.leases.map((l) => leaseView(l, now)), nextPageIdentifier: null });
	if (req.method === "GET" && path === "/api/leaseTemplates") return isbData(res, { result: TEMPLATES, nextPageIdentifier: null });
	if (req.method === "GET" && path === "/api/configurations") return isbData(res, CONFIGURATION);
	if (seg[1] === "leases" && seg[2]) {
		const l = state.leases.find((x) => leaseId(x) === seg[2] || x.uuid === seg[2]);
		if (!l) return isbFail(res, 404, "Lease not found");
		if (req.method === "GET" && seg.length === 3) return isbData(res, leaseView(l, now));
		if (req.method === "POST" && seg[3] === "review") {
			const action = parse(body)?.action;
			if (action !== "Approve" && action !== "Deny") return isbFail(res, 400, "action: Approve or Deny");
			if (statusOf(l, now) !== "PendingApproval") return isbFail(res, 409, `Lease is ${statusOf(l, now)}, not PendingApproval`);
			try {
				review(l, action, now);
			} catch (e) {
				return isbFail(res, 409, e.message);
			}
			return isbData(res, leaseView(l, now));
		}
	}
	if (req.method === "POST" && path === "/api/leases") {
		// A request for the caller (the token's user): the ISB has no lease for another user.
		const b = parse(body) ?? {};
		const t = TEMPLATES.find((x) => x.uuid === b.leaseTemplateUuid);
		if (!t) return isbFail(res, 400, "Unknown lease template");
		const l = pendingLease(MANAGER.email, t, String(b.comments ?? ""), now);
		state.leases.push(l);
		log(`isb: request by ${l.email} (${t.name})`);
		return isbData(res, leaseView(l, now));
	}
	return isbFail(res, 404, `No route ${req.method} ${path}`);
}

function ssoAPI(req, res, path, query) {
	if (req.headers.authorization !== `Bearer ${TOKENS.sso}`) return json(res, 401, { message: "Unauthorized" });
	const mine = ACCOUNTS.filter((a) => a.role);
	if (path === "/sso/instance/appinstances") {
		return json(res, 200, {
			result: mine.map((a) => ({ id: `ins-${a.id}`, name: "AWS Account", applicationName: "AWS Account", searchMetadata: { AccountId: a.id, AccountName: a.name, AccountEmail: a.email } })),
			paginationToken: null,
		});
	}
	const m = /^\/sso\/instance\/appinstance\/ins-(\d{12})\/profiles$/.exec(path);
	if (m && mine.some((a) => a.id === m[1])) return json(res, 200, { result: [{ id: `p-${ROLE}`, name: ROLE, description: "Local simulation role" }], paginationToken: null });
	if (path === "/sso/federation/credentials") {
		const a = mine.find((x) => x.id === query.get("account_id"));
		if (!a || query.get("role_name") !== ROLE) return json(res, 403, { message: "No access" });
		log(`sso: credentials for account ${a.id}`);
		return json(res, 200, {
			roleCredentials: {
				accessKeyId: keyOf(a.id),
				secretAccessKey: `simulated-secret-not-a-real-key-${a.id}`,
				sessionToken: `simulated-session-token-local-demo-${a.id}`,
				expiration: Date.now() + HOUR,
			},
		});
	}
	return json(res, 404, { message: "Not found" });
}

/** The key id of an account's simulated credentials: it names the account (20 characters). */
const keyOf = (acct) => `ASIASIM${acct}0`;
const accountOfKey = (k) => (/^ASIASIM(\d{12})0$/.exec(k) ?? [])[1];

// ---------------------------------------------------------------- AWS services

const SIG = /Credential=([^/,\s]+)\/(\d{8})\/([^/]+)\/([^/]+)\/aws4_request/;
const XMLNS = {
	ec2: "http://ec2.amazonaws.com/doc/2016-11-15/",
	elasticloadbalancing: "http://elasticloadbalancing.amazonaws.com/doc/2015-12-01/",
	rds: "http://rds.amazonaws.com/doc/2014-10-31/",
	elasticache: "http://elasticache.amazonaws.com/doc/2015-02-02/",
};
const JSON11 = "application/x-amz-json-1.1";
let awsCalls = 0;

function awsService(req, res, path, query, body) {
	const m = SIG.exec(req.headers.authorization ?? "");
	const [, key, , region, service] = m ?? [];
	const acct = accountOfKey(key);
	const target = String(req.headers["x-amz-target"] ?? "");
	const form = String(req.headers["content-type"] ?? "").includes("x-www-form-urlencoded") ? new URLSearchParams(body) : null;
	const rpcv2 = /^\/service\/[^/]+\/operation\/([^/]+)$/.exec(path); // Smithy RPC v2 CBOR
	const op = target.split(".").pop() || form?.get("Action") || rpcv2?.[1] || `${req.method} ${path}`;
	awsCalls++;
	log(`aws: ${service}@${region} ${op} account ${acct ?? "?"}`);
	const now = Date.now();
	const err = (code, message, status = 400) => awsError(res, service, code, message, status);
	if (!acct || !account(acct)) return err("UnrecognizedClientException", "The security token included in the request is invalid (local simulation).", 403);
	const res_ = resourcesOf(acct, now).filter((r) => r.region === region);
	const jsonOut = (v, type = JSON11) => json(res, 200, v, type);
	const ns = XMLNS[service];
	const queryOut = (inner) => xml(res, 200, `<${op}Response xmlns="${ns}"><${op}Result>${inner}</${op}Result><ResponseMetadata><RequestId>${uuidFor(op, now)}</RequestId></ResponseMetadata></${op}Response>`);
	const ec2Out = (inner) => xml(res, 200, `<${op}Response xmlns="${ns}"><requestId>${uuidFor(op, now)}</requestId>${inner}</${op}Response>`);

	switch (service) {
		case "ce":
			if (op === "GetCostAndUsage") return jsonOut(costAndUsage(acct, parse(body) ?? {}, now));
			break;
		case "cloudtrail":
			if (op === "LookupEvents") return jsonOut(lookupEvents(acct, region, parse(body) ?? {}, now));
			break;
		case "ec2": {
			const inst = res_.filter((r) => r.kind === "instance");
			const sets = {
				DescribeInstances: `<reservationSet>${inst.map((r) => `<item><reservationId>r-${r.id.slice(2)}</reservationId><ownerId>${acct}</ownerId><instancesSet><item><instanceId>${r.id}</instanceId><instanceType>${r.type}</instanceType><instanceState><code>16</code><name>${r.state}</name></instanceState><launchTime>${iso(r.created)}</launchTime><ipAddress>${r.ip}</ipAddress><placement><availabilityZone>${region}a</availabilityZone></placement><tagSet><item><key>Name</key><value>${xesc(r.name)}</value></item></tagSet></item></instancesSet></item>`).join("")}</reservationSet>`,
				DescribeVolumes: "<volumeSet/>",
				DescribeAddresses: "<addressesSet/>",
				DescribeNatGateways: "<natGatewaySet/>",
				DescribeVpcEndpoints: "<vpcEndpointSet/>",
				DescribeSnapshots: "<snapshotSet/>",
			};
			if (sets[op]) return ec2Out(sets[op]);
			break;
		}
		case "elasticloadbalancing":
			if (op === "DescribeLoadBalancers") return queryOut("<LoadBalancers/>");
			break;
		case "rds":
			if (op === "DescribeDBInstances") return queryOut("<DBInstances/>");
			if (op === "DescribeDBClusters") return queryOut("<DBClusters/>");
			break;
		case "elasticache":
			if (op === "DescribeCacheClusters") return queryOut("<CacheClusters/>");
			break;
		case "lambda":
			if (req.method === "GET" && /^\/2015-03-31\/functions\/?$/.test(path))
				return jsonOut({ Functions: res_.filter((r) => r.kind === "function").map((r) => ({ FunctionName: r.id, FunctionArn: `arn:aws:lambda:${region}:${acct}:function:${r.id}`, Runtime: r.runtime, MemorySize: r.memory, LastModified: new Date(r.created).toISOString().replace("Z", "+0000") })) }, "application/json");
			break;
		case "eks":
			if (req.method === "GET" && path === "/clusters") return jsonOut({ clusters: [] }, "application/json");
			break;
		case "es":
			if (req.method === "GET" && path === "/2021-01-01/domain") return jsonOut({ DomainNames: [] }, "application/json");
			break;
		case "ecs":
			if (op === "ListClusters") return jsonOut({ clusterArns: [] });
			break;
		case "sagemaker": {
			const lists = {
				ListEndpoints: { Endpoints: [] },
				ListNotebookInstances: { NotebookInstances: res_.filter((r) => r.kind === "notebook").map((r) => ({ NotebookInstanceName: r.id, NotebookInstanceArn: `arn:aws:sagemaker:${region}:${acct}:notebook-instance/${r.id}`, NotebookInstanceStatus: r.state, InstanceType: r.type, CreationTime: r.created / 1000, LastModifiedTime: r.created / 1000 })) },
				ListApps: { Apps: [] },
				ListDomains: { Domains: [] },
				ListTrainingJobs: { TrainingJobSummaries: [] },
			};
			if (lists[op]) return jsonOut(lists[op]);
			break;
		}
		case "dynamodb":
			if (op === "ListTables") return jsonOut({ TableNames: [] }, "application/x-amz-json-1.0");
			break;
		case "tagging":
			if (op === "GetResources")
				return cborOut(res, {
					PaginationToken: "",
					ResourceTagMappingList: res_
						.filter((r) => r.kind === "topic" || r.kind === "instance")
						.map((r) => ({ ResourceARN: r.kind === "topic" ? `arn:aws:sns:${region}:${acct}:${r.id}` : `arn:aws:ec2:${region}:${acct}:instance/${r.id}`, Tags: [{ Key: "Name", Value: r.name ?? r.id }] })),
				});
			break;
		case "s3":
			if (req.method === "GET" && (path === "/" || path === "")) {
				const buckets = resourcesOf(acct, now).filter((r) => r.kind === "bucket");
				return xml(res, 200, `<ListAllMyBucketsResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Owner><ID>${acct}</ID><DisplayName>simulated</DisplayName></Owner><Buckets>${buckets.map((b) => `<Bucket><Name>${b.id}</Name><CreationDate>${iso(b.created)}</CreationDate><BucketRegion>${b.region}</BucketRegion></Bucket>`).join("")}</Buckets></ListAllMyBucketsResult>`);
			}
			break;
	}
	return err("UnsupportedOperation", `${service} ${op} is not in the local simulation`);
}

function awsError(res, service, code, message, status) {
	if (service === "tagging") return cborOut(res, { __type: code, message }, status);
	if (service === "ec2") return xml(res, status, `<Response><Errors><Error><Code>${code}</Code><Message>${xesc(message)}</Message></Error></Errors><RequestID>${uuidFor(code, Date.now())}</RequestID></Response>`);
	if (XMLNS[service]) return xml(res, status, `<ErrorResponse><Error><Type>Sender</Type><Code>${code}</Code><Message>${xesc(message)}</Message></Error><RequestId>${uuidFor(code, Date.now())}</RequestId></ErrorResponse>`);
	if (service === "s3") return xml(res, status, `<Error><Code>${code}</Code><Message>${xesc(message)}</Message></Error>`);
	res.setHeader("x-amzn-errortype", code);
	return json(res, status, { __type: code, message }, JSON11);
}

/** A Smithy RPC v2 CBOR answer (the tagging API's protocol): maps, arrays, text, whole numbers, booleans. */
function cborOut(res, v, status = 200) {
	res.writeHead(status, { "content-type": "application/cbor", "smithy-protocol": "rpc-v2-cbor", "x-amzn-requestid": uuidFor("req", Date.now(), Math.random()) });
	res.end(cbor(v));
}
function cbor(v) {
	const head = (major, n) => {
		const m = major << 5;
		if (n < 24) return Buffer.from([m | n]);
		if (n < 0x100) return Buffer.from([m | 24, n]);
		if (n < 0x10000) return Buffer.from([m | 25, n >> 8, n & 0xff]);
		const b = Buffer.alloc(5);
		b[0] = m | 26;
		b.writeUInt32BE(n, 1);
		return b;
	};
	if (v === null || v === undefined) return Buffer.from([0xf6]);
	if (v === true || v === false) return Buffer.from([v ? 0xf5 : 0xf4]);
	if (typeof v === "number" && Number.isInteger(v) && v >= 0) return head(0, v);
	if (typeof v === "string") {
		const b = Buffer.from(v, "utf8");
		return Buffer.concat([head(3, b.length), b]);
	}
	if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(cbor)]);
	if (typeof v === "object") {
		const e = Object.entries(v).filter(([, x]) => x !== undefined);
		return Buffer.concat([head(5, e.length), ...e.flatMap(([k, x]) => [cbor(k), cbor(x)])]);
	}
	throw new Error(`cbor: ${typeof v}`);
}

/** Cost Explorer GetCostAndUsage: DAILY or MONTHLY, grouped by SERVICE or REGION, UnblendedCost. */
function costAndUsage(acct, input, now) {
	const start = Date.parse(`${input.TimePeriod?.Start}T00:00:00Z`);
	const end = Date.parse(`${input.TimePeriod?.End}T00:00:00Z`);
	const by = input.GroupBy?.[0]?.Key === "REGION" ? "region" : "service";
	const metric = input.Metrics?.[0] ?? "UnblendedCost";
	const lines = state.leases.filter((l) => l.account === acct).flatMap((l) => costLines(l, now));
	const periods = [];
	if (input.Granularity === "MONTHLY") {
		for (let t = start; t < end; ) {
			const d = new Date(t);
			const next = Math.min(end, Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
			periods.push([t, next]);
			t = next;
		}
	} else {
		for (let t = start; t < end; t += DAY) periods.push([t, t + DAY]);
	}
	const today = dayStart(now);
	return {
		GroupDefinitions: [{ Type: "DIMENSION", Key: by.toUpperCase() }],
		ResultsByTime: periods.map(([a, b]) => {
			const sums = new Map();
			for (const c of lines) {
				const t = Date.parse(`${c.date}T00:00:00Z`);
				if (t < a || t >= b) continue;
				const k = by === "region" ? (c.region === "NoRegion" ? "global" : c.region) : c.service;
				sums.set(k, (sums.get(k) ?? 0) + c.amount);
			}
			return {
				TimePeriod: { Start: day(a), End: day(b) },
				Total: {},
				Groups: [...sums].map(([k, v]) => ({ Keys: [k], Metrics: { [metric]: { Amount: String(Math.round(v * 1e8) / 1e8), Unit: "USD" } } })),
				Estimated: b > today,
			};
		}),
		DimensionValueAttributes: [],
	};
}

/** CloudTrail LookupEvents: the write events of the region since StartTime, newest first. */
function lookupEvents(acct, region, input, now) {
	const since = (input.StartTime ?? 0) * 1000;
	const max = input.MaxResults ?? 50;
	const evs = eventsOf(acct, now).filter((e) => e.region === region && e.time >= since).slice(0, max);
	return {
		Events: evs.map((e) => ({
			EventId: e.id,
			EventName: e.name,
			ReadOnly: "false",
			EventTime: e.time / 1000,
			EventSource: `${e.source}.amazonaws.com`,
			Username: e.user,
			AccessKeyId: "ASIASIMEVENTS0000000",
			Resources: e.resource ? [{ ResourceType: "AWS::Simulated::Resource", ResourceName: e.resource }] : [],
			CloudTrailEvent: JSON.stringify({ eventVersion: "1.11", eventTime: iso(e.time), eventSource: `${e.source}.amazonaws.com`, eventName: e.name, awsRegion: region, sourceIPAddress: "192.0.2.50", userIdentity: { type: "AssumedRole", principalId: `SIMULATED:${e.user}` }, ...(e.error ? { errorCode: e.error, errorMessage: "Denied by the sandbox policy (local simulation)." } : {}) }),
		})),
	};
}

// ---------------------------------------------------------------- the block

const blocked = { dns: 0, connections: 0, entries: [] };
function noteBlock(kind, detail) {
	blocked[kind === "dns" ? "dns" : "connections"]++;
	blocked.entries.push({ at: new Date().toISOString(), kind, ...detail });
	if (blocked.entries.length > 500) blocked.entries.shift();
	log(`BLOCK ${kind} ${JSON.stringify(detail)}`);
}

const isBlocked = (name) => BLOCKED.some((s) => name === s || name.endsWith(`.${s}`));

/** Reads the question of a DNS query: [name, type, end offset]. */
function dnsQuestion(msg) {
	const labels = [];
	let i = 12;
	while (i < msg.length && msg[i] !== 0) {
		const n = msg[i];
		if (n > 63) return null; // no compression in a query's question
		labels.push(msg.subarray(i + 1, i + 1 + n).toString("latin1"));
		i += n + 1;
	}
	if (i + 5 > msg.length) return null;
	return [labels.join(".").toLowerCase(), msg.readUInt16BE(i + 1), i + 5];
}

function startDNS() {
	const sock = createSocket("udp4");
	const sink = SINK_IP.split(".").map(Number);
	sock.on("message", (msg, rinfo) => {
		const q = msg.length > 12 ? dnsQuestion(msg) : null;
		if (q && isBlocked(q[0])) {
			const [name, type, end] = q;
			noteBlock("dns", { name, type, from: rinfo.address });
			const head = Buffer.alloc(12);
			msg.copy(head, 0, 0, 2); // id
			head.writeUInt16BE(0x8180 | (msg.readUInt16BE(2) & 0x0100), 2); // response, RD copied, RA, NOERROR
			head.writeUInt16BE(1, 4);
			head.writeUInt16BE(type === 1 ? 1 : 0, 6);
			const parts = [head, msg.subarray(12, end)];
			if (type === 1) parts.push(Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 30, 0, 4, ...sink]));
			sock.send(Buffer.concat(parts), rinfo.port, rinfo.address);
			return;
		}
		// Every other name: Docker's resolver of this container answers.
		const up = createSocket("udp4");
		const timer = setTimeout(() => up.close(), 5000);
		up.on("message", (answer) => {
			clearTimeout(timer);
			sock.send(answer, rinfo.port, rinfo.address);
			up.close();
		});
		up.on("error", () => up.close());
		up.send(msg, 53, UPSTREAM_DNS);
	});
	sock.on("error", (e) => log(`dns: ${e.message}`));
	sock.bind(DNS_PORT, () => log(`dns: on udp ${DNS_PORT}, AWS names -> ${SINK_IP}`));
}

/** The host a connection asked for: the TLS server name, or the HTTP Host header. */
function requestedHost(buf) {
	if (buf[0] === 0x16) {
		try {
			let i = 43; // record (5) + handshake header (4) + version (2) + random (32)
			i += 1 + buf[i]; // session id
			i += 2 + buf.readUInt16BE(i); // cipher suites
			i += 1 + buf[i]; // compression
			const extEnd = i + 2 + buf.readUInt16BE(i);
			i += 2;
			while (i + 4 <= extEnd) {
				const type = buf.readUInt16BE(i);
				const len = buf.readUInt16BE(i + 2);
				if (type === 0) return buf.subarray(i + 9, i + 9 + buf.readUInt16BE(i + 7)).toString("latin1");
				i += 4 + len;
			}
		} catch {}
		return "(TLS, no server name)";
	}
	return /^host:\s*(\S+)/im.exec(buf.toString("latin1"))?.[1] ?? "(unknown)";
}

function startSinkholes() {
	for (const port of BLOCK_PORTS) {
		createTcpServer((c) => {
			const from = c.remoteAddress?.replace(/^::ffff:/, "");
			let done = false;
			const note = (buf) => {
				if (done) return;
				done = true;
				noteBlock("connection", { port, from, host: buf ? requestedHost(buf) : "(no data)" });
				c.destroy();
			};
			c.once("data", note);
			c.setTimeout(3000, () => note(null));
			c.on("error", () => {});
		})
			.on("error", (e) => log(`sinkhole ${port}: ${e.message}`))
			.listen(port, () => log(`sinkhole: on tcp ${port}`));
	}
}

// ---------------------------------------------------------------- the server

function parse(body) {
	try {
		return JSON.parse(body);
	} catch {
		return null;
	}
}

function demoAPI(req, res, path, query, body) {
	const now = Date.now();
	if (req.method === "GET" && path === "/_demo/state") {
		return json(res, 200, {
			scene: state.scene,
			since: iso(state.at),
			awsCalls,
			leases: state.leases.map((l) => {
				const v = leaseView(l, now);
				return { email: v.userEmail, status: v.status, template: v.originalLeaseTemplateName, account: v.awsAccountId, cost: v.totalCostAccrued, budget: v.maxSpend, leaseId: v.leaseId };
			}),
		});
	}
	if (req.method === "GET" && path === "/_demo/blocked") return json(res, 200, { dnsQueries: blocked.dns, connections: blocked.connections, entries: blocked.entries });
	if (req.method !== "POST") return json(res, 405, { error: "POST" });
	if (path === "/_demo/reset") {
		const scene = query.get("scene") ?? parse(body)?.scene ?? "backoffice";
		if (scene !== "backoffice" && scene !== "console") return json(res, 400, { error: "scene: backoffice or console" });
		reset(scene);
		return json(res, 200, { ok: true, scene });
	}
	if (path === "/_demo/lena-active") {
		state.leases = state.leases.filter((l) => l.email !== "lena.hoffmann@campus.example");
		state.leases.push(lenaActive(now));
		log("state: Lena's lease is active, with 26 hours of history");
		return json(res, 200, { ok: true, account: "100000000003" });
	}
	if (path === "/_demo/request") {
		const b = parse(body) ?? {};
		const t = TEMPLATES.find((x) => x.name === b.template || x.uuid === b.template) ?? TEMPLATES[0];
		if (!/^[^@\s]+@campus\.example$/.test(b.email ?? "")) return json(res, 400, { error: "email: a persona of personas.json" });
		const l = pendingLease(b.email, t, String(b.comments ?? ""), now);
		state.leases.push(l);
		log(`isb: request by ${l.email} (${t.name})`);
		return json(res, 200, { ok: true, leaseId: leaseId(l) });
	}
	return json(res, 404, { error: "unknown step" });
}

function pages(req, res, path, query) {
	const now = Date.now();
	if (path === "/federation") {
		if (query.get("Action") === "getSigninToken") {
			const s = parse(query.get("Session") ?? "") ?? {};
			const acct = accountOfKey(s.sessionId ?? "");
			if (!acct) return json(res, 400, { message: "invalid session" });
			return json(res, 200, { SigninToken: `simulated-signin-token-${acct}` });
		}
		return html(res, 200, "AWS console (local simulation)", `<p>There is no AWS console in the demo. Account ${esc((query.get("SigninToken") ?? "").replace("simulated-signin-token-", ""))}.</p>`);
	}
	if (path.startsWith("/console") || path.startsWith("/start")) return html(res, 200, "AWS access (local simulation)", "<p>There is no AWS console or access portal in the demo.</p>");
	if (path === "/" || path === "/index.html") {
		const rows = state.leases
			.map((l) => leaseView(l, now))
			.map((v) => `<tr><td>${esc(v.userEmail)}</td><td>${esc(v.originalLeaseTemplateName)}</td><td>${esc(v.status)}</td><td>${esc(v.awsAccountId ?? "")}</td><td>$${v.totalCostAccrued.toFixed(2)} of $${v.maxSpend}</td></tr>`)
			.join("");
		return html(res, 200, "Innovation Sandbox (local simulation)", `<table><tr><th>User</th><th>Template</th><th>Status</th><th>Account</th><th>Spend</th></tr>${rows}</table>`);
	}
	return json(res, 404, { message: "Not found" });
}

const server = createServer((req, res) => {
	const chunks = [];
	let size = 0;
	req.on("data", (c) => {
		size += c.length;
		if (size > 1 << 20) req.destroy();
		else chunks.push(c);
	});
	req.on("end", () => {
		const body = Buffer.concat(chunks).toString("utf8");
		const u = new URL(req.url, "http://awssim");
		const path = u.pathname;
		try {
			if (String(req.headers.authorization ?? "").startsWith("AWS4-HMAC-SHA256")) return awsService(req, res, path, u.searchParams, body);
			if (path === "/healthz") return json(res, 200, { ok: true });
			if (path.startsWith("/api/")) return isbAPI(req, res, path, body);
			if (path.startsWith("/sso/")) return ssoAPI(req, res, path, u.searchParams);
			if (path.startsWith("/_demo/")) return demoAPI(req, res, path, u.searchParams, body);
			return pages(req, res, path, u.searchParams);
		} catch (e) {
			log(`error: ${req.method} ${path}: ${e.stack}`);
			return json(res, 500, { message: "mock error" });
		}
	});
});

server.listen(PORT, () => log(`awssim: on http ${PORT} (local simulation of the ISB and AWS)`));
if (DNS_PORT > 0) startDNS();
startSinkholes();
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => process.exit(0));
