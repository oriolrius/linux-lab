// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// Terminal streams, for a deployment with a backoffice: with KW_STUDENT set
// at build time (vite.config.ts), every terminal (the console, boot.ts, and
// each session, wterms.ts) streams what it shows to the backoffice, which
// passes it on, live, to the student's asciinema account. The backoffice
// opens the stream (<KW_STUDENT>streams) and holds its tokens; the page sends
// asciicast v3 over <KW_STUDENT>streams/<id>/ws: a header with the size,
// then output ("o") and resize ("r") events, batched every BATCH_MS. Only
// output: keys typed are not sent (a password typed at a prompt is not
// echoed, so it is not in the stream either). Output before the WebSocket is
// open waits in a bounded buffer; a lost connection is opened again.
import { tab } from "./presence.ts";
import { report } from "./services.ts";

const BATCH_MS = 40;
const BUFFER_MAX = 4 << 20; // characters waiting while the connection is down
const RETRIES = 8;

export interface Recorder {
	output(data: string | Uint8Array): void;
	resize(cols: number, rows: number): void;
	/** The terminal is gone: the stream ends. */
	end(): void;
}

type Event = [number, "o" | "r", string];

class Stream implements Recorder {
	private id = 0;
	private ws: WebSocket | null = null;
	private dec = new TextDecoder();
	private queue: Event[] = []; // waiting to be sent
	private queued = 0;
	private text = ""; // output batched since `pendingAt`
	private pendingAt = 0;
	private timer = 0;
	private last = 0; // time of the last event sent (ms, performance.now())
	private tries = 0;
	private ended = false;
	private dropped = false;

	private base: string;
	private term: number;
	private name: string;
	private cols: number;
	private rows: number;

	constructor(base: string, term: number, name: string, cols: number, rows: number) {
		this.base = base;
		this.term = term;
		this.name = name;
		this.cols = cols;
		this.rows = rows;
		void this.open();
	}

	private async open(): Promise<void> {
		try {
			if (!this.id) {
				const r = await fetch(`${this.base}streams`, {
					method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ tab, term: this.term, name: this.name, cols: this.cols, rows: this.rows }),
				});
				if (!r.ok) throw new Error(`HTTP ${r.status}`);
				this.id = (await r.json()).id;
			}
			if (this.ended && !this.queued && !this.text) return;
			const url = new URL(`${this.base}streams/${this.id}/ws`, location.href);
			url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
			const ws = new WebSocket(url, "v3.asciicast");
			this.ws = ws;
			ws.onopen = () => {
				this.tries = 0;
				if (this.term === 0) report({ id: "asciinema", state: "ok", msg: "Started the terminal recording (asciinema, live to the instructor)", short: "asciinema · live" });
				ws.send(JSON.stringify({ version: 3, term: { cols: this.cols, rows: this.rows, type: "xterm-256color" },
					timestamp: Math.floor(Date.now() / 1000), title: this.name }));
				this.last = performance.now();
				if (this.dropped) {
					this.queue.unshift([0, "o", "\r\n\x1b[33m[stream] some output was lost while the connection was down\x1b[0m\r\n"]);
					this.dropped = false;
				}
				this.flush();
				if (this.ended) this.close();
			};
			ws.onclose = () => {
				if (this.ws !== ws) return;
				this.ws = null;
				if (!this.ended) this.retry();
			};
			ws.onerror = () => {};
		} catch {
			this.retry();
		}
	}

	private retry(): void {
		if (this.ended) return;
		if (++this.tries > RETRIES) {
			if (this.term === 0) report({ id: "asciinema", state: "warn", msg: "The terminal recording (asciinema) is not connected", short: "asciinema · not connected" });
			return;
		}
		setTimeout(() => void this.open(), Math.min(30_000, 1000 * 2 ** this.tries));
	}

	private push(e: Event): void {
		this.queue.push(e);
		this.queued += e[2].length;
		while (this.queued > BUFFER_MAX && this.queue.length > 1) {
			this.queued -= this.queue.shift()![2].length;
			this.dropped = true;
		}
	}

	private take(): void {
		clearTimeout(this.timer);
		this.timer = 0;
		if (this.text) {
			this.push([this.pendingAt, "o", this.text]);
			this.text = "";
		}
	}

	/** Send what waits: times as deltas between events, in seconds. */
	private flush(): void {
		this.take();
		const ws = this.ws;
		if (!ws || ws.readyState !== WebSocket.OPEN) return;
		for (const [at, type, data] of this.queue) {
			const t = Math.max(at, this.last);
			ws.send(JSON.stringify([+((t - this.last) / 1000).toFixed(3), type, data]));
			this.last = t;
		}
		this.queue = [];
		this.queued = 0;
	}

	output(data: string | Uint8Array): void {
		if (this.ended) return;
		const s = typeof data === "string" ? data : this.dec.decode(data, { stream: true });
		if (!s) return;
		if (!this.text) this.pendingAt = performance.now();
		this.text += s;
		if (!this.timer) this.timer = window.setTimeout(() => this.flush(), BATCH_MS);
	}

	resize(cols: number, rows: number): void {
		if (this.ended || !cols || !rows || (cols === this.cols && rows === this.rows)) return;
		this.cols = cols;
		this.rows = rows;
		this.take();
		this.push([performance.now(), "r", `${cols}x${rows}`]);
		this.flush();
	}

	private close(): void {
		const ws = this.ws;
		this.ws = null;
		if (ws && ws.readyState === WebSocket.OPEN) {
			ws.send(JSON.stringify([+((performance.now() - this.last) / 1000).toFixed(3), "x", "0"]));
			ws.close(1000, "terminal closed");
		}
	}

	end(): void {
		if (this.ended) return;
		this.ended = true;
		this.flush();
		this.close();
	}
}

/** A recorder for terminal `term`, or null when the build has no backoffice. */
export function recordTerminal(term: number, name: string, cols: number, rows: number): Recorder | null {
	const base = __KW_STUDENT__;
	if (!base || window.top !== window) return null;
	return new Stream(base, term, name, cols || 80, rows || 24);
}
