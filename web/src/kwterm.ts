// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// kwterm: the page's terminals for programs in the guest, so the student's
// coding agent (codewhale.ts) can work in terminals the student sees, not
// only in its own hidden tool calls. It is a host command (the SDK's
// commands.ts: a guest program whose code runs here, in the page), so it
// needs no network, no token and no kernel change:
//
//   kwterm list                          the terminals: number, state, name
//   kwterm open [NAME]                   a new terminal (a login shell); prints its number
//   kwterm type N [--no-enter] [--wait MS] [--] TEXT...
//                                        types TEXT into terminal N as a person does, then
//                                        Enter; after MS (default 1500) prints the screen's end
//   kwterm key N KEY...                  keys: enter tab esc space backspace up down left
//                                        right home end pgup pgdn ctrl-a ... ctrl-z
//   kwterm read N [LINES]                the last LINES (default 40) of terminal N's text
//
// The agent's terminals open in one Terminal window of their own, beside the
// one the agent runs in. kwterm does not type into the agent's own terminal
// (the one named AGENT_TAB): its keys would go into the agent's prompt. The
// student sees a toast when a program opens a terminal, and the first time
// it types into one. MCP_PY is a stdio MCP server over this command, for the
// agent's tool list (codewhale.ts writes it into the guest).
import { KW } from "./kw.ts";
import type { HostCommand, HostCommandContext } from "./sdk.ts";

/** The command's name in the guest (/run/kw/bin/kwterm). */
export const KWTERM = "kwterm";
/** The name of the terminal the agent runs in (codewhale.ts opens it). */
export const AGENT_TAB = "codewhale";

const MAX_TEXT = 4000;
const MAX_LINES = 500;
const MAX_WAIT_MS = 60000;
/** Between two typed characters, so the student can follow. */
const PACE_MS = 12;

const KEYS: Record<string, string> = {
	enter: "\r", tab: "\t", esc: "\x1b", space: " ", backspace: "\x7f",
	up: "\x1b[A", down: "\x1b[B", right: "\x1b[C", left: "\x1b[D",
	home: "\x1b[H", end: "\x1b[F", pgup: "\x1b[5~", pgdn: "\x1b[6~",
};

const USAGE = `usage: kwterm list | open [NAME] | type N [--no-enter] [--wait MS] [--] TEXT... | key N KEY... | read N [LINES]
`;

class Fail extends Error {}

/** The Terminal window the agent's terminals are tabs of, while it is there. */
let agentWindow: string | undefined;
/** The terminals a program has typed into (the toast shows once for each). */
const typedInto = new Set<number>();

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
	const t = setTimeout(done, ms);
	function done() { clearTimeout(t); signal.removeEventListener("abort", done); resolve(); }
	signal.addEventListener("abort", done, { once: true });
});

function terminal(arg: string | undefined) {
	const n = Number(arg);
	const t = Number.isInteger(n) ? KW.windows?.list().find((x) => x.n === n) : undefined;
	if (!t) throw new Fail(`no terminal ${arg ?? ""}: kwterm list shows them`);
	return t;
}

function writable(arg: string | undefined) {
	const t = terminal(arg);
	if (t.name === AGENT_TAB) throw new Fail(`terminal ${t.n} is the agent's own: open another one (kwterm open)`);
	if (t.state !== "open") throw new Fail(`terminal ${t.n} is not open (${t.state})`);
	return t;
}

function tail(n: number, lines: number): string {
	const all = (KW.windows?.text(n) ?? "").split("\n").map((l) => l.trimEnd());
	while (all.length && !all[all.length - 1]) all.pop();
	return all.slice(-lines).join("\n") + "\n";
}

function keyBytes(name: string): string {
	const k = name.toLowerCase();
	if (KEYS[k]) return KEYS[k]!;
	const m = /^(?:ctrl-|\^)([a-z])$/.exec(k);
	if (m) return String.fromCharCode(m[1]!.charCodeAt(0) & 0x1f);
	throw new Fail(`no key ${name}: enter tab esc space backspace up down left right home end pgup pgdn ctrl-a ... ctrl-z`);
}

async function run(c: HostCommandContext): Promise<string> {
	const t = KW.windows;
	if (!t) throw new Fail("the terminals are not ready");
	const [cmd, ...args] = c.args;
	switch (cmd) {
		case "list":
			return t.list().map((x) => `${x.n}\t${x.state}\t${x.name}${x.name === AGENT_TAB ? "\t(the agent's own: not for kwterm type)" : ""}`).join("\n") + "\n";
		case "open": {
			const name = args.join(" ").replace(/[^\x20-\x7e]/g, "").trim().slice(0, 24) || undefined;
			if (name === AGENT_TAB) throw new Fail(`the name ${AGENT_TAB} is the agent's own terminal`);
			const where = agentWindow && t.list().some((x) => x.window === agentWindow) ? agentWindow : "new";
			const info = await t.open({ name, window: where });
			agentWindow = info.window ?? agentWindow;
			KW.ui?.toast(`A program opened terminal ${info.n}${name ? ` (${name})` : ""}`, { ms: 6000 });
			return `${info.n}\n`;
		}
		case "type": {
			const term = writable(args.shift());
			let enter = true, wait = 1500;
			for (;;) {
				if (args[0] === "--no-enter") { enter = false; args.shift(); }
				else if (args[0] === "--wait") { args.shift(); wait = Math.min(MAX_WAIT_MS, Math.max(0, Number(args.shift()) || 0)); }
				else { if (args[0] === "--") args.shift(); break; }
			}
			const text = args.join(" ").replace(/\r?\n/g, "\r");
			if (!text && !enter) throw new Fail("no text");
			if (text.length > MAX_TEXT) throw new Fail(`the text is longer than ${MAX_TEXT} characters: write a file and run it`);
			if (!typedInto.has(term.n)) {
				typedInto.add(term.n);
				KW.ui?.toast(`A program types into terminal ${term.n}${term.name ? ` (${term.name})` : ""}`, { ms: 6000 });
			}
			for (const ch of text) {
				if (c.signal.aborted) return "";
				t.send(term.n, ch);
				await sleep(PACE_MS, c.signal);
			}
			if (enter) t.send(term.n, "\r");
			await sleep(wait, c.signal);
			return tail(term.n, 30);
		}
		case "key": {
			const term = writable(args.shift());
			if (!args.length) throw new Fail("no key");
			const bytes = args.map(keyBytes);
			for (const b of bytes) {
				t.send(term.n, b);
				await sleep(60, c.signal);
			}
			await sleep(500, c.signal);
			return tail(term.n, 30);
		}
		case "read": {
			const term = terminal(args[0]);
			return tail(term.n, Math.min(MAX_LINES, Math.max(1, Number(args[1]) || 40)));
		}
		default:
			throw new Fail(USAGE.trimEnd());
	}
}

/** The kwterm host command (vm.addCommand(KWTERM, kwterm)). */
export const kwterm: HostCommand = async (c) => {
	try {
		return await run(c);
	} catch (e) {
		// A Fail is the caller's mistake, said in one line; anything else is ours.
		const w = c.stderr.getWriter();
		await w.write(`kwterm: ${(e as Error)?.message ?? e}\n`).catch(() => {});
		w.releaseLock();
		return e instanceof Fail ? 2 : 1;
	}
};

/**
 * A stdio MCP server (JSON-RPC, a message per line) that gives kwterm to the
 * agent as tools. Python's standard library only.
 */
/** The rules for the agent when it teaches in the student's terminals: the page's block of Codewhale's global instructions (codewhale.ts). */
export const TEACH_MD = `# Teaching in the student's terminals

You run in a student's Linux console, in a workshop. The student learns by
watching you work and then doing the same. The \`terminals\` tools type in
terminals the student sees. When the student asks how to do something, or asks
you to do something they want to learn, show it there, step by step.

## Each step

1. Say in one short sentence what the next command does and why.
2. Type one command with \`type_in_terminal\`.
3. Read the output and say in one or two plain sentences what it shows.
4. Go on with the next step.

## Commands the student can follow

- One command for each step. No \`&&\`, \`;\` or \`||\` chains.
- Keep a command short enough to read at a glance and to type again from memory.
- At most one pipe, and only when the step is about pipes. If not, run the two
  commands one after the other.
- No heredocs, no \`sh -c\` or \`python -c\` one-liners, no loops in one line, no
  \`sed\`/\`awk\` programs, no nested \`$(...)\`.
- To make or change a file, open it in \`nano\` when the student has to learn its
  content. If not, write the file with your own tools, say that you did, and
  show it with \`cat\`.
- Use the long form of an option when it is clearer (\`--all\`, not \`-a\`) and say
  what each option does the first time.
- Use plain names and relative paths. \`cd\` into the directory first, as a step.
- Do not hide output (\`-q\`, \`> /dev/null\`, \`2>&1\`) unless the step is about it.
- Show the result of a step with a simple command (\`ls\`, \`cat\`, \`pwd\`,
  \`git status\`) before the next step.

## Pace

- Use one terminal for one topic and keep it. Open a second one only for a
  program that must keep running (a server, a log).
- After about five steps, stop, give a summary of what was done, and ask the
  student if they want to go on or to try the next step themselves.
- When a command fails, do not hide it: say what the message means, then show
  the correction as a new step.
- For a long job (an install, a build), say that it takes time and set
  \`wait_ms\` for it. Do not split it into clever parts.
- Use your hidden tools only to look (read a file, search). Each step the
  student must learn goes through a visible terminal.
- Never type a password, a key or a token in a visible terminal.
- Answer in the student's language and with simple words.

These rules are for teaching. When the student asks only for a result ("just do
it", "fix it"), work with your own tools and give a short account of what you did.
`;

export const MCP_PY = String.raw`#!/usr/bin/env python3
# Terminals of the console as MCP tools: a thin layer over the kwterm command
# (written by the console page at boot; changes here are overwritten).
import json, os, subprocess, sys

KWTERM = "/run/kw/bin/kwterm" if os.path.exists("/run/kw/bin/kwterm") else "kwterm"
TERM = {"type": "integer", "description": "The terminal's number, from list_terminals or open_terminal"}
TOOLS = [
    {"name": "list_terminals",
     "description": "List the terminals the student sees in the console: number, state and name. Terminal 0 is the system console.",
     "inputSchema": {"type": "object", "properties": {}}},
    {"name": "open_terminal",
     "description": "Open a new terminal (a login shell) that the student sees, in a window beside yours. Returns its number. Use it to show the student commands step by step.",
     "inputSchema": {"type": "object", "properties": {"name": {"type": "string", "description": "A short label for its tab"}}}},
    {"name": "type_in_terminal",
     "description": "Type text into a terminal as a person does, so the student sees the command and its output there, then press Enter. One short command for each call, with no && or ; chains. Returns the end of the terminal's screen after wait_ms. Not for your own terminal.",
     "inputSchema": {"type": "object", "required": ["terminal", "text"], "properties": {
         "terminal": TERM, "text": {"type": "string", "description": "The command or the text"},
         "enter": {"type": "boolean", "description": "Press Enter after the text (default true)"},
         "wait_ms": {"type": "integer", "description": "How long to wait for the output before the screen is read (default 1500, at most 60000)"}}}},
    {"name": "press_key",
     "description": "Press keys in a terminal: enter tab esc space backspace up down left right home end pgup pgdn ctrl-a ... ctrl-z (ctrl-c stops a program). Returns the end of the screen.",
     "inputSchema": {"type": "object", "required": ["terminal", "keys"], "properties": {
         "terminal": TERM, "keys": {"type": "array", "items": {"type": "string"}}}}},
    {"name": "read_terminal",
     "description": "Read the text of a terminal: what the student sees, and the lines before it.",
     "inputSchema": {"type": "object", "required": ["terminal"], "properties": {
         "terminal": TERM, "lines": {"type": "integer", "description": "How many of the last lines (default 40, at most 500)"}}}},
]

def kwterm(*args, timeout=90):
    try:
        r = subprocess.run([KWTERM, *[str(a) for a in args]], capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL)
    except Exception as e:
        return str(e), True
    return (r.stdout if r.returncode == 0 else (r.stderr or r.stdout)).strip() or "(nothing)", r.returncode != 0

def call(name, a):
    if name == "list_terminals": return kwterm("list")
    if name == "open_terminal": return kwterm("open", *([a["name"]] if a.get("name") else []))
    if name == "type_in_terminal":
        opts = ([] if a.get("enter", True) else ["--no-enter"]) + (["--wait", int(a["wait_ms"])] if a.get("wait_ms") is not None else [])
        return kwterm("type", int(a["terminal"]), *opts, "--", str(a["text"]))
    if name == "press_key": return kwterm("key", int(a["terminal"]), *a["keys"])
    if name == "read_terminal": return kwterm("read", int(a["terminal"]), *([int(a["lines"])] if a.get("lines") else []))
    return "no tool " + name, True

def answer(m):
    method, p = m.get("method"), m.get("params") or {}
    if method == "initialize":
        return {"protocolVersion": p.get("protocolVersion") or "2024-11-05", "capabilities": {"tools": {}},
                "serverInfo": {"name": "terminals", "version": "1"},
                "instructions": "The student's visible terminals. To teach: open one terminal, say in one sentence what the next command does, type ONE short command there, read the output, say what it shows, and go on. No command chains, pipelines, heredocs or scripts in one line: the student must be able to read each command and type it again. Do not type into your own terminal."}
    if method == "ping": return {}
    if method == "tools/list": return {"tools": TOOLS}
    if method == "tools/call":
        try: text, bad = call(p.get("name"), p.get("arguments") or {})
        except Exception as e: text, bad = "bad arguments: " + str(e), True
        return {"content": [{"type": "text", "text": text}], "isError": bad}
    raise LookupError(method)

for line in sys.stdin:
    try: m = json.loads(line)
    except Exception: continue
    if not isinstance(m, dict) or "id" not in m: continue  # a notification
    try: out = {"jsonrpc": "2.0", "id": m["id"], "result": answer(m)}
    except LookupError as e: out = {"jsonrpc": "2.0", "id": m["id"], "error": {"code": -32601, "message": "no method " + str(e)}}
    sys.stdout.write(json.dumps(out) + "\n")
    sys.stdout.flush()
`;
