// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The page's heartbeat, for a deployment's backoffice: with KW_PRESENCE set
// at build time (vite.config.ts), the top-level page posts {tab, visible} to
// <KW_PRESENCE>beat every 30 s and when its visibility changes, and a beacon
// to <KW_PRESENCE>bye when it goes away. The server knows the user from its
// own login (the proxy's headers); errors are ignored. A 409 answer says that
// another window took the student's session (seat.ts): this one stops.
const PERIOD = 30_000;

/** This page load's id, shared with the welcome form (welcome.ts). */
export const tab = crypto.randomUUID();

export function startPresence(): void {
	const base = __KW_PRESENCE__;
	if (!base || window.top !== window) return;
	const body = () => JSON.stringify({ tab, visible: document.visibilityState === "visible" });
	const beat = () => {
		fetch(`${base}beat`, { method: "POST", body: body(), headers: { "Content-Type": "application/json" },
			credentials: "same-origin", keepalive: true })
			.then((r) => { if (r.status === 409) void import("./seat.ts").then((m) => m.sessionTaken()); }) // another window took the session
			.catch(() => {});
	};
	beat();
	setInterval(beat, PERIOD);
	document.addEventListener("visibilitychange", beat);
	addEventListener("pagehide", () => {
		navigator.sendBeacon(`${base}bye`, new Blob([body()], { type: "application/json" }));
	});
}
