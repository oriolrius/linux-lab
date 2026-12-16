// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The Web window (components/Web.tsx is its body): a small web browser in a
// desktop window (wm.ts), a singleton like Docs, for sites on the internet,
// shown in an iframe in this page (not in the guest: a browser there is slow
// on the emulated CPU). Opened from its launcher app (apps/system/web.ts),
// pinned in the Dock by default (wm.ts pins).
//
// - Many sites refuse to be shown in another site's frame (X-Frame-Options,
//   CSP frame-ancestors: every search engine, GitHub, MDN, ...), and the
//   browser hides why a cross-origin frame stays empty. Where the deployment
//   has a backoffice (KW_STUDENT), the window asks it first (<KW_STUDENT>frame,
//   backoffice/frame.go) and shows such a site's reason with Open in a new
//   tab instead of an empty frame. Without it, or without an answer from it
//   (a site that the backoffice cannot call, as the deployment's own), the
//   frame loads and a line under it says what an empty page means.
// - The page is cross-origin isolated (COEP require-corp): a cross-origin
//   frame loads only credentialless (Chromium) or from a site that sends
//   CORP cross-origin. Elsewhere (Firefox, Safari) every address opens in a
//   new tab. Credentialless: the frame has no cookies of the browser's and
//   forgets its own, so a sign-in there does not last.
// - The frame is sandboxed without top navigation, so a site's frame-busting
//   script cannot take this page (and the running machine) away; its popups
//   open as new tabs.
// - The site is another origin: the window cannot read where its links go,
//   so the address is the one last opened, and Back returns to the ones
//   opened before (typed, or from Home's links).
// - The instructor's polls (polls.ts) show here at lab://poll, as this page's
//   own view (components/Poll.tsx) and not in a frame: a credentialless frame
//   has no login cookie. The instructor's slides (slides.ts) show at
//   lab://slides, in a frame of this origin (components/Slides.tsx).
import { createElement } from "react";
import type { AppMeta } from "./apps/types.ts";
import { WebIcon } from "./components/icons.tsx";
import { Web } from "./components/Web.tsx";
import { hideDisplay } from "./display.ts";
import { createStore } from "./store.ts";
import { wm, wm$ } from "./wm.ts";

/** The window's WM id (its body's root is #web). */
export const WEB_WIN = "web";
const WEB_DOCK = "dock-web";
/** The window's descriptor (wm.ts meta), and the Web page app's (apps/system/web.ts). */
export const WEB: AppMeta = { id: "web", title: "Web", glyph: WebIcon };

/**
 * Home's links: sites that let this page frame them (checked 2026-12-09),
 * then the brand pack's (its links.json, vite.config.ts KW_BRAND).
 */
export const WEB_LINKS: { title: string; url: string; desc: string }[] = [
	{ title: "Wikipedia", url: "https://en.wikipedia.org/", desc: "The free encyclopedia; the address bar searches it" },
	{ title: "unkernel docs", url: "https://docs.unkernel.dev/", desc: "The SDK, the guest, the page" },
	...__KW_BRAND__.links,
];

/** What the window shows: Home (url null) or a site, and the sites opened before it (Back). */
export interface WebState {
	url: string | null;
	back: (string | null)[];
	/** Bumped by Reload: the frame is made again. */
	nav: number;
}
export const web$ = createStore<WebState>({ url: null, back: [], nav: 0 });

/** The address of the instructor's polls: a view of this page, not a site. */
export const POLL_URL = "lab://poll";
/** The address of the instructor's slides. */
export const SLIDES_URL = "lab://slides";

/**
 * What the address field holds, as a URL: one with a scheme as it is, a host
 * name (a dot, no spaces) on https, anything else a Wikipedia search (no search
 * engine lets another site frame it).
 */
export function webAddress(text: string): string | null {
	const t = text.trim();
	if (!t) return null;
	if (t === POLL_URL || t === SLIDES_URL) return t;
	if (/^https?:\/\//i.test(t)) return t;
	if (/^[^\s/]+\.[^\s/]+(\/\S*)?$/.test(t)) return `https://${t}`;
	return `https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(t)}`;
}

/** Show a site (or Home, null), remembering the current one for Back. */
export function webGo(url: string | null): void {
	web$.set((s) => (s.url === url ? { ...s, nav: s.nav + 1 } : { url, back: [...s.back, s.url].slice(-50), nav: s.nav + 1 }));
}
export const webBack = (): void => web$.set((s) => (s.back.length ? { url: s.back[s.back.length - 1], back: s.back.slice(0, -1), nav: s.nav + 1 } : s));
export const webReload = (): void => web$.set((s) => ({ ...s, nav: s.nav + 1 }));

/** Why this browser cannot frame other sites here, or null. */
export function webBlocker(): string | null {
	if (!globalThis.crossOriginIsolated) return null;
	return "credentialless" in HTMLIFrameElement.prototype ? null : "This browser cannot show other sites inside this page (Chrome and Edge can).";
}

export interface FrameCheck {
	ok: boolean;
	url: string;
	reason?: string;
}
/** Ask the backoffice whether the site may be framed; null without a backoffice or an answer (then the frame just loads). */
export async function webCheck(url: string, signal: AbortSignal): Promise<FrameCheck | null> {
	if (!__KW_STUDENT__) return null;
	try {
		const r = await fetch(`${__KW_STUDENT__}frame?url=${encodeURIComponent(url)}`, { signal, credentials: "same-origin" });
		return r.ok ? ((await r.json()) as FrameCheck) : null;
	} catch {
		return null;
	}
}

function firstGeom(): { w: number; h: number; x?: number; y?: number } {
	const { area } = wm$.get();
	if (!area.w || !area.h) return { w: 1200, h: 800 };
	const w = Math.round(Math.min(1400, area.w - 32, Math.max(560, area.w * 0.78)));
	const h = Math.round(Math.min(area.h - 16, Math.max(400, area.h * 0.9)));
	return { w, h, x: Math.max(0, Math.round((area.w - w) / 2)), y: Math.max(0, Math.round((area.h - h) / 2)) };
}

/** Open the Web window, or show and focus it; with a URL, go there. */
export function openWeb(url?: string): void {
	hideDisplay();
	if (url !== undefined) webGo(url);
	if (wm.get(WEB_WIN)) { wm.focus(WEB_WIN); return; }
	wm.open({
		id: WEB_WIN, meta: WEB, dockId: WEB_DOCK, minW: 320, minH: 220, ...firstGeom(),
		content: createElement(Web, { id: WEB_WIN }),
	});
}
