// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// One console session per student, for a deployment with a backoffice
// (__KW_STUDENT__; backoffice session.go): before the machine boots, the page
// claims the student's session for this tab (POST <KW_STUDENT>session). When
// another window holds it, the student chooses here, in the welcome form's
// style: "Use this window" takes the session (the other window saves its
// files and stops), "Cancel" leaves this one. A tab that lost its session
// (the backoffice's {type: "ended"} on the control WebSocket, control.ts, or
// a heartbeat answered 409, presence.ts) saves its files and goes to
// /ended.html. So a student's machine, tailnet node and keys are in one place
// at a time. A backoffice that does not answer lets the boot go on.
import { KW } from "./kw.ts";
import { allowLeave } from "./autosuspend.ts";
import { tab } from "./presence.ts";
import { CSS, el } from "./welcome.ts";

interface Other { since?: string; userAgent?: string; ip?: string }

async function claim(takeover: boolean): Promise<{ ok: true } | { ok: false; other: Other } | null> {
	try {
		const r = await fetch(`${__KW_STUDENT__}session`, {
			method: "POST", credentials: "same-origin", cache: "no-store",
			headers: { "content-type": "application/json" }, body: JSON.stringify({ tab, takeover }),
			signal: AbortSignal.timeout(10000),
		});
		if (r.status === 409) return { ok: false, other: ((await r.json()) as { other?: Other }).other ?? {} };
		return r.ok ? { ok: true } : null;
	} catch {
		return null;
	}
}

/** "Edge on Windows" from a User-Agent, or "". */
function browser(ua = ""): string {
	const name = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome or Brave" : /Safari\//.test(ua) ? "Safari" : "";
	const os = /iPad|iPhone/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
	return [name, os].filter(Boolean).join(" on ");
}

/** Asks which window keeps the session: true for this one. */
function ask(other: Other): Promise<boolean> {
	document.head.append(el("style", { textContent: CSS }));
	const since = other.since ? new Date(other.since) : null;
	const where = [browser(other.userAgent), other.ip ? `address ${other.ip}` : "", since && !isNaN(+since) ? `since ${since.toLocaleTimeString()}` : ""].filter(Boolean).join(", ");
	const use = el("button", { type: "submit", textContent: "Use this window" });
	const cancel = el("button", { type: "button", className: "plain", textContent: "Cancel" });
	const form = el("form", {},
		el("div", { className: "body" },
			el("h2", { id: "kw-seat-title", textContent: "You are already using the console" }),
			el("p", { textContent: "Your console is open in another window" + (where ? ` (${where})` : "") + ". You can use it in one window at a time." }),
			el("p", { className: "note", textContent: "Use this window: the other window saves your files and stops, and your machine starts here. Cancel: this window closes the console, and the other one goes on." })),
		el("div", { className: "foot" }, cancel, use));
	const dlg = el("dialog", { className: "kw-welcome" }, form);
	dlg.setAttribute("aria-labelledby", "kw-seat-title");
	document.body.append(dlg);
	return new Promise((resolve) => {
		const done = (v: boolean) => { dlg.close(); dlg.remove(); resolve(v); };
		form.addEventListener("submit", (e) => { e.preventDefault(); done(true); });
		cancel.addEventListener("click", () => done(false));
		dlg.addEventListener("cancel", (e) => e.preventDefault()); // Esc: no choice
		dlg.showModal();
		use.focus();
	});
}

/** Claims the student's session for this tab before the boot; false when the student kept the other window (this page left). */
export async function claimSeat(): Promise<boolean> {
	if (!__KW_STUDENT__ || window.top !== window) return true;
	const r = await claim(false);
	if (!r || r.ok) return true;
	if (await ask(r.other)) {
		await claim(true);
		// The other window in this browser holds the data disk until it has saved and left (data.ts): wait for it, at most 15 s.
		const { diskLockFreed } = await import("./data.ts");
		const ac = new AbortController();
		await Promise.race([diskLockFreed(ac.signal), new Promise((r) => setTimeout(r, 15000))]);
		ac.abort();
		return true;
	}
	leave("cancelled");
	return false;
}

let ending = false;
/** Another window took the session: save the guest's files (at most 5 s), then leave; the machine stops with the page. */
export async function sessionTaken(): Promise<void> {
	if (ending) return;
	ending = true;
	KW.ui?.toast("Your console moved to another window: saving your files…");
	try { await KW.sync?.({ timeout: 5000 }); } catch { /* leave anyway */ }
	leave("taken");
}

function leave(why: "taken" | "cancelled"): void {
	allowLeave();
	location.replace(`/ended.html?why=${why}`);
}
