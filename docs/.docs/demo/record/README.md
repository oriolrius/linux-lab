<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 Oriol Rius -->

# record: the master take of a demo video

`take.mjs` records the recorded scenes of a video's script in one continuous take of
real browser windows: Lena's (the student), Daniel's (the instructor), Aina's (a second
student), or some of them. It acts
in time with the voice lines and writes the marks file that `../assemble/` reads. The
scenes of each video are in `../videos/<slug>/take.mjs`; the core they share is
`director.mjs`. For the first video (`linux-lab-demo`), scenes s03 to s11 run in both
windows, with four students online in the background.

Node 24 on the `PATH`, `playwright-core` (`npm install` here), the local stack
(`../stack/README.md`). The recorded windows are Google Chrome (`CHROME_BIN`, default
`/usr/bin/google-chrome`); the headless students use the newest Chromium of
`~/.cache/ms-playwright` (`CHROME_PATH`: another one). `../README.md` (Environment) lists
the other variables.

## Files

| File | Job |
| --- | --- |
| `take.mjs` | Starts the take of a video (`--video SLUG`): it loads `../videos/<slug>/take.mjs`. |
| `director.mjs` | The director's core: options, clock, marks, voice lines (`say`, `sayThen`), views and scenes, typing and prompt waits, the setup of the windows and the background students, the capture, the sync proof, `marks.json` and `take.json`. |
| `../videos/<slug>/take.mjs` | The scenes of one video. It calls `run()` of `director.mjs`. |
| `rig.mjs` | Xvfb displays, Chrome, the pointer, the capture. |
| `xflash.mjs` | A tiny X11 client: the sync flash (a magenta full-screen window). |
| `sync.mjs` | Finds the flashes in the master file. |
| `frames.mjs` | Takes the review frames from the draft video. |
| `lib.mjs` | Helpers for the product's pages (also for the headless students). |
| `prepare-class.mjs` | The class data of the backoffice tour, made through the product (`../stack/README.md`, Class data). |
| `verify-flow.mjs` | The whole flow headless, with times and screenshots. |
| `verify-capture.mjs` | W1: three rig windows, one capture, the sync proof, text recognition for forbidden words, contact sheets. |
| `verify-desktop.mjs` | W3: the live desktop through Kurento, the delay to the player, the viewers, the clip in object storage (`--clip`). |
| `verify-assistant.mjs` | W4: Codewhale's runs and the commands it types, `--talk` (from the backoffice), `--revoke` (and the cold boot), the usage. |
| `verify-tailnet.mjs` | W5: the machines on the tailnet, Daniel opens Lena's server by name, Aina is kept apart, the exit node. |
| `verify-catalogue.mjs` | W8: the launcher's folders, htop, the editor install, the Kubernetes tile. |
| `verify-load.mjs` | Five students and a 10-minute capture: the desktop delay, the relay, the assistant under load. |

## How the rig works

- One Xvfb display for each recorded window, `:91` (Lena), `:92` (Daniel) and `:93` (Aina),
  1920x1008x24 each. Each display has
  its own pointer and keyboard focus. Xvfb listens only on the abstract socket (WSLg
  mounts `/tmp/.X11-unix` read-only).
- Real Google Chrome on each display, headed, at scale 1.5: the window is 1920x1008 device
  px (1280x672 CSS px), with the normal tab strip and address bar. The page viewport is
  1280x585 CSS px. Each Chrome has a private `HOME` and profile in
  `/dev/shm/lldemo/chrome/<key>` (`lena`, `daniel`, `aina`, `lena2`: Lena's second
  clean profile for the session move), made fresh for each take unless `fresh: false`.
- What a take writes all the time is in RAM (`/dev/shm/lldemo`, `LLDEMO_SCRATCH`): the
  Chrome profiles of all students (with Lena's image pull) and the capture file, which
  moves to the output folder after the stop. On disk, an I/O stall of the host can last
  many seconds: the asciinema server then loses its streams and starts a second
  recording for each. `take.json` keeps the host's I/O stall time of the take
  (`ioStallS`, from `/proc/pressure/io`).
- HTTPS names: `https://lab.campus.example` (Lena on 4761, Aina on 4762: the same name in
  each one's Chrome, `LAB_PORTS`), `https://backoffice.campus.example` (4760),
  `https://docs.campus.example` (4763) and `ts.campus.example` (4764, the page's tailnet).
  The demo CA (`/var/tmp/linuxlab-demo/secrets/tls`, made by `../stack/up.sh`) is in the
  NSS database of each private `HOME`. `--host-resolver-rules` maps these names, lets
  through localhost and the public hosts of `PUBLIC_HOSTS` (Lena: the public docs site),
  and maps every other host name to `~NOTFOUND`. Chrome shows a bar for this flag; the rig
  closes it with a real click before the take.
- Daniel's Chrome sends the tailnet's names (`*.tn.campus.example`) to his tailnet client's
  proxy (127.0.0.1:4765) with a PAC rule; every other name goes direct.
- `--disable-features=WebRtcHideLocalIpsWithMdns`: in WSL, Chrome gathers no WebRTC
  candidate while it hides the local addresses behind mDNS names (the desktop stream).
- Playwright drives each Chrome over CDP (127.0.0.1:9341, 9342, 9343). The keyboard goes
  through CDP.
- The pointer is the real X pointer. `xdotool` moves it on an eased path (0.4 to 0.8 s)
  and clicks with real button events, so it works over iframes, dialogs and Chrome's
  native `<select>` popup. The cursor is our own theme (`/var/tmp/linuxlab-demo/rig/icons`,
  made with ImageMagick and `xcursorgen`): one arrow, about 30 device px tall, for every
  cursor name. Chrome reads it from the GTK settings of the private `HOME`.
- Chrome's own interface uses Noto Sans (a private fontconfig file). The fontconfig file
  also adds a copy of "Symbols Nerd Font", the last font of the backoffice player's font
  list, so the player draws the prompt's icons (Chrome does not take them from fontconfig's
  fallback).
- The brand of the page's deployment (in the takes: the first customer's) is hidden in
  both windows (`hideBrand` of `lib.mjs`: its CSS hides the logo, the photo and the fonts;
  `LLDEMO_BRAND_WORDS` are the words that it takes out of the tab title). The headless
  browsers never resolve the hosts of `LLDEMO_BLOCK_HOSTS` (the deployment's production
  hosts). On the lab page an init script removes the web app manifest link, so Chrome
  shows no "Install" chip.
- The background students (`background` of the video; the first video: Aina, Marc, Yuki,
  Omar) run headless (`lib.mjs` `launch`) on the plain localhost ports, online for the
  whole take, in mixed workshops. `launch` maps `ts.campus.example` to the stack and
  accepts the demo certificate, so their pages join the tailnet too.
- The `codewhale` tab opens a few seconds after the boot and takes the keyboard: wait for
  it before any typing. On a fresh profile with the exit node it comes only after the page
  installs Node.js (minutes), and Codewhale's terminal tools need Node.js: the assistant's
  scenes use a warmed profile (booted once before the take).
- One ffmpeg grabs the displays (`x11grab`, 30 fps, with the pointer) and writes them
  side by side, in the order of `windows`: `master.mkv`, 1920x1008 for each window,
  constant 30 fps, H.264 RGB lossless (`libx264rgb -qp 0 -preset ultrafast`, pixel
  format gbrp). The inputs keep their wall-clock timestamps; ffmpeg subtracts one common
  start time T0 and puts each on an exact 30 fps grid. So master time = wall time - T0,
  for every window.

## Sync proof

Two seconds after the capture starts, and after the `end` mark, the rig shows a magenta
window over each display for about 45 ms and logs the time (the window is raised before
each map: it was made before Chrome's windows). After the take, `sync.mjs`
finds the first magenta frame of each window. The offset (frame time - logged time) must
be within one frame at the start and at the end: ffmpeg puts each grab on the nearest
slot of the 30 fps grid, so an offset can be a little below 0. `take.json` keeps the
numbers.

## Make a take

```sh
cd docs/.docs/demo/record
V=linux-lab-demo; O=/var/tmp/linuxlab-demo/$V
node take.mjs --video $V --help   # the options and the recorded scenes (no stack needed)
node take.mjs --video $V          # reset the stack, fresh profiles, full take with capture
node take.mjs --video $V --rehearse --shots $O/rehearsal/shots \
  --out $O/rehearsal              # the same, without capture
node take.mjs --video $V --rehearse --keep-lena --from s08-check-the-ports --to s09-publish-the-port \
  --out $O/rehearsal              # earlier scenes run fast
```

`node take.mjs` without `--video` makes the first video (`linux-lab-demo`).

- `--rehearse`: no capture. `--from` and `--to` choose the scenes at the real pace; the
  scenes before `--from` run fast.
- `--keep-lena`: keep Lena's machine (no new pull of `nginx:alpine`). A clean-up command
  runs visibly in her tab. Use it only for rehearsals.
- `--shots DIR`: a picture of each window 1 s after each line starts.
- `--no-reset`: keep the backoffice's data (old recordings confuse scene s11).
- `--seed N`: the seed of the typing rhythm and the pointer paths (default 20261211).

Each take with a fresh Lena pulls `nginx:alpine` from Docker Hub once (anonymous pull
limit). The stack's data is reset at the start of each run.

## What a take writes

In `/var/tmp/linuxlab-demo/<slug>/recording/` (`--out`):

- `master.mkv`: the recording.
- `master.ffmpeg.log`: the ffmpeg log. The `fps` filters report dropped and duplicated
  frames for each window (one duplicate at the start is normal: it fills the first slot).
- `marks.json`: the marks (`../assemble/README.md`, "Recording and marks").
- `take.json`: the seed, the versions, the time of every step and line, measured facts
  (Start to prompt, the `docker run` wait, the split crops, the seek point), the sync proof
  and the capture statistics.

A rehearsal writes `rehearsal.json` (the same facts, and the marks on its own clock).

Then check with the assembly tool (`../assemble/README.md`): `--check`, then `--draft`.
`node frames.mjs --video <slug>` takes review frames from the draft
(`<slug>/video/<slug>.draft.mp4`; `--file` for another one): 1 s after each recorded
scene starts, the middle of each line, 0.5 s after each view change, each plate, the end
of each scene. They go into `/var/tmp/linuxlab-demo/<slug>/recording/frames/`, with
`index.json`.

Scene and view marks are put on a frame boundary, so each scene starts on that frame.
The sign-in plate has the time of the scene mark of s03: it covers the window from the
first frame of the scene until line 0 ends, so the browser's start page is not in the
video.

## The take of a new video

`../videos/<slug>/take.mjs` imports the core and gives one async function for each
recorded scene of its script (in script order; a missing one stops the take before the
setup):

```js
import * as L from "../../record/lib.mjs";
import * as R from "../../record/rig.mjs";
import { full, lena, lenaCmd, lineId, lp, run, say, sayThen, scene, until, voiceFree } from "../../record/director.mjs";

async function s01() {
	const id = "s01-open-the-lab";
	await until(voiceFree + 200);
	scene(id);                       // the scene mark
	full("student");                 // the view: Lena's window
	await sayThen(lineId(id, 0));    // a line, then the action
	await lenaCmd("ls");             // in Lena's terminal tab (setTty sets it)
}

await run({
	scenes: { "s01-open-the-lab": s01 },
	windows: ["student"],            // Lena's window only; ["instructor"] or both
	background: [{ name: "aina", practice: "Linux shell" }],   // headless students
});
```

`run()` options: `scenes`; `windows` (the recorded windows, left to right in the master:
`student`, `instructor`, `aina`; default the first two); `background` (default none; `CLASS` is the class of the first video);
`studentUrl` (Lena's first page, default a new tab); `startInstructor(dan, dp)` and
`startStudent(lena, lp)`, `startAina(aina, ap)` (the start of a window: by default
Daniel's Live overview scrolled to the table, and a new tab for a student); `adjustMarks(sorted)` (a change of the marks
before `marks.json` is written; the first video makes its s05 time-lapse there). The
helpers of the core: `say`, `sayThen`, `scene`, `setView`, `full`, `mark`, `step`,
`pause`, `until`, `typeText`, `promptAfter`, `lenaCmd`, `danCmd`, `shoot`,
`popupGeometry`, `textBox`, `splitCrops`, `scrollOverview`, `backgroundStudent` (the page of a background student), and the live state `lena`,
`dan`, `aina`, `lp`, `dp`, `ap`, `tty`, `FAST`, `voiceFree`, `take`, `marks`.

With one window, the master has only that source: a `view` mark can name only it. The
slides manifest of the video needs the band of each recorded scene and, for a `split`
view, the split frame (it exists only when the script has both `STUDENT` and `TEACHER`).

## Staging rules in the director

- Lines never overlap: a line starts at least its length + 0.42 s after the last one.
- A line that goes with an action starts 0.45 s before the action.
- After a command's output, at least 1 s before the next action.
- Typing: about 11.5 characters a second, seeded variation, a pause before Enter.

Rules of the first video:

- Scene s05: the wait plays in real time. A time-lapse is marked only when the wait is
  more than 8 s longer than lines 2 to 4 together.
- Scene s11: the seek point is the moment Lena starts to type `docker ps`, less 1 s,
  on the player's timeline (the recording's cast file with the player's idle time limit
  of 2 s).
