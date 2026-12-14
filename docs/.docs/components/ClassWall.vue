<!-- SPDX-License-Identifier: MIT -->
<!-- Copyright (C) 2026 Oriol Rius -->
<script setup lang="ts">
// The home page's picture: a class in session, as the instructor's live view
// shows it. Each tile is a student's terminal, drawn with the lab's own prompt
// (guest/distro/debian/rootfs/etc/profile.d/kw-shell.sh), font and colours
// (web/src/style.css, --term-*). In one tile the student's command fails and
// the instructor types the fix: the take control story.
//
// - The first render is a still picture (the same on the server and in the
//   browser, so hydration matches): each terminal after its first commands.
//   The typing starts in onMounted, only when the reader allows motion, and
//   stops while the wall is off screen or the tab is hidden.
// - It is an illustration, so it is one image for assistive technology
//   (role="img" with a label); the tiles are hidden from it.
// - Also usable in Markdown as ::class-wall.
import { h, onBeforeUnmount, onMounted, reactive, ref } from "vue";

interface Step {
  cmd: string;
  out?: string[];
  /** The command's exit code: the next prompt shows it. */
  code?: number;
  /** Typed by the instructor, who took control of the terminal. */
  instructor?: boolean;
  /** What the prompt shows after the command. */
  dir?: string;
  branch?: string | null;
  /** A remote shell's prompt after the command (ssh), "" back to the lab's. */
  remote?: string;
}

interface Student {
  name: string;
  dir: string;
  branch?: string;
  /** How many steps the still picture shows as done. */
  done: number;
  steps: Step[];
}

const STUDENTS: Student[] = [
  {
    name: "Aina",
    dir: "webapp",
    branch: "main",
    done: 1,
    steps: [
      { cmd: "git status", out: ["On branch main", "nothing to commit, working tree clean"] },
      { cmd: "git switch -c fix-login", out: ["Switched to a new branch 'fix-login'"], branch: "fix-login" },
      {
        cmd: 'git commit -am "Fix the login form"',
        out: ["[fix-login 3f2a9c1] Fix the login form", " 1 file changed, 2 insertions(+), 1 deletion(-)"],
      },
      { cmd: "git push -u origin fix-login", out: ["branch 'fix-login' set up to track 'origin/fix-login'."] },
    ],
  },
  {
    name: "Lena",
    dir: "~",
    done: 2,
    steps: [
      {
        cmd: "ssh -i lab.pem admin@203.0.113.10",
        out: [
          "WARNING: UNPROTECTED PRIVATE KEY FILE!",
          "Permissions 0644 for 'lab.pem' are too open.",
          "admin@203.0.113.10: Permission denied (publickey).",
        ],
        code: 255,
      },
      { cmd: "chmod 600 lab.pem", instructor: true },
      { cmd: "ssh -i lab.pem admin@203.0.113.10", out: ["Linux ip-10-0-1-23 6.12.57 aarch64"], remote: "admin@ip-10-0-1-23:~$ " },
      { cmd: "exit", out: ["logout", "Connection to 203.0.113.10 closed."], remote: "" },
    ],
  },
  {
    name: "Marc",
    dir: "shop",
    branch: "main",
    done: 1,
    steps: [
      {
        cmd: "docker compose up -d",
        out: [" ✔ Network shop_default  Created", " ✔ Container shop-db-1   Started", " ✔ Container shop-web-1  Started"],
      },
      { cmd: "docker compose ps --services", out: ["db", "web"] },
      { cmd: "curl -s localhost:8080/health", out: ['{"status":"ok"}'] },
      {
        cmd: "docker compose down",
        out: [" ✔ Container shop-web-1  Removed", " ✔ Container shop-db-1   Removed", " ✔ Network shop_default  Removed"],
      },
    ],
  },
  {
    name: "Yuki",
    dir: "infra",
    branch: "main",
    done: 2,
    steps: [
      { cmd: "terraform validate", out: ["Success! The configuration is valid."] },
      { cmd: "terraform plan", out: ["Plan: 2 to add, 0 to change, 0 to destroy."] },
      { cmd: "terraform apply -auto-approve", out: ["Apply complete! Resources: 2 added, 0 changed, 0 destroyed."] },
      { cmd: "aws s3 ls", out: ["2026-12-11 10:42:07 lab-yuki-site"] },
    ],
  },
  {
    name: "Omar",
    dir: "~",
    done: 1,
    steps: [
      {
        cmd: "python3 -m http.server 8000 &",
        out: ["[1] 412", "Serving HTTP on 0.0.0.0 port 8000 (http://0.0.0.0:8000/) ..."],
      },
      { cmd: "curl -sI localhost:8000 | head -1", out: ["HTTP/1.0 200 OK"] },
      { cmd: "ss -ltn | grep 8000", out: ["LISTEN 0      5      0.0.0.0:8000     0.0.0.0:*"] },
      { cmd: "kill %1", out: ["[1]+  Terminated     python3 -m http.server 8000"] },
    ],
  },
  {
    name: "Noah",
    dir: "~",
    done: 2,
    steps: [
      { cmd: "sudo apt install -y tree", out: ["Setting up tree (2.2.1-1) ..."] },
      {
        cmd: "tree -L 1 /etc/apt",
        out: ["/etc/apt", "├── apt.conf.d", "├── auth.conf.d", "├── keyrings", "├── preferences.d", "├── sources.list.d", "└── trusted.gpg.d"],
      },
      { cmd: "ls /nope", out: ["ls: cannot access '/nope': No such file or directory"], code: 2 },
      { cmd: 'echo "It was a typo" >> notes.txt' },
    ],
  },
];

/** The prompt's icons: Nerd Font code points, as kw-shell.sh prints them. */
const ICON = { user: "", folder: "", branch: "", ok: "", fail: "" };

/** The lines a tile keeps; it shows the last ones that fit. */
const KEEP = 14;

type Line =
  | { t: "status"; dir: string; branch?: string | null; code: number }
  | { t: "cmd"; text: string; remote?: string }
  | { t: "out"; text: string };

interface Tile {
  name: string;
  lines: Line[];
  /** The prompt that waits for input now. */
  dir: string;
  branch?: string | null;
  code: number;
  remote: string;
  typed: string;
  /** A command runs: its output prints and no prompt waits. */
  busy: boolean;
  instructor: boolean;
  next: number;
}

function push(tile: Tile, line: Line) {
  tile.lines.push(line);
  if (tile.lines.length > KEEP) tile.lines.splice(0, tile.lines.length - KEEP);
}

/** Enter: the prompt and the command go to the history, and the command runs. */
function enter(tile: Tile, step: Step) {
  if (!tile.remote) push(tile, { t: "status", dir: tile.dir, branch: tile.branch, code: tile.code });
  push(tile, { t: "cmd", text: step.cmd, remote: tile.remote || undefined });
  tile.typed = "";
  tile.busy = true;
}

/** The command ended: the next prompt shows its result. */
function done(tile: Tile, step: Step) {
  tile.code = step.code ?? 0;
  if (step.dir !== undefined) tile.dir = step.dir;
  if (step.branch !== undefined) tile.branch = step.branch;
  if (step.remote !== undefined) tile.remote = step.remote;
  tile.busy = false;
}

/**
 * The prompt's first line, one span for each colour, with the spaces of
 * kw-shell.sh's PS1 (strings, so that the template compiler does not join them).
 */
function PromptLine(props: { dir: string; branch?: string | null; code: number }) {
  return h("div", { class: "cw-ln" }, [
    h("span", { class: "cw-u" }, ` ${ICON.user} user@lab `),
    h("span", { class: "cw-f" }, ` ${ICON.folder}  ${props.dir} `),
    props.branch ? h("span", { class: "cw-b" }, ` ${ICON.branch} ${props.branch}`) : null,
    props.code
      ? h("span", { class: "cw-x" }, ` ${ICON.fail} (${props.code}) `)
      : h("span", { class: "cw-k" }, ` ${ICON.ok} `),
  ]);
}
PromptLine.props = ["dir", "branch", "code"];

function start(s: Student): Tile {
  const tile: Tile = {
    name: s.name, lines: [], dir: s.dir, branch: s.branch, code: 0, remote: "", typed: "", busy: false, instructor: false, next: s.done,
  };
  for (const step of s.steps.slice(0, s.done)) {
    enter(tile, step);
    for (const text of step.out ?? []) push(tile, { t: "out", text });
    done(tile, step);
  }
  // The still picture keeps the instructor in the terminal just helped.
  tile.instructor = !!s.steps[s.done - 1]?.instructor;
  return tile;
}

const tiles = reactive(STUDENTS.map(start));
const root = ref<HTMLElement>();

let alive = false;
let visible = true;
const timers = new Set<ReturnType<typeof setTimeout>>();
let wake: (() => void) | undefined;
let observer: IntersectionObserver | undefined;

const running = () => visible && document.visibilityState === "visible";

/** Waits, and then for the wall to be on screen in a visible tab. */
async function sleep(ms: number) {
  await new Promise<void>((resolve) => {
    const id = setTimeout(() => { timers.delete(id); resolve(); }, ms);
    timers.add(id);
  });
  while (alive && !running()) await new Promise<void>((resolve) => { wake = resolve; });
}

const between = (a: number, b: number) => a + Math.random() * (b - a);

async function play(tile: Tile, student: Student, delay: number) {
  await sleep(delay);
  if (tile.instructor) {
    // The still picture's instructor lets go.
    await sleep(1600);
    tile.instructor = false;
  }
  while (alive) {
    if (tile.next >= student.steps.length) {
      // The script ended: a clean terminal, and the same session again.
      await sleep(between(2600, 4200));
      if (!alive) return;
      Object.assign(tile, start({ ...student, done: 0 }));
      await sleep(between(900, 1600));
      continue;
    }
    const step = student.steps[tile.next]!;
    if (step.instructor) {
      await sleep(between(1200, 1800));
      tile.instructor = true;
      await sleep(900);
    } else {
      await sleep(between(1300, 3400));
    }
    for (const ch of step.cmd) {
      if (!alive) return;
      tile.typed += ch;
      await sleep(step.instructor ? between(45, 85) : between(55, 135));
    }
    await sleep(between(280, 520));
    if (!alive) return;
    enter(tile, step);
    for (const text of step.out ?? []) {
      await sleep(between(70, 160));
      if (!alive) return;
      push(tile, { t: "out", text });
    }
    await sleep(between(120, 260));
    if (!alive) return;
    done(tile, step);
    tile.next++;
    if (step.instructor) {
      await sleep(1600);
      tile.instructor = false;
    }
  }
}

function onVisibility() {
  if (running()) wake?.();
}

onMounted(() => {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  alive = true;
  if ("IntersectionObserver" in window && root.value) {
    observer = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting;
      onVisibility();
    });
    observer.observe(root.value);
  }
  document.addEventListener("visibilitychange", onVisibility);
  tiles.forEach((tile, i) => void play(tile, STUDENTS[i]!, 500 + i * 650));
});

onBeforeUnmount(() => {
  alive = false;
  for (const id of timers) clearTimeout(id);
  timers.clear();
  wake?.();
  observer?.disconnect();
  document.removeEventListener("visibilitychange", onVisibility);
});
</script>

<template>
  <figure ref="root" class="class-wall">
    <div
      class="cw-frame"
      role="img"
      aria-label="An illustration of the instructor's live view: the terminals of several students, side by side. One student works with git, one with Docker, one with Terraform. In one terminal a student's SSH command fails, and the instructor types the command that repairs it."
    >
      <div class="cw-bar" aria-hidden="true">
        <span class="cw-title">Live terminals</span>
        <span class="cw-note">The instructor's view</span>
      </div>
      <div class="cw-grid" aria-hidden="true">
        <div v-for="tile in tiles" :key="tile.name" class="cw-tile" :class="{ 'is-helped': tile.instructor }">
          <div class="cw-head">
            <span class="cw-dot" />
            <span class="cw-name">{{ tile.name }}</span>
            <span v-if="tile.instructor" class="cw-chip">Instructor typing</span>
          </div>
          <div class="cw-term">
            <div class="cw-lines">
              <template v-for="(line, i) in tile.lines" :key="i">
                <PromptLine v-if="line.t === 'status'" :dir="line.dir" :branch="line.branch" :code="line.code" />
                <div v-else-if="line.t === 'cmd'" class="cw-ln">{{ line.remote ?? "$ " }}{{ line.text }}</div>
                <div v-else class="cw-ln cw-o">{{ line.text }}</div>
              </template>
              <template v-if="!tile.busy">
                <PromptLine v-if="!tile.remote" :dir="tile.dir" :branch="tile.branch" :code="tile.code" />
                <div class="cw-ln">{{ tile.remote || "$ " }}{{ tile.typed }}<span class="cw-cur" /></div>
              </template>
            </div>
          </div>
        </div>
      </div>
    </div>
    <figcaption class="cw-cap">
      An illustration of the backoffice. Each tile is the terminal of one student, as the student types. In the second one, the instructor types the fix.
    </figcaption>
  </figure>
</template>

<style>
/* The lab's terminal font, subset for this page (public/fonts/NOTICE.md). The
   icon face has the text face's weight and style: Chromium joins only faces
   with the same descriptors into one font. */
@font-face {
  font-family: "VictorMono Lab";
  src: url("/fonts/VictorMono-Lab.woff2") format("woff2");
  font-weight: 400;
  font-style: normal;
  font-display: swap;
  unicode-range: U+0000-DFFF;
}
@font-face {
  font-family: "VictorMono Lab";
  src: url("/fonts/VictorMono-LabIcons.woff2") format("woff2");
  font-weight: 400;
  font-style: normal;
  font-display: swap;
  unicode-range: U+E0A0, U+F00D, U+F07B, U+F2C0, U+F42E;
}

.class-wall {
  /* The lab's dark terminal palette (web/src/style.css) and its prompt's colours.
     The instructor's mark is the orange of oriolrius.me (OriolriusTheme.vue). */
  --cw-bg: #000;
  --cw-fg: #ededed;
  --cw-dim: #a1a1a1;
  --cw-rule: #262626;
  --cw-user: #edff47;
  --cw-branch: #41bb80;
  --cw-ok: #43992e;
  --cw-fail: #f1184c;
  --cw-live: #45d483;
  --cw-help: #ff8533;
  margin: 0;
  text-align: left;
}

.cw-frame {
  overflow: hidden;
  border: 1px solid var(--cw-rule);
  border-radius: calc(var(--radius) + 6px);
  background: var(--cw-bg);
  color: var(--cw-fg);
  box-shadow:
    0 0 0 1px color-mix(in oklab, var(--foreground) 6%, transparent),
    0 32px 80px -40px color-mix(in oklab, var(--brand) 55%, transparent);
}

.cw-bar {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.625rem 0.875rem;
  border-bottom: 1px solid var(--cw-rule);
  background: #0a0a0a;
  font-size: 0.8125rem;
  line-height: 1.25rem;
}
.cw-title { font-weight: 600; letter-spacing: -0.01em; }
.cw-note { color: var(--cw-dim); }

.cw-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1px;
  background: var(--cw-rule);
}

.cw-tile {
  position: relative;
  min-width: 0;
  background: var(--cw-bg);
}
/* The ring of the terminal that the instructor took. */
.cw-tile::after {
  content: "";
  position: absolute;
  inset: 0;
  border: 1px solid var(--cw-help);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.25s ease;
}
.cw-tile.is-helped::after { opacity: 1; }

.cw-head {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  height: 2rem;
  padding: 0 0.75rem;
  font-size: 0.75rem;
  line-height: 1rem;
  color: var(--cw-dim);
}
.cw-dot {
  flex: none;
  width: 0.4375rem;
  height: 0.4375rem;
  border-radius: 9999px;
  background: var(--cw-live);
}
.cw-name { color: var(--cw-fg); font-weight: 500; }
.cw-chip {
  margin-left: auto;
  padding: 0.0625rem 0.4375rem;
  border-radius: 9999px;
  background: var(--cw-help);
  color: #000;
  font-weight: 600;
  white-space: nowrap;
}

.cw-term {
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  height: calc(9 * 1.125rem + 0.625rem); /* 9 lines and the bottom padding */
  padding: 0 0.75rem 0.625rem;
  overflow: hidden;
  font-family: "VictorMono Lab", ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  font-size: 0.75rem;
  line-height: 1.125rem;
  font-variant-ligatures: none;
  font-feature-settings: "liga" 0, "calt" 0;
}
.cw-ln {
  height: 1.125rem;
  overflow: hidden;
  white-space: pre;
}
.cw-o { color: var(--cw-dim); }
.cw-u { color: var(--cw-user); }
.cw-f { color: #fff; }
.cw-b { color: var(--cw-branch); }
.cw-k { color: var(--cw-ok); }
.cw-x { color: var(--cw-fail); }
.cw-cur {
  display: inline-block;
  width: 0.5em;
  height: 1em;
  margin-left: 1px;
  vertical-align: -0.15em;
  background: var(--cw-fg);
}
.is-helped .cw-cur { background: var(--cw-help); }

.cw-cap {
  margin-top: 0.875rem;
  color: var(--muted-foreground);
  font-size: 0.8125rem;
  line-height: 1.25rem;
  text-align: center;
  text-wrap: pretty;
}

/* Tablets: four terminals in two columns. Phones: three in one column. The
   instructor's terminal is the second, so every size shows it. */
@media (max-width: 1023px) {
  .cw-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .cw-tile:nth-child(n + 5) { display: none; }
}
@media (max-width: 639px) {
  .cw-grid { grid-template-columns: minmax(0, 1fr); }
  .cw-tile:nth-child(n + 4) { display: none; }
  .cw-term { height: calc(7 * 1.125rem + 0.625rem); }
}

@media (prefers-reduced-motion: reduce) {
  .cw-tile::after { transition: none; }
}
</style>
