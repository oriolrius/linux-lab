// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The welcome form, for a deployment with a backoffice: with KW_STUDENT set at
// build time (vite.config.ts), when the machine starts to boot the page greets
// the signed-in student (name and email from <KW_STUDENT>me, which the server
// knows from the login proxy) and asks for the fields below; the answer goes
// to <KW_STUDENT>practice (the workshop). The machine boots behind the modal
// dialog. It says that the terminals are streamed and recorded (recorder.ts).
//
// The dialog is centred by hand (fixed, inset 0, margin auto): Tailwind's
// base layer sets margin 0 on every element, which takes the native
// centring of a modal <dialog> away. Its body scrolls when the fields do not
// fit the window.
import { tab } from "./presence.ts";
import { report } from "./services.ts";

interface Me { email: string; name: string; firstName: string; practices: string[]; last?: string }

/** One field of the form: a labelled control; `value` reads it for the request body. */
interface Field { name: string; label: string; control: HTMLSelectElement | HTMLInputElement | HTMLTextAreaElement; hint?: string }

export const CSS = `
dialog.kw-welcome { position: fixed; inset: 0; margin: auto; height: fit-content;
  width: min(480px, calc(100vw - 32px)); max-height: calc(100dvh - 32px);
  display: flex; flex-direction: column; overflow: hidden;
  border: 1px solid var(--kww-line); border-radius: 16px; padding: 0;
  background: var(--kww-bg); color: var(--kww-fg); box-shadow: 0 24px 64px rgb(0 0 0 / .35);
  font: 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; text-align: left;
  --kww-bg: #fff; --kww-fg: #1b1f24; --kww-muted: #5d6672; --kww-line: #d8dde3; --kww-accent: #0b6bcb; --kww-bad: #c62828; }
@media (prefers-color-scheme: dark) { dialog.kw-welcome { --kww-bg: #1b2027; --kww-fg: #e6e9ed; --kww-muted: #9aa4b0;
  --kww-line: #343b45; --kww-accent: #5aa9f5; --kww-bad: #f47067; } }
dialog.kw-welcome::backdrop { background: rgb(10 14 20 / .55); -webkit-backdrop-filter: blur(3px); backdrop-filter: blur(3px); }
.kw-welcome form { display: flex; flex-direction: column; min-height: 0; }
.kw-welcome .body { padding: 24px 24px 8px; display: grid; gap: 16px; overflow-y: auto; overscroll-behavior: contain; }
.kw-welcome .foot { padding: 12px 24px 20px; display: flex; gap: 10px; justify-content: flex-end; align-items: center; flex-wrap: wrap; }
.kw-welcome h2 { margin: 0; font-size: 22px; line-height: 1.25; }
.kw-welcome p { margin: 0; }
.kw-welcome .who { margin: 0; display: grid; grid-template-columns: auto 1fr; gap: 4px 14px; padding: 12px 14px;
  border: 1px solid var(--kww-line); border-radius: 10px; }
.kw-welcome .who dt { color: var(--kww-muted); }
.kw-welcome .who dd { margin: 0; overflow-wrap: anywhere; font-weight: 600; }
.kw-welcome .fields { display: grid; gap: 14px; }
.kw-welcome label { display: grid; gap: 6px; font-weight: 600; }
.kw-welcome .hint { font-weight: 400; color: var(--kww-muted); font-size: 13px; }
.kw-welcome select, .kw-welcome input, .kw-welcome textarea { font: inherit; padding: 9px 10px; border-radius: 8px;
  border: 1px solid var(--kww-line); background: var(--kww-bg); color: var(--kww-fg); width: 100%; font-weight: 400; }
.kw-welcome button { font: inherit; font-weight: 600; padding: 9px 18px; border-radius: 8px; cursor: pointer;
  border: 1px solid var(--kww-accent); background: var(--kww-accent); color: #fff; }
.kw-welcome button:disabled { opacity: .55; cursor: default; }
.kw-welcome button.plain { background: transparent; color: var(--kww-muted); border-color: var(--kww-line); }
.kw-welcome .err { color: var(--kww-bad); font-size: 14px; }
.kw-welcome .note { color: var(--kww-muted); font-size: 13px; border-left: 3px solid var(--kww-line); padding-left: 10px; }
`;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
	const e = Object.assign(document.createElement(tag), props);
	e.append(...kids);
	return e;
}

function fieldsFor(me: Me): Field[] {
	const practice = el("select", { name: "practice", required: true },
		el("option", { value: "", textContent: "Choose a workshop…", disabled: true, selected: !me.last }),
		...me.practices.map((p) => el("option", { value: p, textContent: p, selected: p === me.last })));
	return [{ name: "practice", label: "Workshop", control: practice, hint: "The workshop you are going to work on in this session." }];
}

export async function showWelcome(): Promise<void> {
	const base = __KW_STUDENT__;
	if (!base || window.top !== window) return;
	let me: Me;
	try {
		const r = await fetch(`${base}me`, { credentials: "same-origin", cache: "no-store" });
		if (!r.ok) return;
		me = await r.json();
	} catch {
		return;
	}
	report({ id: "student", state: "ok", msg: `Signed in as ${me.name ? `${me.name} (${me.email})` : me.email}`, short: me.name || me.email });
	if (!me.practices?.length) return;

	document.head.append(el("style", { textContent: CSS }));
	const fields = fieldsFor(me);
	const submit = el("button", { type: "submit", textContent: "Start" });
	const skip = el("button", { type: "button", className: "plain", textContent: "Continue without saving", hidden: true });
	const msg = el("p", { className: "err", hidden: true, role: "alert" });
	const greet = me.firstName || me.name || me.email.split("@")[0];
	const form = el("form", { noValidate: false },
		el("div", { className: "body" },
			el("h2", { id: "kw-welcome-title", textContent: `Welcome, ${greet}!` }),
			el("p", { textContent: "Your Linux machine is starting. Meanwhile, please check your details and tell us what you are going to work on." }),
			el("dl", { className: "who" },
				el("dt", { textContent: "Name" }), el("dd", { textContent: me.name || "—" }),
				el("dt", { textContent: "Email" }), el("dd", { textContent: me.email })),
			el("div", { className: "fields" }, ...fields.map((f) =>
				el("label", {}, f.label, ...(f.hint ? [el("span", { className: "hint", textContent: f.hint })] : []), f.control))),
			msg),
		el("div", { className: "foot" }, skip, submit));
	if (__KW_STUDENT__) form.firstElementChild!.append(el("p", { className: "note", textContent: "Your screen in this page (once a second) and everything your terminals show are streamed live and recorded for this workshop, and your instructor can watch them." }));
	const dlg = el("dialog", { className: "kw-welcome" }, form);
	dlg.setAttribute("aria-labelledby", "kw-welcome-title");
	document.body.append(dlg);

	const ready = () => { submit.disabled = !form.checkValidity(); };
	form.addEventListener("input", ready);
	form.addEventListener("change", ready);
	ready();

	let mayClose = false;
	const done = () => { mayClose = true; dlg.close(); dlg.remove(); };
	dlg.addEventListener("cancel", (e) => { if (!mayClose) e.preventDefault(); });
	skip.addEventListener("click", done);
	form.addEventListener("submit", async (e) => {
		e.preventDefault();
		if (!form.reportValidity()) return;
		submit.disabled = true;
		submit.textContent = "Saving…";
		msg.hidden = true;
		const body: Record<string, string> = { tab };
		for (const f of fields) body[f.name] = f.control.value;
		try {
			const r = await fetch(`${base}practice`, { method: "POST", credentials: "same-origin",
				headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
			if (!r.ok) throw new Error(`HTTP ${r.status}`);
			done();
		} catch (err) {
			msg.textContent = `Could not save your answer (${(err as Error).message}). Please try again.`;
			msg.hidden = false;
			skip.hidden = false;
			submit.textContent = "Start";
			ready();
		}
	});
	dlg.showModal();
	fields[0]?.control.focus();
}
