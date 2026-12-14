// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Makes the desktop clips' bucket in the stack's S3 store (an S3 PUT of the bucket, signed
// with AWS Signature V4), and lists a bucket for the checks. up.sh runs it in the stack's
// network: node s3-bucket.mjs make|list <endpoint> <bucket>, with S3_ACCESS_KEY and S3_SECRET
// in the environment. "make" accepts a bucket that exists. Node 24, no dependencies.
import { createHash, createHmac } from "node:crypto";

const [cmd, endpoint, bucket] = process.argv.slice(2);
const access = process.env.S3_ACCESS_KEY, secret = process.env.S3_SECRET;
if (!["make", "list"].includes(cmd) || !endpoint || !bucket || !access || !secret) {
	console.error("usage: S3_ACCESS_KEY=.. S3_SECRET=.. node s3-bucket.mjs make|list <endpoint> <bucket>");
	process.exit(2);
}
const region = "us-east-1", service = "s3";
const sha = (s) => createHash("sha256").update(s).digest("hex");
const hmac = (k, s) => createHmac("sha256", k).update(s).digest();

async function signed(method, path, query = "") {
	const u = new URL(endpoint);
	const now = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
	const day = now.slice(0, 8);
	const empty = sha("");
	const headers = { host: u.host, "x-amz-content-sha256": empty, "x-amz-date": now };
	const names = Object.keys(headers).sort();
	const canonHeaders = names.map((n) => `${n}:${headers[n]}\n`).join("");
	const canon = [method, path, query, canonHeaders, names.join(";"), empty].join("\n");
	const scope = `${day}/${region}/${service}/aws4_request`;
	const toSign = ["AWS4-HMAC-SHA256", now, scope, sha(canon)].join("\n");
	let k = hmac(`AWS4${secret}`, day);
	for (const p of [region, service, "aws4_request"]) k = hmac(k, p);
	const sig = createHmac("sha256", k).update(toSign).digest("hex");
	headers.authorization = `AWS4-HMAC-SHA256 Credential=${access}/${scope}, SignedHeaders=${names.join(";")}, Signature=${sig}`;
	return fetch(`${u.origin}${path}${query ? `?${query}` : ""}`, { method, headers });
}

if (cmd === "make") {
	const r = await signed("PUT", `/${bucket}`);
	const body = await r.text();
	if (r.ok || /BucketAlreadyOwnedByYou|BucketAlreadyExists/.test(body)) console.log(`bucket ${bucket}: ready`);
	else {
		console.error(`bucket ${bucket}: HTTP ${r.status} ${body.slice(0, 300)}`);
		process.exit(1);
	}
} else {
	const r = await signed("GET", `/${bucket}`, "list-type=2");
	const body = await r.text();
	if (!r.ok) {
		console.error(`list ${bucket}: HTTP ${r.status} ${body.slice(0, 300)}`);
		process.exit(1);
	}
	for (const m of body.matchAll(/<Key>([^<]*)<\/Key>.*?<Size>(\d+)<\/Size>/gs)) console.log(`${m[2]}\t${m[1]}`);
}
