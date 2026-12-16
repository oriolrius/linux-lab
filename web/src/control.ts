// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// Instructor control of the terminals, for a deployment with a backoffice
// (KW_STUDENT): the top-level page keeps one WebSocket to the backoffice
// (<KW_STUDENT>control/ws?tab=<tab>). The instructor watches a terminal's live
// stream (recorder.ts) and types into it from the backoffice; the backoffice
// passes the keys here as {type: "input", term, data}, and they go to the
// terminal's own input, as the student's keys do: one pty, two keyboards.
// {type: "control", term, on, by} says that the instructor took or let go of
// terminal `term`; the student sees a toast, with no question asked. The
// instructor's polls come on it too ({type: "poll"}, {type: "pollClosed"}; polls.ts), the
// instructor's slides ({type: "slides"}, {type: "slidesEnd"}; slides.ts), and the
// start of an attendance session ({type: "attendance"}; welcome.ts). A lost connection is
// opened again.
import { KW } from "./kw.ts";
import { type Poll, pollArrived, pollClosed } from "./polls.ts";
import { tab } from "./presence.ts";
import { type Slides, slidesArrived, slidesEnded } from "./slides.ts";
import { sessionTaken } from "./seat.ts";
import { attendanceArrived } from "./welcome.ts";

const RETRY_MAX_MS = 30_000;

type Input = (data: string) => void;

const terminals = new Map<number, { name: string; input: Input }>();
let started = false;

interface Msg {
	type?: string;
	term?: number;
	data?: string;
	on?: boolean;
	by?: string;
	poll?: Poll;
	slides?: Slides;
}

function label(term: number): string {
	const name = terminals.get(term)?.name;
	return term === 0 ? "the console" : `terminal ${term}${name ? ` (${name})` : ""}`;
}

function handle(m: Msg): void {
	if (m.type === "ended") return void sessionTaken(); // another window took the student's session (seat.ts)
	if (m.type === "poll" && m.poll) return pollArrived(m.poll);
	if (m.type === "pollClosed" && m.poll) return pollClosed(m.poll.id, m.poll.correct ?? []);
	if (m.type === "slides" && m.slides) return slidesArrived(m.slides);
	if (m.type === "slidesEnd" && m.slides) return slidesEnded(m.slides.id);
	if (m.type === "attendance") return void attendanceArrived();
	if (typeof m.term !== "number") return;
	if (m.type === "input" && typeof m.data === "string") {
		terminals.get(m.term)?.input(m.data);
	} else if (m.type === "control") {
		const who = m.by ? `The instructor (${m.by})` : "The instructor";
		KW.ui?.toast(m.on ? `${who} took control of ${label(m.term)}` : `${who} let go of ${label(m.term)}`,
			{ ms: m.on ? 10_000 : 5000 });
	}
}

function connect(base: string, tries: number): void {
	const url = new URL(`${base}control/ws`, location.href);
	url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
	url.searchParams.set("tab", tab);
	let ws: WebSocket;
	try {
		ws = new WebSocket(url);
	} catch {
		setTimeout(() => connect(base, tries + 1), Math.min(RETRY_MAX_MS, 1000 * 2 ** tries));
		return;
	}
	let opened = false;
	ws.onopen = () => { opened = true; };
	ws.onmessage = (e) => {
		if (typeof e.data !== "string") return;
		try { handle(JSON.parse(e.data) as Msg); } catch { /* not ours */ }
	};
	ws.onclose = () => {
		const n = opened ? 0 : tries + 1;
		setTimeout(() => connect(base, n), Math.min(RETRY_MAX_MS, 1000 * 2 ** n));
	};
	ws.onerror = () => {};
}

/**
 * Let the instructor type into terminal `term` (0: the console) through
 * `input`; returns the function that ends it (the terminal is gone).
 */
export function controlTerminal(term: number, name: string, input: Input): () => void {
	const base = __KW_STUDENT__;
	if (!base || window.top !== window) return () => {};
	const entry = { name, input };
	terminals.set(term, entry);
	if (!started) {
		started = true;
		connect(base, 0);
	}
	return () => { if (terminals.get(term) === entry) terminals.delete(term); };
}
