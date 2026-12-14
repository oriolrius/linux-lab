// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 Oriol Rius
//
// The invented world of the AWS mock (mock.mjs): accounts, lease templates, leases and,
// for each lease, what it costs by day, what it has running and what it did. Every
// amount, account number, key and address here is invented for the local demo; nothing
// comes from a real AWS account. Times are relative to the moment the state is made
// (the mock's start, or a reset), so the history always ends today.

import { createHash } from "node:crypto";

export const HOUR = 3600e3;
export const DAY = 24 * HOUR;
export const MIN = 60e3;
export const REGION = "eu-west-1";

/** The instructor, as the ISB token's `user` claim names him (tokens.json). */
export const MANAGER = {
	displayName: "Daniel Reyes",
	userName: "daniel.reyes",
	email: "daniel.reyes@campus.example",
	roles: ["Manager"],
};

/** The role the instructor has on some accounts (ISB_MANAGER_ROLE in compose.aws.yaml). */
export const ROLE = "IsbManagersPS";

/** Sandbox accounts. `role`: the instructor has ROLE there (the backoffice scans it). */
export const ACCOUNTS = [
	{ id: "100000000001", name: "sandbox-01", role: true }, // Marc's lease: scanned, full history
	{ id: "100000000002", name: "sandbox-02", role: false }, // Aina's lease: the spend only
	{ id: "100000000003", name: "sandbox-03", role: true, pool: true }, // the account an approval gives Lena
	{ id: "100000000004", name: "sandbox-04", role: false, pool: true },
].map((a) => ({ ...a, email: `${a.name}@sandbox.campus.example` }));

export const TEMPLATES = [
	{
		uuid: "5a1d0c3e-0000-4000-8000-000000000001",
		name: "Cloud basics",
		description: "One small instance, a bucket and a static site (local simulation).",
		requiresApproval: true,
		createdBy: MANAGER.email,
		maxSpend: 50,
		leaseDurationInHours: 336,
		visibility: "PUBLIC",
	},
	{
		uuid: "5a1d0c3e-0000-4000-8000-000000000002",
		name: "Machine learning lab",
		description: "A notebook instance for one week (local simulation).",
		requiresApproval: true,
		createdBy: "cloud.admin@campus.example",
		maxSpend: 30,
		leaseDurationInHours: 168,
		visibility: "PUBLIC",
	},
];

export const CONFIGURATION = {
	isbManagedRegions: [REGION],
	leases: { maxBudget: 100, requireMaxBudget: true, maxDurationHours: 336, requireMaxDuration: true, maxLeasesPerUser: 1, ttl: 30 },
	termsOfService: "Local simulation: no real AWS account, invented amounts.",
	maintenanceMode: false,
};

const EC2 = "Amazon Elastic Compute Cloud - Compute";
const VPC = "Amazon Virtual Private Cloud";
const S3 = "Amazon Simple Storage Service";
const CW = "AmazonCloudWatch";
const R53 = "Amazon Route 53";
const SM = "Amazon SageMaker";

/**
 * What a lease costs, has and did. Offsets are from the lease's start (`d` days, `h` hours).
 * cost: { service, region, perDay, from (days), to (days), jitter } or { service, region, once, at (days) }.
 * resources: the AWS calls' view (kind: instance | bucket | function | topic | notebook).
 * events: CloudTrail write events (at: offset in hours from the start).
 */
export const PROFILES = {
	marc: {
		cost: [
			{ service: EC2, region: REGION, perDay: 0.5, from: 1, jitter: 0.06 },
			{ service: VPC, region: REGION, perDay: 0.12, from: 1 },
			{ service: S3, region: REGION, perDay: 0.02, from: 2, jitter: 0.3 },
			{ service: CW, region: REGION, perDay: 0.03, from: 1, jitter: 0.5 },
			{ service: EC2, region: "us-east-1", perDay: 0.9, from: 3, to: 5, jitter: 0.1 },
			{ service: R53, region: "NoRegion", once: 0.5, at: 2.2 },
		],
		resources: [
			{ kind: "instance", region: REGION, id: "i-0a5e1d2c3b4f60011", name: "course-site", type: "t3.small", state: "running", ip: "203.0.113.21", at: 24 },
			{ kind: "bucket", region: REGION, id: "marc-course-assets-sim", at: 50 },
			{ kind: "function", region: REGION, id: "resize-images", runtime: "python3.12", memory: 128, at: 122 },
			{ kind: "topic", region: REGION, id: "budget-alerts", at: 30 },
		],
		events: [
			{ at: 24, name: "RunInstances", source: "ec2", region: REGION, resource: "i-0a5e1d2c3b4f60011" },
			{ at: 26, name: "CreateSecurityGroup", source: "ec2", region: REGION, resource: "sg-0c1d2e3f4a5b60011" },
			{ at: 30, name: "CreateTopic", source: "sns", region: REGION, resource: "budget-alerts" },
			{ at: 50, name: "CreateBucket", source: "s3", region: REGION, resource: "marc-course-assets-sim" },
			{ at: 74, name: "RunInstances", source: "ec2", region: "us-east-1", resource: "i-0b7c8d9e0f1a20012" },
			{ at: 75, name: "RunInstances", source: "ec2", region: REGION, error: "Client.UnauthorizedOperation" },
			{ at: 121, name: "TerminateInstances", source: "ec2", region: "us-east-1", resource: "i-0b7c8d9e0f1a20012" },
			{ at: 122, name: "CreateFunction20150331", source: "lambda", region: REGION, resource: "resize-images" },
			{ at: 146, name: "PutBucketPolicy", source: "s3", region: REGION, resource: "marc-course-assets-sim" },
			{ at: 170, name: "AuthorizeSecurityGroupIngress", source: "ec2", region: REGION, resource: "sg-0c1d2e3f4a5b60011" },
			{ ago: 5, name: "RebootInstances", source: "ec2", region: REGION, resource: "i-0a5e1d2c3b4f60011" },
		],
	},
	aina: {
		cost: [
			{ service: SM, region: REGION, perDay: 1.1, from: 0.1, jitter: 0.1 },
			{ service: S3, region: REGION, perDay: 0.03, from: 0.5 },
		],
		resources: [{ kind: "notebook", region: REGION, id: "aina-notebook", type: "ml.t3.medium", state: "InService", at: 3 }],
		events: [{ at: 3, name: "CreateNotebookInstance", source: "sagemaker", region: REGION, resource: "aina-notebook" }],
	},
	yuki: {
		cost: [{ service: EC2, region: REGION, perDay: 0.3, from: 0.2, jitter: 0.1 }],
		resources: [],
		events: [],
	},
	lena: {
		cost: [
			{ service: EC2, region: REGION, perDay: 0.27, from: 0.05 },
			{ service: VPC, region: REGION, perDay: 0.12, from: 0.05 },
			{ service: S3, region: REGION, perDay: 0.01, from: 0.1 },
		],
		resources: [
			{ kind: "instance", region: REGION, id: "i-0d4e5f6a7b8c90031", name: "course-site", type: "t3.micro", state: "running", ip: "203.0.113.31", at: 1 },
			{ kind: "bucket", region: REGION, id: "lena-course-site-sim", at: 2 },
		],
		events: [
			{ at: 0.8, name: "CreateSecurityGroup", source: "ec2", region: REGION, resource: "sg-0e5f6a7b8c9d00031" },
			{ at: 0.9, name: "AuthorizeSecurityGroupIngress", source: "ec2", region: REGION, resource: "sg-0e5f6a7b8c9d00031" },
			{ at: 1, name: "RunInstances", source: "ec2", region: REGION, resource: "i-0d4e5f6a7b8c90031" },
			{ at: 2, name: "CreateBucket", source: "s3", region: REGION, resource: "lena-course-site-sim" },
			{ at: 2.2, name: "PutBucketWebsite", source: "s3", region: REGION, resource: "lena-course-site-sim" },
		],
	},
	// A lease that the instructor approves during the take: nothing yet.
	new: { cost: [], resources: [], events: [] },
};

const LENA_REQUEST = "For the containers lab: I want to run the course site on one small instance.";

/**
 * The leases of a scene, at `now`. scene "backoffice": Lena's request waits;
 * scene "console": Lena has no lease (a take calls /_demo/lena-active).
 */
export function sceneLeases(scene, now) {
	const tpl = (i) => TEMPLATES[i];
	const leases = [
		lease({ email: "marc.soler@campus.example", tpl: tpl(0), account: "100000000001", start: now - 9 * DAY - 3 * HOUR, profile: "marc", id: "marc", created: now - 9 * DAY - 5 * HOUR, comments: "Static site for the course project." }),
		lease({ email: "aina.puig@campus.example", tpl: tpl(1), account: "100000000002", start: now - 5 * DAY - 6 * HOUR, profile: "aina", id: "aina", created: now - 5 * DAY - 9 * HOUR, comments: "Notebook for the data exercise.", approvedBy: "cloud.admin@campus.example" }),
		lease({ email: "yuki.tanaka@campus.example", tpl: tpl(0), account: "100000000001", start: now - 49 * DAY, profile: "yuki", id: "yuki", created: now - 49 * DAY - 2 * HOUR, comments: "Last term's project.", status: "Expired" }),
	];
	if (scene === "backoffice") leases.push(pendingLease("lena.hoffmann@campus.example", tpl(0), LENA_REQUEST, now - 18 * MIN, "lena-request"));
	return leases;
}

/** Lena's lease of the console files: active for 26 hours, with its history (R8). */
export function lenaActive(now) {
	return lease({ email: "lena.hoffmann@campus.example", tpl: TEMPLATES[0], account: "100000000003", start: now - 26 * HOUR, profile: "lena", id: "lena-active", created: now - 27 * HOUR, comments: LENA_REQUEST });
}

/** A lease request; `id` seeds its UUID (default: the user and the time). */
export function pendingLease(email, t, comments, created, id = `${email}|${created}`) {
	return { uuid: uuidFor(id), email, tpl: t, status: "PendingApproval", comments, created, profile: "new" };
}

function lease({ email, tpl: t, account, start, profile, id, created, comments, approvedBy = MANAGER.email, status = "Active" }) {
	const end = start + t.leaseDurationInHours * HOUR;
	return { uuid: uuidFor(id), email, tpl: t, account, start, end, status, profile, created, comments, approvedBy };
}

/** A stable UUID from a seed: a lease of a scene keeps its id over a restart of the mock. */
export function uuidFor(...seed) {
	const h = createHash("sha1").update(seed.join("|")).digest("hex");
	return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** FNV-1a, 32 bits. */
export function hash(s) {
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	return h >>> 0;
}

/** A number in [-1, 1] that depends only on the seed. */
export function noise(seed) {
	return (hash(seed) / 0xffffffff) * 2 - 1;
}
