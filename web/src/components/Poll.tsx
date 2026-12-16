// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The instructor's poll in the Web window (polls.ts; Web.tsx shows it at
// lab://poll): the question, its answers (radios, or checkboxes when several
// may be chosen) and Send. After it: a thank you, and the correct answers once
// the instructor closes a poll that has them. Ids: #poll, #poll-send.
//
// When the instructor closes the poll, the window closes itself after
// CLOSE_AFTER seconds, so the student goes back to the work: Close now does it
// at once, Keep open stops the count. A new poll, or another page in the
// window, stops it too.
//
// An answer may come as HTML (the slide's markdown). It is read into a
// document that runs nothing, and only the elements of TAGS are made again
// here, with no attributes; the others leave their text, or nothing (DROP).
import { createElement, Fragment, useEffect, useMemo, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { currentPoll, pollAnswer, polls$, pollSeen, type PollAnswer } from "../polls.ts";
import { slides$ } from "../slides.ts";
import { SLIDES_URL, WEB_WIN, web$, webGo } from "../webview.ts";
import { wm } from "../wm.ts";

const CLOSE_AFTER = 30;

/** Close the Web window (it opens on Home the next time), or go back to the instructor's slides. */
function closeWeb(): void {
	if (slides$.get().live) return webGo(SLIDES_URL);
	web$.set((s) => ({ ...s, url: null }));
	wm.close(WEB_WIN);
}

/** The count before the window closes, with its two buttons. */
function Countdown({ poll }: { poll: number }) {
	const [left, setLeft] = useState(CLOSE_AFTER);
	const [stopped, setStopped] = useState(false);
	useEffect(() => { setLeft(CLOSE_AFTER); setStopped(false); }, [poll]);
	useEffect(() => {
		if (stopped) return;
		if (left <= 0) { closeWeb(); return; }
		const t = setTimeout(() => setLeft((n) => n - 1), 1000);
		return () => clearTimeout(t);
	}, [left, stopped]);
	const button = "rounded-md px-4 py-2 text-[14px] font-medium";
	return (
		<div id="poll-close" className="mt-6 flex flex-wrap items-center gap-3 border-t border-line pt-4">
			<p className="mr-auto text-[14px] text-muted">
				{stopped ? "The poll is closed. You can close this window." : <>The poll is closed. This window closes in <b className="tabular-nums text-fg">{left}</b> s.</>}
			</p>
			<button id="poll-close-now" type="button" onClick={closeWeb} className={`${button} bg-accent text-bg hover:opacity-90`}>Close now</button>
			{!stopped && <button id="poll-keep" type="button" onClick={() => setStopped(true)} className={`${button} border border-line text-fg hover:bg-ink/5`}>Keep open</button>}
		</div>
	);
}

const TAGS = new Set(("p b strong i em u s del code pre kbd mark sub sup br ul ol li span " +
	"math semantics mrow mi mo mn mtext mspace msup msub msubsup mfrac msqrt mroot mover munder munderover mstyle mtable mtr mtd").split(" "));
const DROP = new Set(["script", "style", "template", "iframe", "object", "svg", "annotation", "noscript", "textarea", "title"]);

function nodes(from: Node): ReactNode[] {
	return [...from.childNodes].map((n, key): ReactNode => {
		if (n.nodeType === Node.TEXT_NODE) return n.textContent;
		if (!(n instanceof Element)) return null;
		const tag = n.localName;
		if (DROP.has(tag) || n.getAttribute("aria-hidden") === "true") return null; // KaTeX's visual copy of its MathML needs its CSS
		if (tag === "br") return <br key={key} />;
		const kids = nodes(n);
		return TAGS.has(tag) ? createElement(tag, { key }, ...kids) : <Fragment key={key}>{kids}</Fragment>;
	});
}

function Answer({ a }: { a: PollAnswer }) {
	const rich = useMemo(() => (a.html ? nodes(new DOMParser().parseFromString(a.html, "text/html").body) : null), [a.html]);
	return <span className="min-w-0 flex-1 [&_code]:font-mono [&_code]:text-[.92em] [&_pre]:overflow-x-auto [&_pre]:whitespace-pre">{rich ?? a.text}</span>;
}

export function PollView() {
	const p = useSyncExternalStore(polls$.subscribe, currentPoll);
	const [chosen, setChosen] = useState<number[]>([]);
	const id = p?.id;
	useEffect(() => { setChosen([]); if (id !== undefined) pollSeen(id); }, [id]);

	if (!p) {
		return (
			<div id="poll" className="absolute inset-0 grid place-items-center p-6">
				<p className="text-[14px] text-muted">There is no poll now. Your instructor's next poll opens here.</p>
			</div>
		);
	}
	const busy = p.state === "sending", done = p.state === "sent" || p.state === "missed";
	const marks = done && p.closed && !!p.correct?.length;
	const picked = done ? p.chosen : chosen;
	const right = marks && p.chosen.length > 0 && p.chosen.length === p.correct!.length && p.chosen.every((i) => p.correct!.includes(i));
	const pick = (i: number, on: boolean) => setChosen((l) => (p.multiple ? (on ? [...l, i] : l.filter((x) => x !== i)) : [i]));
	const send = (e: FormEvent) => { e.preventDefault(); if (chosen.length && !busy) void pollAnswer(p.id, [...chosen].sort((a, b) => a - b)); };

	return (
		<div id="poll" className="absolute inset-0 overflow-auto p-6">
			<form onSubmit={send} className="mx-auto max-w-2xl">
				<fieldset disabled={busy || done} className="min-w-0">
					<legend className="mb-1 text-xl font-semibold text-balance text-fg">{p.question}</legend>
					{!done && <p className="mb-4 text-[13px] text-muted">{p.multiple ? "Choose one or more answers." : "Choose one answer."} Your answer is anonymous.</p>}
					{done && (
						<p role="status" className="mb-4 text-[14px] text-fg">
							{p.state === "missed" ? "The poll closed before you sent an answer." : marks && p.chosen.length ? (right ? "Correct." : "Not correct.") : "Thank you. Your answer was sent."}
						</p>
					)}
					<ul className="grid gap-2">
						{p.answers.map((a, i) => {
							const on = picked.includes(i), ok = marks && p.correct!.includes(i);
							return (
								<li key={i}>
									<label className={`flex items-start gap-3 rounded-lg border px-3 py-2.5 text-[15px] text-fg ${done ? "" : "cursor-pointer hover:bg-ink/5"} ${ok || on ? "border-accent" : "border-line"} ${on && !marks ? "bg-ink/5" : ""} ${marks && !ok ? "opacity-60" : ""}`}>
										<input type={p.multiple ? "checkbox" : "radio"} name={`poll-${p.id}`} checked={on} onChange={(e) => pick(i, e.target.checked)}
											className="mt-1 h-4 w-4 flex-none accent-accent" />
										<Answer a={a} />
										{ok && <span className="flex-none text-[13px] font-medium text-accent">Correct answer</span>}
									</label>
								</li>
							);
						})}
					</ul>
				</fieldset>
				{p.error && <p role="alert" className="mt-3 text-[13px] text-fg">{p.error}</p>}
				{p.closed && done && <Countdown poll={p.id} />}
				{!done && (
					<button id="poll-send" type="submit" disabled={!chosen.length || busy}
						className="mt-4 rounded-md bg-accent px-4 py-2 text-[14px] font-medium text-bg hover:opacity-90 disabled:opacity-40">
						{busy ? "Sending…" : "Send"}
					</button>
				)}
			</form>
		</div>
	);
}
