// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// The demo's resolver (service dns, UDP 53): the DNS server that headscale gives the
// students' consoles for their queries through the exit node (headscale/config.yaml,
// dns.nameservers.global). It answers the stack's public names from DNS_NAMES
// ("name=address,..."; for example llm.campus.example, the assistant's LiteLLM), refuses
// single-label names (the stack's service names stay unknown), and forwards every other
// query to Docker's resolver (127.0.0.11), which asks the host's.
// Node 24, no dependencies.
import dgram from "node:dgram";

const NAMES = new Map((process.env.DNS_NAMES ?? "").split(",").filter(Boolean).map((x) => {
	const [n, a] = x.split("=");
	return [n.toLowerCase().replace(/\.$/, ""), a.split(".").map(Number)];
}));
const UPSTREAM = process.env.DNS_UPSTREAM ?? "127.0.0.11";

/** The first question: { name, type, end (offset after it) }, or null. */
function question(m) {
	if (m.length < 12 || m.readUInt16BE(4) < 1) return null;
	const labels = [];
	let i = 12;
	while (i < m.length && m[i] !== 0) {
		if (m[i] > 63) return null; // no compression in a query's question
		labels.push(m.subarray(i + 1, i + 1 + m[i]).toString("latin1"));
		i += 1 + m[i];
	}
	if (i + 5 > m.length) return null;
	return { name: labels.join(".").toLowerCase(), type: m.readUInt16BE(i + 1), end: i + 5 };
}

/** An answer to query m: rcode, and with addr an A record (TTL 60). */
function reply(m, q, rcode, addr) {
	const head = Buffer.from(m.subarray(0, q.end));
	head.writeUInt16BE(0x8180 | (m.readUInt16BE(2) & 0x0100) | rcode, 2); // QR, RA, RD kept
	head.writeUInt16BE(1, 4);
	head.writeUInt16BE(addr ? 1 : 0, 6);
	head.writeUInt16BE(0, 8);
	head.writeUInt16BE(0, 10);
	if (!addr) return head;
	const rr = Buffer.alloc(16);
	rr.writeUInt16BE(0xc00c, 0); // the question's name
	rr.writeUInt16BE(1, 2); // A
	rr.writeUInt16BE(1, 4); // IN
	rr.writeUInt32BE(60, 6);
	rr.writeUInt16BE(4, 10);
	Buffer.from(addr).copy(rr, 12);
	return Buffer.concat([head, rr]);
}

const srv = dgram.createSocket("udp4");
srv.on("message", (m, from) => {
	const q = question(m);
	if (!q) return;
	const send = (b) => srv.send(b, from.port, from.address);
	const addr = NAMES.get(q.name);
	if (addr) return send(reply(m, q, 0, q.type === 1 || q.type === 255 ? addr : null));
	if (!q.name.includes(".")) return send(reply(m, q, 3)); // NXDOMAIN
	const up = dgram.createSocket("udp4");
	const done = () => { clearTimeout(timer); up.close(); };
	const timer = setTimeout(() => { done(); send(reply(m, q, 2)); }, 4000); // SERVFAIL
	up.on("message", (r) => { done(); send(r); });
	up.on("error", () => { done(); send(reply(m, q, 2)); });
	up.send(m, 53, UPSTREAM);
});
srv.bind(53, "0.0.0.0", () => console.log(`demo resolver on :53/udp: ${[...NAMES.keys()].join(", ")}; the rest -> ${UPSTREAM}`));
