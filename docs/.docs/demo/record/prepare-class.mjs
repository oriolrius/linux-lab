// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Makes the class data of the backoffice tour (stack item W2) through the product,
// headless: each student of ../stack/personas.json opens the page on a fresh profile,
// chooses a workshop on the welcome form, types a few commands in a terminal (the terminal
// stream and its recording go to the backoffice and asciinema) and closes the page.
// Lena comes last with "Containers": the welcome form selects it the next time, and her
// desktop session ends with a finished clip in object storage (the facts of T2).
// The three workshops are PRACTICES in ../stack/compose.yaml.
// Run under `flock /var/tmp/linuxlab-demo/stack.lock`, on a stack after `up.sh` (or
// `down.sh --reset` + `up.sh` for clean data). Prints JSON lines.
//   --only aina,marc   only these students (first names)
//   --no-clip          do not wait for Lena's clip
//   --lena-practice P  Lena's workshop of this earlier session (default "Containers"; the
//                      backoffice tour part 1 takes "Linux shell": her earlier clip is there)
import * as L from "./lib.mjs";

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const only = opt("--only")?.split(",");
const log = (o) => console.log(JSON.stringify({ t: new Date().toISOString(), ...o }));
const BO = "http://localhost:4750";

// Common browsers, not "HeadlessChrome" (the backoffice shows the user agent).
const UA = {
	win: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36",
	mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36",
	linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36",
};
const PLAN = [
	{ who: "aina", practice: "Linux shell", ua: UA.mac, cmds: ["uname -a", "ls -la /etc | head -12", "df -h /"] },
	{ who: "marc", practice: "Networking", ua: UA.win, cmds: ["ip -brief addr", "ip route", "cat /etc/resolv.conf"] },
	{ who: "yuki", practice: "Containers", ua: UA.mac, cmds: ["cat /etc/os-release", "ps aux | head -8", "free -m"] },
	{ who: "omar", practice: "Linux shell", ua: UA.win, cmds: ["whoami", "ls /usr/bin | wc -l", "uptime"] },
	{ who: "lena", practice: opt("--lena-practice") ?? "Containers", ua: UA.linux, cmds: ["cat /etc/os-release", "ps aux --sort=-%mem | head -6", "df -h"], hold: 60_000, clip: !args.includes("--no-clip") },
];

const studentPage = async (email) => (await fetch(`${BO}/api/students/${encodeURIComponent(email)}`)).json();
/** The desktop sessions of one student with a stored clip (any workshop group). */
const storedClips = (s) => {
	const out = [];
	JSON.stringify(s, (k, v) => { if (v && typeof v === "object" && Array.isArray(v.clips)) out.push(...v.clips.filter((c) => c.status === "stored")); return v; });
	return out;
};

for (const step of PLAN) {
	if (only && !only.includes(step.who)) continue;
	const s = await L.launch(step.who, { fresh: true, userAgent: step.ua });
	const t0 = Date.now();
	await L.openLab(s.page, s.persona.url, { practice: step.practice });
	const bootMs = await L.waitForLab(s.page);
	const n = await L.openLabTerminal(s.page, { name: "lab" });
	const runs = [];
	for (const c of step.cmds) {
		// The tab first: another tab (the codewhale tab) can take the keyboard meanwhile.
		// The codewhale tab can also take it between the select and Enter: retry the
		// (harmless) command when no prompt follows.
		for (let tries = 1; ; tries++) {
			await s.page.evaluate((n) => window.KW.windows.select(n), n);
			await L.waitForPrompt(s.page, { n, timeout: 120_000 }).catch(() => {});
			try {
				runs.push({ cmd: c, tries, ms: (await L.run(s.page, c, { n, cps: 14, timeout: 90_000 })).ms });
				break;
			} catch (e) {
				if (tries >= 4) throw e;
				await s.page.evaluate((n) => window.KW.windows.select(n), n);
				await s.page.keyboard.press("Control+C").catch(() => {});
			}
		}
	}
	const clipsBefore = new Set(step.clip ? storedClips(await studentPage(s.persona.email)).map((c) => c.id) : []);
	await L.sleep(step.hold ?? 8_000); // the recording and the presence beat reach the backoffice
	await s.page.close();
	await s.context.close();
	log({ step: "student", who: step.who, practice: step.practice, bootMs, totalMs: Date.now() - t0, runs, blocked: s.blocked.length });
	if (step.clip) {
		const t1 = Date.now();
		let c = null;
		while (!c && Date.now() - t1 < 240_000) {
			c = storedClips(await studentPage(s.persona.email)).find((x) => !clipsBefore.has(x.id)) ?? null;
			if (!c) await L.sleep(3000);
		}
		log({ step: "lena-clip", ok: !!c, ms: Date.now() - t1, clip: c && { id: c.id, bytes: c.bytes, duration: c.duration } });
	}
}

const st = await (await fetch(`${BO}/api/status`)).json();
log({ step: "status", latest: (st.choices?.latest ?? []).map((c) => `${c.email.split("@")[0]}: ${c.practice}`),
	users: st.keycloak?.users?.length, sessions: st.keycloak?.sessions?.length ?? null });
