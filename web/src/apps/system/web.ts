// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// Web (webview.ts, components/Web.tsx): sites on the internet in a window of
// the page, opened or brought to the front; it works whatever the system's
// state. Pinned in the Dock by default (wm.ts pins). Its name and chrome icon
// are its window's (webview.ts WEB).
import { WEB, WEB_WIN, openWeb } from "../../webview.ts";
import type { PageApp } from "../types.ts";

export default {
	kind: "page",
	...WEB,
	desc: "A web browser in a window: sites that allow it open here, the others in a new tab",
	win: WEB_WIN,
	// A compass.
	icon: { svg: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5Z"/></g>' },
	colors: ["#06b6d4", "#164e63"],
	open: () => { openWeb(); },
} satisfies PageApp;
