// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The Web window's body (webview.ts opens the window and says what it can
// and cannot show, wm.ts draws its frame): a compact toolbar under the title
// bar (Back, Reload, Home, the address, open in a new tab) over Home (links
// to sites that allow framing), the instructor's poll (Poll.tsx), the instructor's
// slides (Slides.tsx) or a sandboxed
// credentialless iframe on the site, or, for a site that refuses frames, its reason and Open in a new
// tab. Ids: #web (the root), #web-back, #web-reload, #web-home, #web-address,
// #web-tab, #web-frame.
// - Pointer and keyboard as in Docs (Docs.tsx): a click in the site (another
//   origin: seen as the page's blur with the iframe focused) raises and
//   focuses the window; the WM's focus moves the DOM focus to the root, and
//   losing it gives it up, so keys reach no terminal under it.
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { pollPending, polls$ } from "../polls.ts";
import { slides$ } from "../slides.ts";
import { POLL_URL, SLIDES_URL, WEB_LINKS, web$, webAddress, webBack, webBlocker, webCheck, webGo, webReload, type FrameCheck } from "../webview.ts";
import { useWm, wm } from "../wm.ts";
import { ExternalIcon, RebootIcon, WebIcon } from "./icons.tsx";
import { PollView } from "./Poll.tsx";
import { SlidesView } from "./Slides.tsx";

/** A press in the site this recently (ms) gave the window the focus: the page keeps the DOM focus. */
const PRESS_MS = 1000;
const tool = "grid h-7 w-7 flex-none place-items-center rounded-md text-muted transition-colors hover:bg-ink/8 hover:text-fg disabled:pointer-events-none disabled:opacity-40 pointer-coarse:h-10 pointer-coarse:w-10";
const HOME_SVG = <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3.5 11 12 4l8.5 7M5.5 9.5V20h13V9.5" /></svg>;
const BACK_SVG = <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M19 12H5m6-6-6 6 6 6" /></svg>;
/**
 * React 19 knows credentialless as a boolean attribute: true sets it, "" leaves it out
 * (then Chrome blocks a site without CORP under the page's COEP). React sets it while the
 * new iframe is out of the document, so the first navigation is credentialless. The DOM
 * types lack it.
 */
const CREDENTIALLESS = { credentialless: true } as Record<string, boolean>;
/** No top navigation: a frame-busting script cannot take the page (and the machine) away. */
const SANDBOX = "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals";
const host = (u: string) => { try { return new URL(u).host; } catch { return u; } };
const openTab = (u: string) => { window.open(u, "_blank", "noopener,noreferrer"); };

export function Web({ id }: { id: string }) {
	const { url, back, nav } = useSyncExternalStore(web$.subscribe, web$.get);
	const focused = useWm((s) => s.focused === id);
	const [edit, setEdit] = useState<string | null>(null);
	/** The backoffice's answer for url: undefined while asking, null without one. */
	const [check, setCheck] = useState<FrameCheck | null | undefined>(undefined);
	const [loading, setLoading] = useState(false);
	const root = useRef<HTMLDivElement>(null);
	const frame = useRef<HTMLIFrameElement>(null);
	const pressed = useRef(0);
	const poll = url === POLL_URL;
	const slides = url === SLIDES_URL;
	const pending = useSyncExternalStore(polls$.subscribe, () => pollPending());
	const presenting = useSyncExternalStore(slides$.subscribe, () => !!slides$.get().live);
	const blocker = poll || slides ? null : webBlocker();

	useEffect(() => {
		const r = root.current, at = document.activeElement;
		if (!r) return;
		if (focused) {
			if (at && r.contains(at)) return;
			if (performance.now() - pressed.current < PRESS_MS) return;
			r.focus({ preventScroll: true });
		} else if (at && r.contains(at)) {
			r.focus({ preventScroll: true });
			r.blur();
		}
	}, [focused]);

	useEffect(() => {
		const onBlur = () => setTimeout(() => {
			if (frame.current && document.activeElement === frame.current) { pressed.current = performance.now(); wm.focus(id); }
		}, 0);
		addEventListener("blur", onBlur);
		return () => removeEventListener("blur", onBlur);
	}, [id]);

	// Each site opened (and each Reload): ask the backoffice, then load the frame.
	useEffect(() => {
		setEdit(null);
		if (!url || poll || slides || blocker) { setCheck(null); setLoading(false); return; }
		const ac = new AbortController();
		setCheck(undefined);
		setLoading(true);
		webCheck(url, ac.signal).then((c) => { if (!ac.signal.aborted) { setCheck(c); if (c && !c.ok) setLoading(false); } });
		return () => ac.abort();
	}, [url, nav]);

	const go = (e: FormEvent) => {
		e.preventDefault();
		const u = webAddress(edit ?? "");
		if (u) webGo(u);
		(document.activeElement as HTMLElement | null)?.blur();
		root.current?.focus({ preventScroll: true });
	};
	const refused = !!url && (!!blocker || (check != null && !check.ok));

	return (
		<div id={id} ref={root} tabIndex={-1} aria-label="Web" className="absolute inset-0 flex flex-col outline-none">
			<form onSubmit={go} className="relative flex flex-none items-center gap-1 border-b border-line bg-surface px-1.5 py-1 pointer-coarse:gap-1.5 pointer-coarse:py-1.5">
				<button id={`${id}-back`} type="button" className={tool} title="Back" aria-label="Back" disabled={!back.length} onClick={webBack}>{BACK_SVG}</button>
				<button id={`${id}-reload`} type="button" className={tool} title="Reload" aria-label="Reload" disabled={!url} onClick={webReload}><RebootIcon size={14} /></button>
				<button id={`${id}-home`} type="button" className={tool} title="Home" aria-label="Home" onClick={() => webGo(null)}>{HOME_SVG}</button>
				<label className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md border border-line bg-bg px-2 pointer-coarse:h-10">
					<WebIcon size={12} />
					<input id={`${id}-address`} type="text" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false}
						placeholder="Address, or words to search in Wikipedia" aria-label="Address"
						value={edit ?? url ?? ""} onChange={(e) => setEdit(e.target.value)} onFocus={(e) => e.target.select()}
						onKeyDown={(e) => { if (e.key === "Escape") { setEdit(null); root.current?.focus({ preventScroll: true }); } }}
						className="min-w-0 flex-1 bg-transparent font-mono text-[12.5px] text-fg outline-none placeholder:text-faint pointer-coarse:text-base" />
				</label>
				<button id={`${id}-tab`} type="button" className={tool} title="Open in a new tab" aria-label="Open in a new tab" disabled={!url || poll || slides} onClick={() => url && openTab(url)}><ExternalIcon /></button>
				{loading && <span aria-hidden="true" className="absolute inset-x-0 -bottom-px h-px animate-pulse bg-accent" />}
			</form>
			<div className="relative min-h-0 flex-1 bg-surface">
				{!url ? (
					<div className="absolute inset-0 overflow-auto p-6">
						<h2 className="mb-1 text-base font-semibold text-fg">Web</h2>
						<p className="mb-4 max-w-prose text-[13px] text-muted">
							Sites open in this window when they allow it. Many do not (search engines, GitHub, most sign-in pages):
							then the window says so and opens them in a new tab of your browser.
						</p>
						{presenting && (
							<button id={`${id}-slides`} type="button" onClick={() => webGo(SLIDES_URL)} className="mb-4 mr-2 rounded-md bg-accent px-3 py-1.5 text-[13px] font-medium text-bg hover:opacity-90">
								Follow your instructor's slides
							</button>
						)}
						{pending && (
							<button id={`${id}-poll`} type="button" onClick={() => webGo(POLL_URL)} className="mb-4 rounded-md bg-accent px-3 py-1.5 text-[13px] font-medium text-bg hover:opacity-90">
								Answer your instructor's poll
							</button>
						)}
						<ul className="grid max-w-3xl grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-2">
							{WEB_LINKS.map((l) => (
								<li key={l.url}>
									<button type="button" onClick={() => webGo(l.url)} className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-left transition-colors hover:bg-ink/5">
										<span className="block text-[13px] font-medium text-fg">{l.title}</span>
										<span className="block text-[12px] text-muted">{l.desc}</span>
									</button>
								</li>
							))}
						</ul>
					</div>
				) : poll ? <PollView /> : slides ? <SlidesView /> : refused ? (
					<div className="absolute inset-0 grid place-items-center p-6">
						<div className="max-w-md text-center">
							<p className="mb-1 text-[14px] font-medium text-fg">{host(check?.url ?? url)} cannot open in this window</p>
							<p className="mb-4 text-[13px] text-muted">{blocker ?? `${check?.reason ?? "The site refuses it"}.`}</p>
							<button type="button" onClick={() => openTab(check?.url ?? url)} className="inline-flex items-center gap-2 rounded-md bg-accent px-3 py-1.5 text-[13px] font-medium text-bg hover:opacity-90">
								<ExternalIcon /> Open in a new tab
							</button>
						</div>
					</div>
				) : check === undefined ? null : (
					<>
						<iframe key={nav} ref={frame} id={`${id}-frame`} src={url} title={host(url)} sandbox={SANDBOX} {...CREDENTIALLESS}
							referrerPolicy="no-referrer" className="absolute inset-0 h-full w-full border-0 bg-white" onLoad={() => setLoading(false)} />
						{check === null && (
							<p className="pointer-events-none absolute inset-x-0 bottom-0 bg-surface/90 px-3 py-1 text-[12px] text-muted">
								An empty page: the site may refuse frames. Open it in a new tab (↗).
							</p>
						)}
					</>
				)}
			</div>
		</div>
	);
}
