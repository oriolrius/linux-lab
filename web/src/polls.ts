// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The instructor's polls, for a deployment with a backoffice (KW_STUDENT;
// backoffice polls.go): the instructor launches one from a slide, it comes on
// the control WebSocket (control.ts) and opens in the Web window (webview.ts,
// lab://poll; components/Poll.tsx is the view). The student sends one answer,
// which the backoffice counts without the student's name. The backoffice sends
// an open poll again on each connection until the student answers it. A poll of
// the deck whose slides show in the Web window is answered on the slide
// (components/Slides.tsx): the window stays on the slides.
import { createStore } from "./store.ts";
import { slidesTakePolls } from "./slides.ts";
import { openWeb, POLL_URL, SLIDES_URL, web$ } from "./webview.ts";

export interface PollAnswer { text: string; html?: string }
export interface Poll {
	id: number;
	question: string;
	answers: PollAnswer[];
	multiple?: boolean;
	correct?: number[];
	/** The deck that launched it, and the poll's key in the deck: its slide can take the answer. */
	deck?: string;
	key?: string;
}
export interface PollEntry extends Poll {
	/** open: waits for the student; sending; sent; missed: it closed before an answer. */
	state: "open" | "sending" | "sent" | "missed";
	/** The answers the student chose (kept in this page only). */
	chosen: number[];
	closed: boolean;
	error?: string;
}

/** The polls of this page load, the newest last. */
export const polls$ = createStore<{ list: PollEntry[] }>({ list: [] });
const open = (p: PollEntry) => p.state === "open" || p.state === "sending";

/** The poll to show: the newest that waits for an answer, else the newest. */
export function currentPoll(): PollEntry | undefined {
	const l = polls$.get().list;
	return l.findLast(open) ?? l[l.length - 1];
}
export const pollPending = (): boolean => polls$.get().list.some(open);

function change(id: number, to: Partial<PollEntry>): void {
	polls$.set((s) => ({ list: s.list.map((p) => (p.id === id ? { ...p, ...to } : p)) }));
}

const post = (id: number, what: string, body: unknown) => fetch(`${__KW_STUDENT__}polls/${id}/${what}`, {
	method: "POST", credentials: "same-origin", cache: "no-store",
	headers: { "content-type": "application/json" }, body: JSON.stringify(body),
	signal: AbortSignal.timeout(10_000),
});

export function pollArrived(p: Poll): void {
	if (polls$.get().list.some((x) => x.id === p.id)) return; // a new connection sends it again
	polls$.set((s) => ({ list: [...s.list, { ...p, state: "open" as const, chosen: [], closed: false }].slice(-20) }));
	const url = web$.get().url;
	openWeb(url === POLL_URL || (url === SLIDES_URL && slidesTakePolls(p.deck)) ? undefined : POLL_URL);
}

/** The poll shows: the backoffice counts this student as one who got it. */
export function pollSeen(id: number): void {
	const go = (tries: number) => {
		post(id, "seen", {}).then((r) => { if (r.status >= 500) throw new Error(); })
			.catch(() => { if (tries < 5) setTimeout(() => go(tries + 1), 1000 * 2 ** tries); });
	};
	go(0);
}

export function pollClosed(id: number, correct: number[]): void {
	const p = polls$.get().list.find((x) => x.id === id);
	if (p) change(id, { closed: true, correct, ...(p.state === "open" ? { state: "missed" as const } : {}) });
}

export async function pollAnswer(id: number, chosen: number[]): Promise<void> {
	change(id, { state: "sending", chosen, error: undefined });
	try {
		const r = await post(id, "answer", { answers: chosen });
		if (r.ok) return change(id, { state: "sent" });
		// Answered before (another window, or an answer whose reply was lost): that one counts, and this page does not know it.
		if (r.status === 409) return change(id, { state: "sent", chosen: [] });
		if (r.status === 410) return change(id, { state: "missed", closed: true });
		throw new Error(r.status === 404 ? "This poll is not for your group any more." : "The answer was not saved. Send it again.");
	} catch (e) {
		const why = e instanceof TypeError || (e as Error).name === "TimeoutError" ? "No connection. Send it again." : (e as Error).message;
		const closed = polls$.get().list.find((p) => p.id === id)?.closed;
		change(id, closed ? { state: "missed" } : { state: "open", error: why });
	}
}
