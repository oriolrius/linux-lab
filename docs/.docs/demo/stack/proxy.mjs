// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Local stand-in for the two oauth2-proxy instances of the deployment (no Keycloak):
// one listening port for each persona of personas.json, which injects that persona's
// identity headers, for HTTP and WebSockets.
//
//   student port:    /wisp/ -> wisp, /api/presence/ and /api/student/ -> backoffice :8081
//                    (X-Forwarded-Email, -User, -Preferred-Username), the rest -> web.
//   instructor port: everything -> backoffice :8080 (the same headers, the instructor's).
//
// More jobs, all for the demo only:
//   - DIRECTORY_PORT: a tiny read-only stand-in of the Keycloak admin API the backoffice
//     polls (backoffice/keycloak.go), so the backoffice knows the personas' names.
//   - The page has a tailnet built in (KW_TAILNET: a login server, its key, an exit node).
//     The proxy puts the stack's in its place in the page's JavaScript (TAILNET_SERVER,
//     headscale's public key from HEADSCALE_KEY_URL, TAILNET_EXIT), so a demo page joins the
//     local headscale and never contacts another one. Without TAILNET_SERVER, or while
//     headscale does not answer, the string is blank (no tailnet). A page that is built
//     without KW_TAILNET has no string to replace (build-catalogue.sh gives it a placeholder).
//   - PAGE_REWRITES: a JSON list of ["regular expression", "replacement"] pairs (flag g; in
//     the replacement, $1 is the first group) for a page that is built with a deployment's
//     brand pack. The proxy applies them to the page's JS, HTML and manifest: the product's
//     plain name ("Linux Lab") in place of the brand's, a plain name for the desktop theme in
//     Settings, Desktop, and no link to a real host in the Web window's Home. The takes' page
//     had the first customer's brand; its pairs are not in the repository. Default: no pair
//     (the public brand pack needs none).
//   - The assistant's LiteLLM of the stack is plain HTTP: the proxy adds
//     `allow_insecure_http = true` to the page's Codewhale provider (REWRITES).
//   - Log out (/oauth2/sign_out on a student's port) answers a plain signed-out page of the
//     demo (SIGNED_OUT), in place of the school's sign-in page.
//   - TLS_STATIC ("port=host:port,..."): more HTTPS ports with no identity, each to one
//     upstream, WebSockets too (the docs site of the backoffice's Docs link,
//     https://docs.campus.example; headscale, https://ts.campus.example:4764).
//   - TLS_LISTENERS ("persona=port,..."), with TLS_CERT and TLS_KEY: the same service over
//     HTTPS on more ports, for the recording's names (https://lab.campus.example and
//     https://backoffice.campus.example, mapped to these ports by the recording browsers).
//   - DIRECTORY_PORT also answers the token endpoint where the backoffice gets its Kurento
//     token (KURENTO_TOKEN_URL): the local KMS does not check the token.
// Node 24, no dependencies.
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { readFileSync } from "node:fs";

const cfg = JSON.parse(readFileSync(process.env.PERSONAS ?? new URL("./personas.json", import.meta.url), "utf8"));
const WEB = upstream(process.env.WEB_UPSTREAM ?? "web:3000");
const WISP = upstream(process.env.WISP_UPSTREAM ?? "wisp:5001");
const BO_STUDENT = upstream(process.env.BACKOFFICE_STUDENT_UPSTREAM ?? "backoffice:8081");
const BO_UI = upstream(process.env.BACKOFFICE_UI_UPSTREAM ?? "backoffice:8080");
const DIRECTORY_PORT = Number(process.env.DIRECTORY_PORT ?? 8180);
/** The page's KW_TAILNET: "<login server> <mkey:hex> <exit node>", or "" (no tailnet). */
let tailnet = "";
async function refreshTailnet() {
	const server = process.env.TAILNET_SERVER, url = process.env.HEADSCALE_KEY_URL;
	if (!server || !url) return;
	try {
		const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
		const k = (await r.json()).publicKey;
		if (/^mkey:[0-9a-f]{64}$/.test(k ?? "")) tailnet = [server, k, process.env.TAILNET_EXIT ?? ""].join(" ").trim();
	} catch {}
}
refreshTailnet();
setInterval(refreshTailnet, 30_000); // headscale's key is new after down.sh --reset
/** PAGE_REWRITES: the text changes for a page with a deployment's brand pack ([RegExp, replacement]). */
const PAGE_REWRITES = JSON.parse(process.env.PAGE_REWRITES || "[]").map(([re, to]) => [new RegExp(re, "g"), String(to)]);
const REWRITES = [
	// The page's KW_TAILNET, whatever its login server: "<URL> mkey:<64 hex>[ <exit node>]".
	[/https?:\/\/[A-Za-z0-9.-]+(?::\d+)? mkey:[0-9a-f]{64}(?: [a-z0-9-]+)?/g, () => tailnet],
	...PAGE_REWRITES,
	// Codewhale accepts plain HTTP only with this key of its provider (the deployment's
	// LiteLLM is HTTPS; the stack's is http://llm.campus.example:4000). The page's setup
	// (web/src/codewhale.ts) keeps the provider's other keys, so the key stays.
	[/"kind": "openai-compatible", "base_url": cfg\["baseUrl"\],/g, '"kind": "openai-compatible", "allow_insecure_http": True, "base_url": cfg["baseUrl"],'],
];
/** Paths whose answer may be text to rewrite: no extension (the page), .html, .js, .mjs, .webmanifest. */
const TEXTUAL = /^\/(?:[^?.]*|[^?]*\.(?:html|m?js|webmanifest))(?:\?.*)?$/;
const REWRITE_TYPES = /text\/html|javascript|manifest\+json|application\/json/;

/**
 * The page after Log out (the deployment: oauth2-proxy ends the session, and the school's
 * sign-in page asks for a new email code). A plain page of the demo: no brand, no form.
 */
const SIGNED_OUT = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Signed out · Linux Lab</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:linear-gradient(160deg,#1d1f73 0%,#151652 50%,#0b0c33 100%);
font:16px/1.5 "Liberation Sans",Arial,system-ui,sans-serif;color:#0f172a}
main{background:#fff;border-radius:14px;padding:32px 40px;max-width:420px;box-shadow:0 20px 50px rgb(0 0 0/30%)}
h1{margin:0 0 8px;font-size:22px}p{margin:0 0 20px;color:#475569}
a{display:inline-block;background:#151652;color:#fff;text-decoration:none;padding:9px 18px;border-radius:8px;font-weight:600}
</style></head><body><main><h1>You are signed out</h1>
<p>Your files are saved in this browser. Sign in again to go on with your lab.</p>
<a href="/">Sign in again</a></main></body></html>`;

function upstream(s) {
	const [host, port] = s.split(":");
	return { host, port: Number(port) };
}

const people = [cfg.instructor, ...cfg.students];

/** The upstream of a request, by persona and path. */
function route(persona, path) {
	if (persona === cfg.instructor) return BO_UI;
	if (path.startsWith("/wisp/")) return WISP;
	if (path.startsWith("/api/presence/") || path.startsWith("/api/student/")) return BO_STUDENT;
	return WEB;
}

/** The request's headers with the persona's identity (and no client-sent identity). */
function headersFor(persona, req) {
	const h = {};
	for (const [k, v] of Object.entries(req.headers)) {
		const l = k.toLowerCase();
		if (l.startsWith("x-forwarded-") || l === "x-real-ip" || l === "x-auth-request-email" || l === "authorization") continue;
		h[k] = v;
	}
	// The persona's address (personas.json, documentation range) stands for the client's.
	const ip = persona.ip ?? req.socket.remoteAddress?.replace(/^::ffff:/, "") ?? "127.0.0.1";
	h["x-forwarded-email"] = persona.email;
	h["x-forwarded-user"] = persona.username;
	h["x-forwarded-preferred-username"] = persona.username;
	h["x-forwarded-for"] = ip;
	h["x-real-ip"] = ip;
	h["x-forwarded-host"] = req.headers.host ?? `localhost:${persona.port}`;
	h["x-forwarded-proto"] = req.socket.encrypted ? "https" : "http";
	return h;
}

function serve(persona) {
	const srv = http.createServer();
	attach(srv, persona);
	srv.listen(persona.port, "0.0.0.0", () => console.log(`demo proxy: ${persona.username} on :${persona.port}`));
}

/** The same service over HTTPS on another port (TLS_LISTENERS). */
function serveTLS(persona, port) {
	const srv = https.createServer({ cert: readFileSync(process.env.TLS_CERT), key: readFileSync(process.env.TLS_KEY) });
	attach(srv, persona);
	srv.listen(port, "0.0.0.0", () => console.log(`demo proxy: ${persona.username} on :${port} (HTTPS)`));
}

/** The persona's request and upgrade handlers on a server. */
function attach(srv, persona) {
	srv.on("request", (req, res) => {
		const path = req.url ?? "/";
		if (persona !== cfg.instructor && path.startsWith("/oauth2/sign_out")) {
			res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(SIGNED_OUT);
			return;
		}
		const up = route(persona, path);
		const headers = headersFor(persona, req);
		const rewrite = up === WEB && req.method === "GET" && TEXTUAL.test(path);
		if (rewrite) {
			headers["accept-encoding"] = "identity";
			delete headers["if-none-match"];
			delete headers["if-modified-since"];
		}
		const preq = http.request({ host: up.host, port: up.port, method: req.method, path, headers }, (pres) => {
			if (!rewrite || pres.statusCode !== 200 || !REWRITE_TYPES.test(pres.headers["content-type"] ?? "")) {
				res.writeHead(pres.statusCode ?? 502, pres.rawHeaders.length ? rawToObj(pres.rawHeaders) : pres.headers);
				pres.pipe(res);
				return;
			}
			const chunks = [];
			pres.on("data", (c) => chunks.push(c));
			pres.on("end", () => {
				let text = Buffer.concat(chunks).toString("utf8");
				for (const [re, to] of REWRITES) text = text.replace(re, to);
				const body = Buffer.from(text, "utf8");
				const h = { ...pres.headers };
				delete h["content-encoding"];
				delete h["transfer-encoding"];
				delete h["etag"];
				h["content-length"] = String(body.length);
				res.writeHead(200, h).end(body);
			});
			pres.on("error", () => res.destroy());
		});
		preq.on("error", (e) => {
			if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain" });
			res.end(`demo proxy: ${up.host}:${up.port}: ${e.message}\n`);
		});
		req.pipe(preq);
	});
	srv.on("upgrade", (req, sock, head) => {
		const up = route(persona, req.url ?? "/");
		const headers = headersFor(persona, req);
		const conn = net.connect(up.port, up.host, () => {
			let raw = `${req.method} ${req.url} HTTP/1.1\r\n`;
			for (const [k, v] of Object.entries(headers)) for (const x of Array.isArray(v) ? v : [v]) raw += `${k}: ${x}\r\n`;
			conn.write(raw + "\r\n");
			if (head?.length) conn.write(head);
			sock.pipe(conn).pipe(sock);
		});
		const end = () => { sock.destroy(); conn.destroy(); };
		conn.on("error", end);
		sock.on("error", end);
		conn.on("close", end);
		sock.on("close", end);
	});
}

/** Keeps repeated headers (set-cookie) as arrays. */
function rawToObj(raw) {
	const o = {};
	for (let i = 0; i < raw.length; i += 2) {
		const k = raw[i];
		if (k in o) o[k] = [].concat(o[k], raw[i + 1]);
		else o[k] = raw[i + 1];
	}
	return o;
}

/**
 * The read-only stand-in of the Keycloak admin API: the token, the console client, the
 * accounts (the class and personas.json's other accounts: about 20) and their sign-in
 * sessions (each student of the class, and the accounts with "session": an invented start
 * before this process started, and a last access that follows the clock).
 */
function directory() {
	const t0 = Date.parse("2026-12-01T09:00:00Z");
	const people = [...cfg.students.map((p) => ({ ...p, session: true })), ...(cfg.accounts ?? [])];
	const users = people.map((p) => ({ id: p.username, username: p.username, email: p.email, firstName: p.first,
		lastName: p.last, enabled: true, createdTimestamp: p.created ? Date.parse(p.created) : t0 }));
	const started = Date.now();
	const sessions = () => people.filter((p) => p.session).map((p, i) => ({ id: `s-${p.username}`, username: p.username, userId: p.username,
		ipAddress: p.ip ?? "192.0.2.99", start: started - (20 + i * 7) * 60_000, lastAccess: Math.max(started, Date.now() - (i % 5) * 45_000) }));
	const json = (res, v) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(v));
	http.createServer((req, res) => {
		const u = new URL(req.url ?? "/", "http://directory");
		if (req.method === "POST" && u.pathname.endsWith("/protocol/openid-connect/token")) {
			req.resume();
			return json(res, { access_token: "demo-directory", expires_in: 3600, token_type: "Bearer" });
		}
		if (req.method !== "GET" || !u.pathname.startsWith("/admin/realms/")) return res.writeHead(404).end();
		if (u.pathname.endsWith("/clients")) return json(res, [{ id: "console", clientId: u.searchParams.get("clientId") ?? "console" }]);
		if (u.pathname.endsWith("/user-sessions")) return json(res, sessions());
		if (u.pathname.endsWith("/users")) {
			const q = (u.searchParams.get("email") ?? "").toLowerCase();
			const exact = u.searchParams.get("exact") === "true";
			return json(res, users.filter((x) => !q || (exact ? x.email === q : x.email.includes(q))));
		}
		res.writeHead(404).end();
	}).listen(DIRECTORY_PORT, "0.0.0.0", () => console.log(`demo directory on :${DIRECTORY_PORT}`));
}

for (const p of people) serve(p);
for (const item of (process.env.TLS_LISTENERS ?? "").split(",").filter(Boolean)) {
	const [name, port] = item.split("=");
	const p = people.find((x) => x.username === name);
	if (!p) throw new Error(`TLS_LISTENERS: no persona ${name}`);
	serveTLS(p, Number(port));
}
/** HTTPS to one upstream, with no identity and no rewrite (TLS_STATIC). */
function serveStatic(port, up) {
	const srv = https.createServer({ cert: readFileSync(process.env.TLS_CERT), key: readFileSync(process.env.TLS_KEY) }, (req, res) => {
		const headers = { ...req.headers, "x-forwarded-proto": "https" };
		const preq = http.request({ host: up.host, port: up.port, method: req.method, path: req.url, headers }, (pres) => {
			res.writeHead(pres.statusCode ?? 502, rawToObj(pres.rawHeaders));
			pres.pipe(res);
		});
		preq.on("error", (e) => {
			if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain" });
			res.end(`demo proxy: ${up.host}:${up.port}: ${e.message}\n`);
		});
		req.pipe(preq);
	});
	srv.on("upgrade", (req, sock, head) => {
		const conn = net.connect(up.port, up.host, () => {
			let raw = `${req.method} ${req.url} HTTP/1.1\r\n`;
			for (let i = 0; i < req.rawHeaders.length; i += 2) raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
			conn.write(raw + "x-forwarded-proto: https\r\n\r\n");
			if (head?.length) conn.write(head);
			sock.pipe(conn).pipe(sock);
		});
		const end = () => { sock.destroy(); conn.destroy(); };
		conn.on("error", end);
		sock.on("error", end);
		conn.on("close", end);
		sock.on("close", end);
	});
	srv.listen(port, "0.0.0.0", () => console.log(`demo proxy: :${port} (HTTPS) -> ${up.host}:${up.port}`));
}
for (const item of (process.env.TLS_STATIC ?? "").split(",").filter(Boolean)) {
	const [port, target] = item.split("=");
	serveStatic(Number(port), upstream(target));
}
directory();
