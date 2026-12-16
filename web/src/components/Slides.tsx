// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The instructor's slides in the Web window (slides.ts; Web.tsx shows them at
// lab://slides): the deck's build in a frame of this origin (the backoffice
// serves it to the group's students only, with the login cookie), moved with
// postMessage to the instructor's slide and click. The deck's part of the
// addon (slidev-addon/setup/root.ts) takes the message, says {ready} when it
// loads, and keeps the deck where the instructor is. From its {ready} until
// the view goes away, the backoffice counts the student as one who watches
// (slidesView). A frame that says {ready, polls: true} gets the polls of its
// deck ({polls}, with the student's state of each), and gives back the
// student's answer ({answer: {id, chosen}}) and the poll that shows
// ({pollSeen: id}), which this page sends as from lab://poll. Id: #web-slides.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { pollAnswer, polls$, pollSeen } from "../polls.ts";
import { slides$, slidesReady, slidesView } from "../slides.ts";

/** No top navigation; the deck's links open in new tabs. */
const SANDBOX = "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox";

export function SlidesView() {
	const { live, ended, polls: takes } = useSyncExternalStore(slides$.subscribe, slides$.get);
	const { list } = useSyncExternalStore(polls$.subscribe, polls$.get);
	const frame = useRef<HTMLIFrameElement>(null);
	const mine = takes && live ? list.filter((p) => p.deck === live.deck && p.key) : [];
	const pollsMsg = JSON.stringify(mine.map((p) => ({
		id: p.id, key: p.key, answers: p.answers.length, multiple: !!p.multiple, state: p.state, chosen: p.chosen,
		closed: p.closed, correct: p.correct ?? [], error: p.error,
	})));
	const lastPolls = useRef(pollsMsg);
	lastPolls.current = pollsMsg;
	const postPolls = () => frame.current?.contentWindow?.postMessage({ target: "linuxlab", polls: JSON.parse(lastPolls.current) }, location.origin);
	useEffect(() => { if (takes) postPolls(); }, [pollsMsg, takes, live?.id]);
	const post = () => {
		const w = frame.current?.contentWindow;
		if (w && live) w.postMessage({ target: "linuxlab", page: live.page, clicks: live.clicks }, location.origin);
	};
	useEffect(post, [live?.id, live?.page, live?.clicks]);
	const shown = useRef<string | null>(null);
	useEffect(() => {
		const on = (e: MessageEvent) => {
			const d = e.data;
			if (e.source !== frame.current?.contentWindow || e.origin !== location.origin || d?.target !== "linuxlab" || !live) return;
			const deckPoll = (id: unknown) => Number.isInteger(id) && polls$.get().list.find((p) => p.id === id && p.deck === live.deck);
			if (d.answer) {
				const p = deckPoll(d.answer.id);
				const chosen = Array.isArray(d.answer.chosen) ? d.answer.chosen.filter((n: unknown) => Number.isInteger(n)) as number[] : [];
				if (p && p.state === "open" && chosen.length && chosen.every((n) => n >= 0 && n < p.answers.length)) void pollAnswer(p.id, chosen);
				return;
			}
			if (d.pollSeen !== undefined) {
				if (deckPoll(d.pollSeen)) pollSeen(d.pollSeen);
				return;
			}
			if (!d.ready) return;
			slidesReady(live.id, d.polls === true);
			post();
			if (d.polls === true) postPolls(); // a frame that loads again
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
