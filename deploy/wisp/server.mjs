// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// Wisp proxy for the Linux Lab page (the guest's TCP/UDP, through the browser).
// A public Wisp server is an open TCP proxy, so:
//   - only WebSocket upgrades whose Origin is in WISP_ALLOWED_ORIGINS are accepted
//     (browsers always send Origin; this stops other sites from using our proxy);
//   - private, loopback and direct-IP-to-private targets are refused (wisp-js
//     defaults), so the guest cannot reach the host's Docker networks or LAN;
//   - SMTP (25) is blocked; streams per connection are capped.
// Settings (environment):
//   PORT                   listen port (default 5001)
//   HOST                   listen address (default 0.0.0.0)
//   WISP_ALLOWED_ORIGINS   comma-separated origins (required)
//   WISP_TRUSTED_PROXIES   comma-separated IPs whose X-Forwarded-For/X-Real-IP is trusted
//   WISP_LOG               DEBUG | INFO | WARN | ERROR | NONE (default INFO)
import http from "node:http";
import { server as wisp, logging } from "@mercuryworkshop/wisp-js/server";

const port = Number(process.env.PORT ?? 5001);
const host = process.env.HOST ?? "0.0.0.0";
const list = (v) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const origins = new Set(list(process.env.WISP_ALLOWED_ORIGINS));
if (!origins.size) {
	console.error("WISP_ALLOWED_ORIGINS is empty: refusing to start an open proxy");
	process.exit(1);
}

logging.set_level(logging[process.env.WISP_LOG ?? "INFO"] ?? logging.INFO);
Object.assign(wisp.options, {
	allow_private_ips: false,
	allow_loopback_ips: false,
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

srv.listen(port, host, () => console.log(`wisp: listening on ${host}:${port}, origins: ${[...origins].join(" ")}`));
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => srv.close(() => process.exit(0)));
