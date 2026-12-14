// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// The demo stack's copy of the Wisp proxy (deploy/wisp/server.mjs): the same settings, and
// one exception. The deployment's proxy refuses every private target. Here the guest must
// reach the stack's own LiteLLM (a container on the stack's network) by a demo name, as the
// deployment's guests reach the public LiteLLM gateway. So:
//   - WISP_PRIVATE_NAMES ("name,name"): host names that may resolve to a private address
//     (the LiteLLM container's network alias, llm.campus.example).
//   - Every other name that resolves to a private, loopback, link-local or CGNAT address is
//     refused (the resolver throws), and an IP literal in a private range is refused.
// The rest is as in server.mjs: only the origins of WISP_ALLOWED_ORIGINS, no SMTP (25).
// Mounted into the Wisp image as /app/wisp-demo.mjs (its node_modules).
import http from "node:http";
import dns from "node:dns/promises";
import net from "node:net";
import { server as wisp, logging } from "@mercuryworkshop/wisp-js/server";

const port = Number(process.env.PORT ?? 5001);
const host = process.env.HOST ?? "0.0.0.0";
const list = (v) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const origins = new Set(list(process.env.WISP_ALLOWED_ORIGINS));
const privateNames = new Set(list(process.env.WISP_PRIVATE_NAMES).map((s) => s.toLowerCase()));
if (!origins.size) {
	console.error("WISP_ALLOWED_ORIGINS is empty: refusing to start an open proxy");
	process.exit(1);
}

/** Private, loopback, link-local, CGNAT, multicast, reserved or any IPv6 literal. */
function isPrivate(ip) {
	if (net.isIPv6(ip)) return true;
	const [a, b] = ip.split(".").map(Number);
	return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
		(a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19));
}

const PRIVATE_LITERAL = [/^(0|10|127)\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^(22[4-9]|2[3-5]\d)\./, /:/];

logging.set_level(logging[process.env.WISP_LOG ?? "INFO"] ?? logging.INFO);
Object.assign(wisp.options, {
	// The private check moves into the resolver below (one exception by name).
	allow_private_ips: true,
	allow_loopback_ips: false,
	hostname_blacklist: PRIVATE_LITERAL,
	dns_method: async (name) => {
		const { address } = await dns.lookup(name, { family: 4 });
		if (isPrivate(address) && !privateNames.has(name.toLowerCase())) throw new Error(`${name}: a private address`);
		return address;
	},
	port_blacklist: [25],
	stream_limit_total: 256,
	stream_limit_per_host: 64,
	parse_real_ip: true,
	parse_real_ip_from: list(process.env.WISP_TRUSTED_PROXIES),
	wisp_motd: "linux-lab",
});

const srv = http.createServer((req, res) => {
	if (req.url === "/healthz") {
		res.writeHead(200, { "content-type": "text/plain" }).end("ok\n");
		return;
	}
	res.writeHead(426, { "content-type": "text/plain" }).end("Wisp: WebSocket only\n");
});

srv.on("upgrade", (req, socket, head) => {
	const origin = req.headers.origin ?? "";
	if (!origins.has(origin)) {
		socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
		return;
	}
	wisp.routeRequest(req, socket, head);
});

srv.listen(port, host, () => console.log(`wisp (demo): listening on ${host}:${port}, private names: ${[...privateNames].join(" ") || "none"}`));
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => srv.close(() => process.exit(0)));
