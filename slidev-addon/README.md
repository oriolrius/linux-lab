# slidev-addon-linux-lab

[![npm version](https://img.shields.io/npm/v/slidev-addon-linux-lab)](https://www.npmjs.com/package/slidev-addon-linux-lab)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/oriolrius/linux-lab/blob/main/slidev-addon/LICENSE)

**Live slide broadcasting** and **anonymous live polls** from any [Slidev](https://sli.dev/)
deck straight into your students' [Linux Lab](https://linuxlab.oriolrius.me).

One standalone npm package covers your entire live presentation workflow:

- **Broadcast slides directly into the lab:** students receive crisp compiled Slidev slides in
  their **Web** window (`lab://slides`), not a blurry screen-share video. Slides follow every
  page and `v-click` step, speaker notes are stripped automatically (`--without-notes`), and
  navigation is locked so the class stays in sync.
- **Anonymous live polls on the slide:** drop `<LabPoll>` onto any slide for single-choice,
  multi-select, Markdown/code/KaTeX or quiz questions. While slides are live, students answer
  directly on the poll slide; otherwise the **Web** window opens `lab://poll`. Votes are
  cryptographically anonymous (per-poll 32-byte HMAC-SHA256 wiped on close).
- **One group, one Class cockpit:** choose the target student group once in Slidev's
  navigation bar panel. Everything links automatically in the Linux Lab backoffice under
  **Class → Now** (live read-only slide preview, slide count/titles/clicks, 7-slide deck
  outline, watching/online/offline roster, live poll bars, active attendance) and **Class →
  Presentations** (automatic class history).

Full documentation:
[Slidev guide](https://linuxlab.oriolrius.me/teaching/slidev) ·
[Backoffice & Class](https://linuxlab.oriolrius.me/teaching/class) ·
[Technical internals](https://linuxlab.oriolrius.me/architecture/class-internals)

## Requirements

- Node.js `20.12` or later
- [Slidev](https://sli.dev/) `52.0.0` or later
- A Linux Lab backoffice with `DECK_TOKEN_FILE` configured and
  `--skip-auth-route=^/api/deck/` on its `oauth2-proxy`
  ([server setup](https://linuxlab.oriolrius.me/teaching/slidev#part-1-server-setup-administrator))

## Quick start

### 1. Install from npm

```sh
pnpm add slidev-addon-linux-lab
# or: npm install slidev-addon-linux-lab
```

### 2. Enable the addon in your deck

Add `slidev-addon-linux-lab` to `addons` in your `slides.md` headmatter:

```yaml
---
title: Kubernetes basics
addons:
  - slidev-addon-linux-lab
linuxLab:
  group: DevOps   # optional: default group name
  # url: https://backoffice.lab.example.com   # optional fallback if LINUXLAB_URL is unset
---
```

### 3. Configure the backoffice URL and deck token

Create `.env.local` next to `slides.md` (add `.env.local` to `.gitignore`), or export the
variables in your shell:

```sh
LINUXLAB_URL=https://backoffice.lab.example.com
LINUXLAB_TOKEN=the-decks-token
```

Settings resolve in order: process environment → `.env.local` → `.env`. The token stays
strictly inside the local Slidev Node process: no browser ever receives it, and it is never
written into a built deck.

### 4. Start Slidev and open the control link

```sh
pnpm dev   # or: npx slidev
```

Slidev prints a one-time **control link** in the terminal:

```text
Linux Lab polls and broadcast: to control them, open this link once in the browser that presents
http://localhost:3030/__linuxlab/control?key=...
```

Open it once in the browser that presents. It sets an `HttpOnly; SameSite=Strict` cookie
authorising instructor controls across all ports on that host (direct connections from
`127.0.0.1` / `::1` without proxy headers are also authorised automatically; remote/WSL
browsers need the link).

## Broadcasting slides to students

No special markup is needed on your slides.

1. In the backoffice, import or create your class group under **Students → Import** or
   **Students → Groups**.
2. Move your pointer to the bottom-left corner of Slidev (or below the slide in Presenter
   view) and click the **screen button** at the end of the navigation bar to open the
   **Linux Lab** panel.
3. Choose the group and click **Show slides**. The addon:
   1. runs `slidev build --without-notes --router-mode memory` in a background process (no
      speaker notes, stable URL);
   2. gzips and uploads the build to the backoffice (`PUT /api/deck/slides/{id}/files`),
      which serves it strictly to members of the chosen group while live;
   3. opens the slides in the **Web** window (`lab://slides`) of every online student in the
      group (and to any student who joins later).
4. Present normally in Slide Show or Presenter view. Every slide and `v-click` syncs
   automatically; students' keyboard shortcuts and Slidev navigation are disabled.
5. Watch the **`LIVE · N`** badge on your slides (and the red counter on the navigation bar
   button) for live viewer counts, or keep **Backoffice → Class → Now** open for a live slide
   preview, slide count/titles/clicks, 7-slide deck outline and student-by-student status
   (*Watching*, *Lab open, no slides*, *Offline*).
6. Edited your deck mid-class? Click **Update (new build)** — if the build fails, the
   previous broadcast remains live. Click **Stop** when finished to close the slides in every
   student's lab and delete the build files from the server.

![Slidev navigation bar Linux Lab panel and LIVE viewer badge](https://linuxlab.oriolrius.me/screenshots/slidev-nav-panel.png)

![Backoffice Class -> Now with live slide preview, deck outline, audience roster and open poll](https://linuxlab.oriolrius.me/screenshots/backoffice-class-now.png)

Broadcasts are persisted in the backoffice's SQLite database and `SLIDES_DIR`, so restarts of
either Slidev or the backoffice keep a live broadcast running.

## Adding live anonymous polls (`<LabPoll>`)

```md
# Single-choice quiz

<LabPoll
  question="Which component notices a deleted pod?"
  :answers="['The API server', 'The ReplicaSet controller', 'The kubelet']"
  :correctAnswer="1"
/>

---

# Multiple-choice poll

<LabPoll
  question="Which of these have you used?"
  :answers="['Git', 'Docker', 'Terraform']"
  multiple
/>

---

# Rich Markdown, code or KaTeX answers

<LabPoll question="Which command shows running containers?" :correctAnswer="0">

`docker ps`

`docker images`

```sh
docker run --rm hello-world
```

</LabPoll>
```

Click **Launch poll** on the slide to open voting, watch live bars update every second on the
slide and in **Class → Now**, and click **Close poll** to lock votes and reveal
`correctAnswer`. While slides are being broadcast, students answer right on the poll slide
and click **Send**; without a broadcast (or on an addon `0.2` build), the **Web** window
opens `lab://poll` (and auto-closes 30 s after poll close, with **Close now** and
**Keep open**).

![Instructor Slidev poll slide with live anonymous results](https://linuxlab.oriolrius.me/screenshots/slidev-poll-live.png)

![Student Linux Lab Web window answering a poll directly on the broadcasted slide](https://linuxlab.oriolrius.me/screenshots/student-slides-poll.png)

### `<LabPoll>` props

| Prop | Description |
| --- | --- |
| `question` | Required. The poll question (plain text, up to 2,000 chars). |
| `answers` | Optional `string[]` (2–20 plain-text answers). Omit it to define answers with Markdown, code blocks, lists or KaTeX inside the default slot: each top-level block or list item is one option. |
| `multiple` | Optional `boolean`. Allow selecting more than one answer. |
| `correctAnswer` | Optional zero-based index (`number \| string`) or array of indices (`number[]`), revealed after **Close poll**. |
| `id` | Optional stable identifier used to reconnect results after reload (defaults to `question`; required if two slides ask the exact same question). |

### Optional components

The navigation bar **Linux Lab** panel already includes group selection and broadcast
controls, so most decks need only `<LabPoll>`. Two optional slide components are also
available (visible only in the instructor's browser, hidden in PDF/print and student builds):

- `<LabGroup />` — standalone group selector on a slide (shared across slides and all polls).
- `<LabBroadcast />` — in-slide broadcast controls (same panel as the navigation bar button).

See [`example.md`](https://github.com/oriolrius/linux-lab/blob/main/slidev-addon/example.md)
for a complete sample deck.

### Migrating from `slidev-component-poll`

Props are drop-in compatible: rename `<Poll` to `<LabPoll` and add `slidev-addon-linux-lab`
to `addons`. Legacy props (`displayResults`, `showResults`, `controlled`, `editable`,
`publicQuiz`, etc.) are safely accepted and ignored. Both addons can coexist in one deck.

## How it works

1. The Vite dev plugin (`setup/vite-plugins.ts`, `apply: 'serve'`) mounts `/__linuxlab/*`
   inside the local Slidev server and talks to the backoffice's `/api/deck/*` endpoints using
   `X-Deck-Token`.
2. The backoffice pushes broadcasts, slide/click updates and polls to students over their
   existing control WebSocket (`/api/student/control/ws`).
3. Student labs frame live builds at `/api/student/slides/{id}/?linuxlab=follow` inside a
   sandboxed same-origin iframe (`COEP: credentialless`, `CSP: frame-ancestors 'self'`) and
   communicate via same-origin `postMessage` (`target: 'linuxlab'`).
4. Polls deduplicate voters via a per-poll 32-byte random `HMAC-SHA256(secret, email)` in a
   `WITHOUT ROWID` table; closing the poll deletes both the secret and all participant rows,
   leaving only option totals.

## Good to know

- **Late joiners:** students who open Linux Lab while slides are live or a poll is open
  receive them immediately upon connecting.
- **One open poll per deck:** launching a new poll automatically closes any previous open
  poll from the same deck.
- **One vote per student:** answers cannot be changed once submitted.
- **Small groups:** with only one or two respondents, aggregate totals alone can trivially
  reveal what was answered.
- **Static exports / PDF:** outside `slidev` dev mode, `<LabPoll>` renders static questions
  and answers cleanly with no live controls or badges.
- **Static build scope:** broadcast slides are the output of `slidev build` — server-only dev
  features or files outside the deck directory will not work in the student copy.
- **Control link security:** do not expose the local Slidev port via a raw TCP port forward
  (which makes remote connections look like `127.0.0.1` without proxy headers).
- **Cache folder:** the chosen group, live broadcast ID and control key are saved in
  `node_modules/.cache/slidev-addon-linux-lab/`. Delete that folder to generate a new control
  link.

## Develop and release

```sh
node --test test/*.test.ts
```

To release a new version: bump `version` in `package.json`, commit, and push the tag
`slidev-addon-v<version>`. `.github/workflows/slidev-addon.yml` runs the test suite and
publishes to npmjs.com via OIDC trusted publishing with SLSA provenance (no npm token stored).

Server and lab counterparts in `oriolrius/linux-lab`:
[`backoffice/polls.go`](https://github.com/oriolrius/linux-lab/blob/main/backoffice/polls.go),
[`backoffice/slides.go`](https://github.com/oriolrius/linux-lab/blob/main/backoffice/slides.go),
[`backoffice/presentations.go`](https://github.com/oriolrius/linux-lab/blob/main/backoffice/presentations.go),
[`web/src/components/Poll.tsx`](https://github.com/oriolrius/linux-lab/blob/main/web/src/components/Poll.tsx) and
[`web/src/components/Slides.tsx`](https://github.com/oriolrius/linux-lab/blob/main/web/src/components/Slides.tsx).

MIT License. A project of [Oriol Rius](https://oriolrius.me).
