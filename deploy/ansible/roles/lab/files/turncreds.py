# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Oriol Rius
"""TURN REST API credentials for the stack's coturn (use-auth-secret).

Runs behind oauth2-proxy (kurento-auth) only, on the stack's network: every request has passed
its check (a bearer token of the backoffice's client). X-Forwarded-Preferred-Username or
X-Forwarded-User, set by oauth2-proxy, is only a label in the TURN user name.

GET /turn/credentials -> {"iceServers": [...], "ttl": N, "expires": unix}
Environment: TURN_HOST, TURN_PORT (3478), TURN_TLS_PORT (5349; 0: no TLS), TURN_TTL (3600),
TURN_SECRET_FILE (/run/secrets/turn_secret).
"""
import base64, hashlib, hmac, json, os, re, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SECRET = open(os.environ.get("TURN_SECRET_FILE", "/run/secrets/turn_secret"), "rb").read().strip()
HOST = os.environ["TURN_HOST"]
PORT = int(os.environ.get("TURN_PORT", "3478"))
TLS_PORT = int(os.environ.get("TURN_TLS_PORT", "5349"))
TTL = int(os.environ.get("TURN_TTL", "3600"))
URLS = [f"stun:{HOST}:{PORT}", f"turn:{HOST}:{PORT}?transport=udp", f"turn:{HOST}:{PORT}?transport=tcp"]
if TLS_PORT:
    URLS.append(f"turns:{HOST}:{TLS_PORT}?transport=tcp")


class H(BaseHTTPRequestHandler):
    server_version = "turncreds"
    sys_version = ""

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/healthz":
            return self.send(200, {"ok": True})
        if path != "/turn/credentials":
            return self.send(404, {"error": "not found"})
        who = self.headers.get("X-Forwarded-Preferred-Username") or self.headers.get("X-Forwarded-User") or "anon"
        who = re.sub(r"[^A-Za-z0-9._@-]", "_", who)[:64]
        exp = int(time.time()) + TTL
        user = f"{exp}:{who}"
        cred = base64.b64encode(hmac.new(SECRET, user.encode(), hashlib.sha1).digest()).decode()
        self.send(200, {"iceServers": [{"urls": URLS, "username": user, "credential": cred}], "ttl": TTL, "expires": exp})

    def send(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, fmt, *args):
        print(f"{self.headers.get('X-Forwarded-User', '-')} {fmt % args}", flush=True)


if __name__ == "__main__":
    ThreadingHTTPServer(("0.0.0.0", 8080), H).serve_forever()
