// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The welcome form, for a deployment with a backoffice: with KW_STUDENT set at
// build time (vite.config.ts), when the machine starts to boot the page greets
// the signed-in student (name and email from <KW_STUDENT>me, which the server
// knows from the login proxy) and asks for the fields below; the answer goes
// to <KW_STUDENT>practice (the workshop). The machine boots behind the modal
// dialog. It says that the terminals are streamed and recorded (recorder.ts).
//
// While an attendance session of the student's group is on (backoffice/attendance.go), the
// form has the session's name as its only workshop and takes one photo with the camera: the
// first submit marks the attendance (<KW_STUDENT>attendance/<id>). A later visit shows the
// mark and takes no photo, unless the instructor asked for a new photo (mark.retake): then
// the form takes one again and the mark stays. When a session starts, or the instructor asks
// for a new photo, while the page is open, the backoffice says so on the control WebSocket
// (control.ts) and attendanceArrived() opens the form again.
//
// The dialog is centred by hand (fixed, inset 0, margin auto): Tailwind's
// base layer sets margin 0 on every element, which takes the native
// centring of a modal <dialog> away. Its body scrolls when the fields do not
// fit the window.
import { KW } from "./kw.ts";
import { tab } from "./presence.ts";
import { report } from "./services.ts";

/** A mark: present, late, absent or excused; changed: the instructor set it; retake: the instructor asks for a new photo. */
interface Mark { state: string; marked: string; photo: boolean; changed: boolean; retake?: boolean }
/** photoHours: the longest time the backoffice keeps the photo when the instructor does not confirm it. */
interface Session { id: number; name: string; endsAt: string; mark: Mark | null; photoHours?: number }
interface Me { email: string; name: string; firstName: string; practices: string[]; last?: string; attendance?: Session }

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
.kw-welcome .cam { display: grid; gap: 8px; }
.kw-welcome .cam video { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 10px; background: #0b0f14; transform: scaleX(-1); }
.kw-welcome .cam p { color: var(--kww-muted); font-size: 13px; }
.kw-welcome .mark { padding: 12px 14px; border-radius: 10px; border: 1px solid var(--kww-accent); font-weight: 600; }
`;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
	const e = Object.assign(document.createElement(tag), props);
	e.append(...kids);
	return e;
}

function fieldsFor(me: Me): Field[] {
	const a = me.attendance;
	if (a) { // the session is the only workshop
		const practice = el("select", { name: "practice", required: true, disabled: true },
			el("option", { value: a.name, textContent: a.name, selected: true }));
		return [{ name: "practice", label: "Workshop", control: practice, hint: "Your instructor set it for this class." }];
	}
	const practice = el("select", { name: "practice", required: true },
		el("option", { value: "", textContent: "Choose a workshop…", disabled: true, selected: !me.last }),
		...me.practices.map((p) => el("option", { value: p, textContent: p, selected: p === me.last })));
	return [{ name: "practice", label: "Workshop", control: practice, hint: "The workshop you are going to work on in this session." }];
}

const hm = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });

/** The words for a mark: "present (09:04)". */
function markText(m: Mark): string {
	const at = m.marked && !m.marked.startsWith("0001") ? ` (${hm.format(Date.parse(m.marked))})` : "";
	return `${m.state}${at}${m.changed ? ", set by your instructor" : ""}`;
}

async function fetchMe(base: string): Promise<Me | null> {
	try {
		const r = await fetch(`${base}me`, { credentials: "same-origin", cache: "no-store" });
		return r.ok ? await r.json() : null;
	} catch {
		return null;
	}
}

/** The camera's preview, and one frame of it as a JPEG. */
class Camera {
	readonly video = el("video", { autoplay: true, muted: true, playsInline: true });
	readonly status = el("p", { textContent: "Starting the camera… Allow it when the browser asks." });
	readonly box = el("div", { className: "cam" }, this.video, this.status);
	#stream: MediaStream | null = null;

	async start(): Promise<boolean> {
		this.stop();
		try {
			this.#stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" }, audio: false });
			this.video.srcObject = this.#stream;
			await this.video.play().catch(() => {});
			this.status.textContent = "Look at the camera. The photo is taken when you press the button.";
			return true;
		} catch (e) {
			const err = e as DOMException;
			this.status.textContent = err.name === "NotAllowedError" ? "The camera is blocked. Allow it in the browser (the icon in the address bar), then press Try again."
				: err.name === "NotFoundError" ? "This computer has no camera." : `The camera did not start (${err.name || err.message}).`;
			return false;
		}
	}

	/** A 640-pixel wide JPEG of the current frame, or null when the camera gives none. */
	async shot(): Promise<Blob | null> {
		const v = this.video;
		if (!this.#stream || !v.videoWidth || !v.videoHeight) return null;
		const w = Math.min(640, v.videoWidth), h = Math.round((v.videoHeight * w) / v.videoWidth);
		const c = el("canvas", { width: w, height: h });
		c.getContext("2d")?.drawImage(v, 0, 0, w, h);
		return new Promise((res) => c.toBlob(res, "image/jpeg", 0.85));
	}

	stop(): void {
		for (const t of this.#stream?.getTracks() ?? []) t.stop();
		this.#stream = null;
		this.video.srcObject = null;
	}
}

let current: { dlg: HTMLDialogElement; attendance: boolean; close(): void } | null = null;
let welcomed = false; // showWelcome ran: before it, the boot's form shows the session anyway

export async function showWelcome(): Promise<void> {
	const base = __KW_STUDENT__;
	if (!base || window.top !== window) return;
	welcomed = true;
	const me = await fetchMe(base);
	if (!me) return;
	report({ id: "student", state: "ok", msg: `Signed in as ${me.name ? `${me.name} (${me.email})` : me.email}`, short: me.name || me.email });
	if (!me.practices?.length && !me.attendance) return;
	openForm(base, me, false);
}

/**
 * An attendance session of the student started while the page is open, or the instructor asks
 * for a new photo: show the form again, unless the student already has a mark (and no request
 * for a new photo), or another dialog (the seat's) is open.
 */
export async function attendanceArrived(): Promise<void> {
	const base = __KW_STUDENT__;
	if (!base || window.top !== window || !welcomed) return;
	if (current?.attendance) return;
	const me = await fetchMe(base);
	const m = me?.attendance?.mark;
	if (!me?.attendance || (m && !m.retake)) return;
	const other = document.querySelector("dialog.kw-welcome[open]");
	if (other && other !== current?.dlg) return; // the seat's dialog: the welcome form comes after it
	current?.close();
	openForm(base, me, true);
}

function openForm(base: string, me: Me, later: boolean): void {
	current?.close(); // one form at a time
	if (!document.getElementById("kw-welcome-css")) document.head.append(el("style", { id: "kw-welcome-css", textContent: CSS }));
	const a = me.attendance;
	const again = !!a?.mark?.retake; // the instructor asks for a new photo; the mark stays
	const photo = !!a && (!a.mark || again); // this submit takes a photo
	const fields = fieldsFor(me);
	const cam = photo ? new Camera() : null;
	const shotLabel = later ? "Take the photo" : "Take the photo and start";
	const submit = el("button", { type: "submit", textContent: photo ? shotLabel : "Start" });
	const retry = el("button", { type: "button", className: "plain", textContent: "Try again", hidden: true });
	const nophoto = el("button", { type: "button", className: "plain", textContent: "Continue without a photo", hidden: true });
	const skip = el("button", { type: "button", className: "plain", textContent: "Continue without saving", hidden: true });
	const msg = el("p", { className: "err", hidden: true, role: "alert" });
	const greet = me.firstName || me.name || me.email.split("@")[0];
	const intro = later ? (again ? `Your instructor asks for a new photo for ${a!.name}.` : `Your instructor started the attendance for ${a!.name}.`)
		: "Your Linux machine is starting. Meanwhile, please check your details and tell us what you are going to work on.";
	const extra: Node[] = [];
	if (again) extra.push(el("p", { className: "mark", textContent: `Your attendance for ${a!.name} is recorded: ${markText(a!.mark!)}. Your instructor asks for a new photo to confirm that it is you; the mark does not change.` }));
	if (photo) extra.push(el("p", { className: "note", textContent: `${again ? "This form takes" : `This form marks your attendance for ${a!.name}. It takes`} one photo with your camera to confirm that you are in class. Only your instructor sees the photo. It is kept only the hours needed for your instructor to confirm that you are who you say you are: then it is deleted, and in any case after ${a!.photoHours ?? 48} hours. Your attendance mark stays.` }), cam!.box);
	else if (a?.mark) extra.push(el("p", { className: "mark", textContent: `Your attendance for ${a.name} is recorded: ${markText(a.mark)}.` }));
	const form = el("form", { noValidate: false },
		el("div", { className: "body" },
			el("h2", { id: "kw-welcome-title", textContent: later ? `Attendance: ${a!.name}` : `Welcome, ${greet}!` }),
			el("p", { textContent: intro }),
			el("dl", { className: "who" },
				el("dt", { textContent: "Name" }), el("dd", { textContent: me.name || "—" }),
				el("dt", { textContent: "Email" }), el("dd", { textContent: me.email })),
			el("div", { className: "fields" }, ...fields.map((f) =>
				el("label", {}, f.label, ...(f.hint ? [el("span", { className: "hint", textContent: f.hint })] : []), f.control))),
			...extra,
			msg),
		el("div", { className: "foot" }, skip, nophoto, retry, submit));
	if (__KW_STUDENT__ && !later) form.firstElementChild!.append(el("p", { className: "note", textContent: "Your screen in this page (once a second) and everything your terminals show are streamed live and recorded for this workshop, and your instructor can watch them." }));
	const dlg = el("dialog", { className: "kw-welcome" }, form);
	dlg.setAttribute("aria-labelledby", "kw-welcome-title");
	document.body.append(dlg);

	const ready = () => { submit.disabled = !form.checkValidity(); };
	form.addEventListener("input", ready);
	form.addEventListener("change", ready);
	ready();

	let mayClose = false;
	const done = () => {
		mayClose = true;
		cam?.stop();
		dlg.close();
		dlg.remove();
		if (current?.dlg === dlg) current = null;
	};
	current = { dlg, attendance: !!a, close: done };
	dlg.addEventListener("cancel", (e) => { if (!mayClose) e.preventDefault(); });
	skip.addEventListener("click", done);

	const fail = (text: string, label = photo ? shotLabel : "Start") => {
		msg.textContent = text;
		msg.hidden = false;
		submit.textContent = label;
		ready();
	};
	const startCam = async () => {
		retry.hidden = nophoto.hidden = true;
		submit.disabled = true;
		const ok = await cam!.start();
		if (!ok) retry.hidden = nophoto.hidden = false;
		ready();
		if (!ok) submit.disabled = true;
	};
	retry.addEventListener("click", () => void startCam());

	/** Sends the mark (a photo, or none); true when it is saved. */
	const mark = async (shot: Blob | null): Promise<boolean> => {
		const url = `${base}attendance/${a!.id}?tab=${encodeURIComponent(tab)}${shot ? "" : "&nophoto=1"}`;
		const r = await fetch(url, { method: "POST", credentials: "same-origin", body: shot ?? undefined,
			headers: shot ? { "Content-Type": shot.type } : {} });
		if (r.status === 409) { // the session ended meanwhile: the usual form
			done();
			void showWelcome();
			return false;
		}
		if (!r.ok) throw new Error(`HTTP ${r.status}`);
		const m = await r.json() as Mark;
		KW.ui?.toast(again && shot ? `Your new photo for ${a!.name} is sent.` : `Attendance for ${a!.name}: ${markText(m)}`, { ms: 8000 });
		done();
		return true;
	};
	nophoto.addEventListener("click", async () => {
		nophoto.disabled = true;
		try { await mark(null); } catch (err) { fail(`Could not save your attendance (${(err as Error).message}). Please try again.`); skip.hidden = false; }
		nophoto.disabled = false;
	});

	form.addEventListener("submit", async (e) => {
		e.preventDefault();
		if (!form.reportValidity()) return;
		submit.disabled = true;
		msg.hidden = true;
		if (photo) {
			submit.textContent = "Saving…";
			const shot = await cam!.shot();
			if (!shot) {
				fail("The camera gives no picture yet. Wait a moment and press the button again.");
				return;
			}
			try {
				await mark(shot);
			} catch (err) {
				fail(`Could not save your attendance (${(err as Error).message}). Please try again.`);
				skip.hidden = false;
			}
			return;
		}
		submit.textContent = "Saving…";
		const body: Record<string, string> = { tab };
		for (const f of fields) body[f.name] = f.control.value;
		try {
			const r = await fetch(`${base}practice`, { method: "POST", credentials: "same-origin",
				headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
			if (r.status === 400) { // an attendance session started or ended meanwhile: ask again
				done();
				void showWelcome();
				return;
			}
			if (!r.ok) throw new Error(`HTTP ${r.status}`);
			done();
		} catch (err) {
			fail(`Could not save your answer (${(err as Error).message}). Please try again.`);
			skip.hidden = false;
		}
	});
	dlg.showModal();
	if (cam) void startCam();
	else fields[0]?.control.focus();
}
