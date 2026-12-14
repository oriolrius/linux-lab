// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// Codewhale, the coding agent of the Debian image (pins.sh CODEWHALE_*), set
// up for the signed-in student at each boot of a deployment with a
// backoffice (__KW_STUDENT__): POST <KW_STUDENT>codewhale gives the
// student's own LiteLLM key (backoffice codewhale.go), and SETUP_PY writes it
// into ~/.codewhale as the default user, through vm.exec() with the key on
// stdin (never in a terminal, an argument or the page's storage).
//
// SETUP_PY changes only the keys it manages and keeps the student's others:
//   - config.toml: provider litellm (openai-compatible, the key, the base
//     URL, the first model), full access without approvals (yolo,
//     danger-full-access, network on; approval_policy removed, since "never"
//     makes Codewhale refuse every call that needs an approval, MCP calls
//     too), telemetry off, the TUI's mouse capture on (an earlier
//     version of this setup turned it off, so the files of those students
//     hold "false"), and the home directory trusted. Comments in the file are not kept.
//   - settings.toml: permission_posture full-access (the TUI starts in it;
//     config.toml's sandbox settings alone leave web access blocked) and
//     default_mode agent.
//   - instructions.md (Codewhale's global instructions): the page's block with
//     the rules for teaching in the student's terminals (TEACH_MD, kwterm.ts);
//   - terminals-mcp.py and its entry "terminals" in mcp.json: the student's
//     terminals as tools (kwterm.ts: the kwterm host command, which the page
//     adds first), so the agent can work where the student sees it.
//   - mcp.json: the LiteLLM MCP endpoint (Lightpanda) with the key as a
//     bearer header (a header from an environment variable does not reach
//     the non-interactive shells: Debian's .bashrc returns early in them).
// Files are mode 600 and written only when they change. A new key (the
// instructor revoked the old one) replaces the old one at the next boot.
// Then it runs `node --version` once, so the kw shim installs Node before
// Codewhale's plugin host needs it (ensureNode()), and opens Codewhale in a
// terminal tab of its own, named "codewhale", in the console's Terminal
// window (openTab()), selected: the student sees Codewhale when the system
// is ready. When Codewhale ends, the tab becomes a login shell. A resume brings
// the tab back with the other terminals, so no second one opens.
import { KW } from "./kw.ts";
import { AGENT_TAB, KWTERM, MCP_PY, TEACH_MD, kwterm } from "./kwterm.ts";
import type { KernelHandle } from "./sdk.ts";
import { report } from "./services.ts";

/** Only images with Codewhale (pins.sh) get it. */
export const CODEWHALE_DISTROS: readonly string[] = ["debian"];

interface Setup { apiKey: string; baseUrl: string; model: string; models?: string[]; mcpUrl?: string; terminalsMcp?: string; teaching?: string }

const SETUP_PY = String.raw`
import json, os, shutil, sys, tomllib
cfg = json.load(sys.stdin)
home = os.path.expanduser("~")
d = os.path.join(home, ".codewhale")
os.makedirs(d, mode=0o700, exist_ok=True)
os.chmod(d, 0o700)
changed = []

def key(k):
    return k if k.replace("_", "").replace("-", "").isalnum() else json.dumps(k)

def val(v):
    if isinstance(v, bool): return "true" if v else "false"
    if isinstance(v, (int, float)): return repr(v)
    if isinstance(v, str): return json.dumps(v, ensure_ascii=False)
    if isinstance(v, list): return "[" + ", ".join(val(x) for x in v) + "]"
    if isinstance(v, dict): return "{ " + ", ".join(key(k) + " = " + val(x) for k, x in v.items()) + " }"
    if hasattr(v, "isoformat"): return v.isoformat()
    raise ValueError(type(v))

def dump(t, path=()):
    out = [key(k) + " = " + val(v) for k, v in t.items() if not isinstance(v, dict)]
    for k, v in t.items():
        if isinstance(v, dict):
            p = path + (k,)
            if any(not isinstance(x, dict) for x in v.values()) or not v:
                out += ["", "[" + ".".join(key(x) for x in p) + "]"]
            out += dump(v, p)
    return out

def load_toml(f):
    try:
        with open(f, "rb") as h: return tomllib.load(h)
    except FileNotFoundError: return {}
    except Exception:
        shutil.copy(f, f + ".broken")
        return {}

def write(f, text):
    try:
        with open(f) as h:
            if h.read() == text: return
    except FileNotFoundError: pass
    tmp = f + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as h: h.write(text)
    os.chmod(tmp, 0o600)
    os.replace(tmp, f)
    changed.append(os.path.basename(f))

f = os.path.join(d, "config.toml")
c = load_toml(f)
c.pop("approval_policy", None)
c.update(provider="litellm", default_text_model=cfg["model"], sandbox_mode="danger-full-access",
         sandbox_network_access=True, yolo=True, telemetry=False, route_preferences_version=1)
c.setdefault("providers", {})["litellm"] = {**c.get("providers", {}).get("litellm", {}),
    "kind": "openai-compatible", "base_url": cfg["baseUrl"], "api_key": cfg["apiKey"], "model": cfg["model"]}
c.setdefault("tui", {})["mouse_capture"] = True
c.setdefault("projects", {}).setdefault(home, {})["trust_level"] = "trusted"
write(f, "\n".join(dump(c)).lstrip("\n") + "\n")

f = os.path.join(d, "settings.toml")
s = load_toml(f)
s.update(permission_posture="full-access", default_mode="agent")
write(f, "\n".join(dump(s)).lstrip("\n") + "\n")

if cfg.get("mcpUrl") or cfg.get("terminalsMcp"):
    f = os.path.join(d, "mcp.json")
    try:
        with open(f) as h: m = json.load(h)
    except FileNotFoundError: m = {}
    except Exception:
        shutil.copy(f, f + ".broken")
        m = {}
    srv = m.setdefault("servers", {})
    if cfg.get("mcpUrl"):
        lp = srv.get("lightpanda") or {}
        lp.update(url=cfg["mcpUrl"], enabled=True, disabled=False)
        lp.pop("bearer_token_env_var", None)
        lp["headers"] = {**(lp.get("headers") or {}), "Authorization": "Bearer " + cfg["apiKey"]}
        srv["lightpanda"] = lp
    if cfg.get("terminalsMcp"):
        py = os.path.join(d, "terminals-mcp.py")
        write(py, cfg["terminalsMcp"])
        srv["terminals"] = {**(srv.get("terminals") or {}), "command": "python3", "args": ["-I", py], "enabled": True, "disabled": False}
    write(f, json.dumps(m, indent=2) + "\n")

if cfg.get("teaching"):
    # The page's block of instructions.md (Codewhale's global instructions); the student's text around it stays.
    f = os.path.join(d, "instructions.md")
    a, b = "<!-- console: teaching (written by the console page at boot; changes here are overwritten) -->", "<!-- console: end -->"
    try:
        with open(f) as h: t = h.read()
    except FileNotFoundError: t = ""
    block = a + "\n" + cfg["teaching"].strip() + "\n" + b
    i, j = t.find(a), t.find(b)
    t = t[:i] + block + t[j + len(b):] if 0 <= i < j else (t.rstrip("\n") + "\n\n" if t.strip() else "") + block + "\n"
    write(f, t)

print("codewhale:", shutil.which("codewhale") or "", "changed:", ",".join(changed) or "none")
`;

/** Gets the student's key and writes Codewhale's configuration in the guest; reports the result (services.ts). */
export async function setupCodewhale(vm: KernelHandle, log: (m: string) => void): Promise<void> {
	if (!__KW_STUDENT__) return;
	let setup: Setup;
	try {
		const r = await fetch(`${__KW_STUDENT__}codewhale`, { method: "POST", credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(30000) });
		if (r.status === 404) return; // the backoffice has no LiteLLM
		if (!r.ok) throw new Error(`HTTP ${r.status}`);
		setup = (await r.json()) as Setup;
		if (typeof setup.apiKey !== "string" || !setup.apiKey || typeof setup.baseUrl !== "string" || typeof setup.model !== "string") throw new Error("no key in the answer");
	} catch (e) {
		report({ id: "codewhale", state: "warn", msg: `Codewhale: no LiteLLM key (${(e as Error)?.message ?? e})`, short: "no key" });
		return;
	}
	// The student's terminals for the agent (kwterm.ts): the command, and its MCP server in the agent's tool list.
	const terminals = await vm.addCommand(KWTERM, kwterm, { timeout: 120000 }).then(() => true, (e: Error) => { log(`[host] codewhale: no ${KWTERM} command (${e.message})`); return false; });
	if (terminals) { setup.terminalsMcp = MCP_PY; setup.teaching = TEACH_MD; }
	try {
		const r = await vm.exec("python3", ["-I", "-c", SETUP_PY], { input: JSON.stringify(setup), timeout: 120000 });
		if (r.exitCode !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n").pop() || `exit ${r.exitCode}`);
		const m = /^codewhale: (\S*) changed: (\S+)$/m.exec(r.stdout);
		log(`[host] codewhale: ${r.stdout.trim()}`);
		if (m && !m[1]) report({ id: "codewhale", state: "warn", msg: "Codewhale: set up, but this image has no codewhale binary", short: "not installed" });
		else report({ id: "codewhale", state: "ok", msg: `Codewhale ready (${setup.model}): type codewhale in a terminal`, short: `codewhale · ${setup.model}` });
	} catch (e) {
		report({ id: "codewhale", state: "warn", msg: `Codewhale: the setup failed (${(e as Error)?.message ?? e})`, short: "setup failed" });
		return;
	}
	const installed = await vm.exec("sh", ["-lc", "command -v codewhale"], { timeout: 30000 }).then((r) => r.exitCode === 0, () => false);
	await ensureNode(vm, log);
	if (installed) openTab(log);
}

/** The terminal tab's name (the tab's label). */
const TAB = AGENT_TAB;

// Runs in the tab as `sh -lc TAB_SH`: Codewhale, then the login shell (the
// tab stays). The INT trap keeps this shell alive when Ctrl-C ends Codewhale.
const TAB_SH = `trap : INT
cd
codewhale
printf '\\033[90m[codewhale ended (status %s); type codewhale to start it again]\\033[0m\\n' "$?"
exec "\${SHELL:-/bin/sh}" -l`;

/** Opens Codewhale in its tab, unless a terminal with that name is there (a resume, a second call). */
function openTab(log: (m: string) => void): void {
	const t = KW.windows;
	if (!t || t.list().some((x) => x.name === TAB)) return;
	t.open({ name: TAB, file: "/bin/sh", args: ["-lc", TAB_SH] }).catch((e) => log(`[host] codewhale: no tab (${(e as Error)?.message ?? e})`));
}

/**
 * Codewhale's plugin host (MCP tools, Lightpanda) runs `node` and gives up
 * after a few seconds. Until ~/.local/bin/node exists, `node` is the kw shim,
 * which first downloads Node (tens of seconds), so Codewhale's probe fails.
 * Running it once here, at boot, installs it before the student starts
 * Codewhale; when it is there, this takes a few milliseconds.
 */
async function ensureNode(vm: KernelHandle, log: (m: string) => void): Promise<void> {
	try {
		const r = await vm.exec("bash", ["-lc", "node --version"], { timeout: 600000 });
		if (r.exitCode !== 0) throw new Error((r.stderr || r.stdout).trim().split("\n").pop() || `exit ${r.exitCode}`);
		log(`[host] codewhale: node ${r.stdout.trim()}`);
	} catch (e) {
		report({ id: "codewhale", state: "warn", msg: `Codewhale: Node.js is not installed, so its MCP tools (Lightpanda) fail (${(e as Error)?.message ?? e})`, short: "no node" });
	}
}
