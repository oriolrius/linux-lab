// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The campus desktop theme (themes/types.ts), for the workshop console of
// an organisation: the page's own layout (top bar, Dock, launcher, title
// bars) in the visual identity of the build's brand pack (KW_BRAND in
// vite.config.ts, imported as kw-brand: its page.css declares the colours,
// the fonts and the wallpaper that theme.css reads, its logo.svg is the
// logo, and its names are __KW_BRAND__), light only (scheme "light"). The
// theme's own pack (brand/) is the default: the neutral Linux Lab. Its own
// parts:
// - the brand at the top bar's left (Brand): the pack's logo, the lab's
//   short name and the deployment's version (services.ts labVersion)
//   and, in a deployment with a backoffice (__KW_STUDENT__), the student's
//   name, the workshop and that the session is recorded; the name opens the
//   account menu (Account: who is signed in, and Log out, which stops the
//   machine and signs out of the login proxy and Keycloak); the page's top
//   bar (its app menu, applets and Control Center) follows it;
// - the wallpaper's mark (Mark): the white logo, the lab's short name and a
//   rule in the accent colour in the bottom right corner, under every window;
// - the AWS sandbox widget (AwsWidget.tsx), with a backoffice: the student's
//   Innovation Sandbox lease, its spend and resources, top left, under every
//   window;
// - the light colour scheme held while the theme is shown (useLightScheme).
// Compact mode (phones, narrow viewports) has the page's own parts and no
// brand, mark or AWS widget, in the same colours.
import "kw-brand/page.css";
import "./theme.css";
import { useEffect, useRef, useState } from "react";
import { allowLeave } from "../../autosuspend.ts";
import { BarPopover, Sep } from "../../components/ControlCenter.tsx";
import { TopBar } from "../../components/TopBar.tsx";
import { KW } from "../../kw.ts";
import { store } from "../../prefs.ts";
import { labName, labVersion } from "../../services.ts";
import { useWm } from "../../wm.ts";
import type { ThemeModule } from "../types.ts";
import { AwsWidget } from "./AwsWidget.tsx";

/** The pack's names: the lab's short one, and the organisation that runs the lab (empty: the pack names none). */
const { shortName, organization } = __KW_BRAND__;

const useCompact = () => useWm((s) => s.compact);

/** The signed-in student, from the backoffice (welcome.ts asks the same URL). */
interface Student { name: string; firstName: string; email?: string; last?: string }

/**
 * The student and the workshop chosen, when the page has a backoffice
 * (__KW_STUDENT__): asked at once, then every 30 s until a workshop is
 * known (the welcome form sets it after the boot starts), then every 5 min.
 */
function useStudent(): Student | null {
	const [me, setMe] = useState<Student | null>(null);
	useEffect(() => {
		const base = __KW_STUDENT__;
		if (!base) return;
		let stop = false, timer: ReturnType<typeof setTimeout> | undefined;
		const ask = async () => {
			let next = 30_000;
			try {
				const r = await fetch(`${base}me`, { credentials: "same-origin", cache: "no-store" });
				if (r.ok) {
					const s = (await r.json()) as Partial<Student>;
					if (!stop && typeof s.name === "string") {
						setMe({ name: s.name, firstName: s.firstName ?? s.name, email: s.email || undefined, last: s.last || undefined });
						if (s.last) next = 300_000;
					}
				}
			} catch { /* offline: ask again later */ }
			if (!stop) timer = setTimeout(ask, next);
		};
		void ask();
		return () => { stop = true; clearTimeout(timer); };
	}, []);
	return me;
}

/** The two letters of the avatar. */
const initials = (name: string): string =>
	name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

/**
 * The login proxy's sign-out (oauth2-proxy in front of the page and the
 * backoffice): it clears its cookie and, through its backend logout URL,
 * ends the Keycloak session; then "/" asks for a new sign-in.
 */
const SIGN_OUT = "/oauth2/sign_out?rd=%2F";

/**
 * Log out: ask, save the guest's file systems to the data disk (at most
 * 5 s), then leave for the sign-out without the browser's question on
 * leaving (allowLeave). Leaving the page stops the machine (pagehide also
 * syncs, and presence says goodbye).
 */
async function logOut() {
	const ui = KW.ui;
	if (ui && !await ui.ask({
		title: "Log out?",
		msg: "Your Linux machine stops. The files on its data disk stay in this browser for your next visit.",
		ok: "Log out", danger: true,
	})) return;
	const id = ui?.toast("Saving your files…");
	try { await KW.sync?.({ timeout: 5000 }); } catch { /* sign out anyway */ }
	if (id != null) ui?.toastHide(id);
	allowLeave();
	location.assign(SIGN_OUT);
}

/** The account menu under the student's name: who is signed in, the workshop, the recording, Log out. */
function Account({ me }: { me: Student }) {
	const [open, setOpen] = useState<{ kb: boolean } | null>(null);
	const btn = useRef<HTMLButtonElement>(null);
	return (
		<>
			<button ref={btn} id="campus-who" type="button" className="campus-who" aria-haspopup="dialog" aria-expanded={!!open}
				title="Your account" onClick={(e) => setOpen(open ? null : { kb: e.detail === 0 })}>
				<span className="campus-avatar" aria-hidden="true">{initials(me.name)}</span>
				<span className="campus-name">{me.name}</span>
				<svg className="campus-caret" viewBox="0 0 10 6" width="10" height="6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
			</button>
			{me.last && <span className="campus-workshop" title="Workshop">{me.last}</span>}
			<span className="campus-rec" title="Your terminals and desktop are recorded for your instructor"><i aria-hidden="true" />Recorded</span>
			{open && (
				<BarPopover id="campus-account" label="Your account" width={300} anchorId="campus-who" kb={open.kb}
					inside={(t) => !!btn.current?.contains(t as Node)}
					onClose={(how) => { setOpen(null); if (how === "key") btn.current?.focus({ preventScroll: true }); }}>
					{(pick) => (
						<>
							<div className="campus-acct">
								<span className="campus-acct-avatar" aria-hidden="true">{initials(me.name)}</span>
								<div className="campus-acct-id">
									<strong>{me.name}</strong>
									{me.email && <span title={me.email}>{me.email}</span>}
								</div>
							</div>
							<dl className="campus-acct-facts">
								<div><dt>Workshop</dt><dd>{me.last ?? "Not chosen yet"}</dd></div>
								<div><dt>Recording</dt><dd><i aria-hidden="true" />Terminals and desktop, for your instructor</dd></div>
								<div><dt>Signed in with</dt><dd>{organization ? `${organization} email code` : "Email code"}</dd></div>
							</dl>
							<Sep />
							<button id="campus-logout" type="button" className="campus-acct-logout" data-autofocus
								onClick={() => pick({ label: "Log out", run: () => void logOut() })}>
								<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M6 2.5H3.5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1H6M10.5 11l3-3-3-3M13.5 8H6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
								<span>Log out</span>
								<span className="campus-acct-hint">stops the machine</span>
							</button>
						</>
					)}
				</BarPopover>
			)}
		</>
	);
}

/** The pack's logo (theme.css: .campus-logo), named after the organisation where the pack names one. */
function Logo() {
	return organization ? <span className="campus-logo" role="img" aria-label={organization} /> : <span className="campus-logo" aria-hidden="true" />;
}

function Brand() {
	const me = useStudent();
	return (
		<div id="campus-brand" aria-label={labName}>
			<Logo />
			<span className="campus-product">{shortName}{labVersion && <span className="campus-version" title={`${labName} ${labVersion}`}>{labVersion}</span>}</span>
			{me && <span className="campus-who-row"><Account me={me} /></span>}
		</div>
	);
}

function Top() {
	if (useCompact()) return <TopBar />;
	return (
		<>
			<Brand />
			<TopBar />
		</>
	);
}

/** The wallpaper's mark, under every window (theme.css: #campus-mark). */
function Mark() {
	return (
		<div id="campus-mark" aria-hidden="true">
			<span className="campus-logo" />
			<strong>{shortName}</strong>
			<span>A full Linux computer in your browser</span>
			<i />
		</div>
	);
}

const meta = (name: string) => document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);

/**
 * The light scheme while the theme is shown, whatever the page's Theme
 * setting (Settings says so: scheme below): data-theme is set back to light
 * each time ui.ts showTheme() sets it, and the value it wanted is put back
 * when the theme goes. The browser's colours (meta) follow the white top bar.
 */
function useLightScheme() {
	useEffect(() => {
		const root = document.documentElement;
		// The page's Theme setting (as ui.ts showTheme(); index.html may have painted light already).
		const pref = store("theme");
		let wanted = pref === "light" || pref === "dark" ? pref : matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
		const hold = () => {
			if (root.dataset.theme !== "light") { wanted = root.dataset.theme ?? wanted; root.dataset.theme = "light"; }
			meta("theme-color")?.setAttribute("content", "#ffffff");
			meta("color-scheme")?.setAttribute("content", "light");
			meta("apple-mobile-web-app-status-bar-style")?.setAttribute("content", "default");
		};
		hold();
		const mo = new MutationObserver(hold);
		mo.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
		return () => {
			mo.disconnect();
			root.dataset.theme = wanted;
			const light = wanted === "light";
			meta("theme-color")?.setAttribute("content", light ? "#ffffff" : "#000000");
			meta("color-scheme")?.setAttribute("content", wanted);
			meta("apple-mobile-web-app-status-bar-style")?.setAttribute("content", light ? "default" : "black");
		};
	}, []);
}

function Extras() {
	useLightScheme();
	return useCompact() ? null : <><Mark /><AwsWidget /></>;
}

export const theme: ThemeModule = {
	parts: { TopBar: Top, Extras },
	scheme: "light",
};
