// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The instructor's slides, for a deployment with a backoffice (KW_STUDENT;
// backoffice slides.go): the instructor broadcasts a Slidev deck, it comes on
// the control WebSocket (control.ts) and opens in the Web window (webview.ts,
// lab://slides; components/Slides.tsx frames it). Each change of the
// instructor's slide or click comes the same way, and the frame follows it:
// the student cannot move the deck.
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

/** The live broadcast, or the title of the last one that ended. */
export const slides$ = createStore<{ live: Slides | null; ended: string | null }>({ live: null, ended: null });

export function slidesArrived(s: Slides): void {
	const was = slides$.get().live;
	slides$.set({ live: { ...s, page: s.page || 1, clicks: s.clicks || 0 }, ended: null });
	// A new broadcast opens the window; a new slide only moves the frame.
	if (was?.id !== s.id) openWeb(web$.get().url === SLIDES_URL ? undefined : SLIDES_URL);
}

export function slidesEnded(id: string): void {
	const l = slides$.get().live;
	if (l?.id === id) slides$.set({ live: null, ended: l.deck });
}
