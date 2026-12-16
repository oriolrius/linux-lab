// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The instructor's slides, for a deployment with a backoffice (KW_STUDENT;
// backoffice slides.go): the instructor broadcasts a Slidev deck, it comes on
// the control WebSocket (control.ts) and opens in the Web window (webview.ts,
// lab://slides; components/Slides.tsx frames it). Each change of the
// instructor's slide or click comes the same way, and the frame follows it:
// the student cannot move the deck. The page tells the backoffice when the
// slides show and when they stop (slidesView), so the instructor sees who
// watches. A build of addon 0.3 or later says that it takes the answers of the
// deck's polls (polls), and then those polls are answered on their slide.
import { tab } from "./presence.ts";
import { createStore } from "./store.ts";
import { openWeb, SLIDES_URL, web$ } from "./webview.ts";

export interface Slides {
	id: string;
	/** The build's base path, on this page's origin. */
	url: string;
	deck: string;
	page: number;
	clicks: number;
}

/** The live broadcast, or the title of the last one that ended. polls: the frame of the live one takes the answers of its polls. */
export const slides$ = createStore<{ live: Slides | null; ended: string | null; polls?: boolean }>({ live: null, ended: null });

/** The slides that show take the answers of the polls of `deck`. */
export function slidesTakePolls(deck?: string): boolean {
	const s = slides$.get();
	return !!deck && !!s.polls && s.live?.deck === deck;
}

/** The frame of the live broadcast said that it takes the answers of its polls. */
export function slidesReady(id: string, polls: boolean): void {
	const s = slides$.get();
	if (s.live?.id === id && !!s.polls !== polls) slides$.set({ ...s, polls });
}

export function slidesArrived(s: Slides): void {
	const was = slides$.get().live;
	slides$.set({ live: { ...s, page: s.page || 1, clicks: s.clicks || 0 }, ended: null, polls: was?.id === s.id && slides$.get().polls });
	// A new broadcast opens the window; a new slide only moves the frame.
	if (was?.id !== s.id) openWeb(web$.get().url === SLIDES_URL ? undefined : SLIDES_URL);
}

export function slidesEnded(id: string): void {
	const l = slides$.get().live;
	if (l?.id === id) slides$.set({ live: null, ended: l.deck });
}

/** The slides show in this tab (on), or not any more: the backoffice's list of who watches. */
export function slidesView(id: string, on: boolean): void {
	void fetch(`${__KW_STUDENT__}slides/${id}/view`, {
		method: "POST", credentials: "same-origin", cache: "no-store", keepalive: !on,
		headers: { "content-type": "application/json" }, body: JSON.stringify({ tab, on }),
	}).catch(() => {});
}
