// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The instructor's slides in the Web window (slides.ts; Web.tsx shows them at
// lab://slides): the deck's build in a frame of this origin (the backoffice
// serves it to the group's students only, with the login cookie), moved with
// postMessage to the instructor's slide and click. The deck's part of the
// addon (slidev-addon/setup/root.ts) takes the message, says {ready} when it
// loads, and keeps the deck where the instructor is. From its {ready} until
// the view goes away, the backoffice counts the student as one who watches
// (slidesView). Id: #web-slides.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { slides$, slidesView } from "../slides.ts";

/** No top navigation; the deck's links open in new tabs. */
const SANDBOX = "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox";

export function SlidesView() {
	const { live, ended } = useSyncExternalStore(slides$.subscribe, slides$.get);
	const frame = useRef<HTMLIFrameElement>(null);
	const post = () => {
		const w = frame.current?.contentWindow;
		if (w && live) w.postMessage({ target: "linuxlab", page: live.page, clicks: live.clicks }, location.origin);
	};
	useEffect(post, [live?.id, live?.page, live?.clicks]);
	const shown = useRef<string | null>(null);
	useEffect(() => {
		const on = (e: MessageEvent) => {
			if (e.source !== frame.current?.contentWindow || e.origin !== location.origin || e.data?.target !== "linuxlab" || !e.data.ready || !live) return;
			post();
			if (shown.current !== live.id) { shown.current = live.id; slidesView(live.id, true); }
		};
		addEventListener("message", on);
		return () => removeEventListener("message", on);
	}, [live]);
	// Another broadcast, the end, or the view gone: the slides do not show any more.
	useEffect(() => () => {
		if (shown.current) slidesView(shown.current, false);
		shown.current = null;
	}, [live?.id]);

	if (!live) {
		return (
			<div className="absolute inset-0 grid place-items-center p-6 text-center">
				<p className="text-[14px] text-muted">{ended ? `The presentation “${ended}” ended.` : "Your instructor is not presenting now."}</p>
			</div>
		);
	}
	return (
		<iframe key={live.id} ref={frame} id="web-slides" src={`${live.url}?linuxlab=follow`} title={live.deck} sandbox={SANDBOX}
			className="absolute inset-0 h-full w-full border-0 bg-black" onLoad={post} />
	);
}
