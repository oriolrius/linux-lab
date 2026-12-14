<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 Oriol Rius -->

# demo: the product demo videos of Linux Lab

The source of the videos of the docs. One folder for each video, `videos/<slug>/`. The
first one, `linux-lab-demo`, is the video on the Demo page (`docs/0.product/1.demo.md`):
a student serves a Hello world page with nginx in Docker, gets stuck, and her instructor
helps from the backoffice. Three synthetic voices, slides, and real recordings of the
lab and the backoffice.

The `script.json` of a video is its single source. Each tool reads it; none of them has
its own copy of the text. The big files are not in the repository: the tools write them
to `/var/tmp/linuxlab-demo/<slug>/`. Only the finished video, its captions, its chapters
and its poster go into `docs/.docs/public/media/` (the videos are fetched, see
`docs/.docs/media.sha256`). The docs image does not copy this folder (`docs/.dockerignore`),
and `../static/publish.sh` removes it from the published copy.

Every tool takes `--video <slug>` (default `linux-lab-demo`, so the short commands make
the first video).

| Folder | Job | Details |
| --- | --- | --- |
| `videos/<slug>/` | One video: `script.json` (the scenes, the slides, the screen actions and the voice lines; `page`: its docs page), `script.md` (the same text for people to read), `take.mjs` (the scenes of its take) and an optional `voices.json` (a seed or tempo for single lines). | |
| `tools/` | Makes `script.md`, the transcript of the docs page and the list of voice lines from `script.json`. `video.mjs` gives every tool the paths of a video. | |
| `voice/` | Makes one WAV for each line with the local VoiceStudio, and checks each one with speech-to-text. | `voice/README.md` |
| `slides/` | Draws the slides, the footer bands, the split frame and the plates. The look is shared. | `slides/README.md` |
| `stack/` | A local copy of the product with invented people and a plain look. It never contacts production. | `stack/README.md` |
| `record/` | Records the lab and/or the backoffice in real browser windows, in time with the voice lines. `director.mjs` is the shared core; each video's `take.mjs` has its scenes. | `record/README.md` |
| `assemble/` | Makes the video, the captions, the chapters and the poster from all of the above. | `assemble/README.md` |

## Make a video again

Node 24 for every step (on the `PATH`). Run `npm install` once in `slides/` and in
`record/`, and `pnpm install` once in `docs/`. The variables of the next section adapt the
steps to another machine or deployment; no step needs one. The stack's default images are
local builds (`stack/README.md`, What runs).

```sh
cd docs/.docs/demo
V=linux-lab-demo                             # the video: a folder in videos/
O=/var/tmp/linuxlab-demo/$V

# 1. The script. After a change of videos/$V/script.json:
node tools/screenplay.mjs --video $V         # videos/$V/script.md
node tools/transcript.mjs --video $V         # the transcript in its docs page ("page")
mkdir -p $O/voice
node tools/lines.mjs --video $V $O/voice/lines.json   # the voice lines

# 2. The voices (only changed lines are made again), then the check.
node voice/tts.mjs $O/voice/lines.json --video $V     # to $O/voice
node voice/check.mjs --video $V

# 3. The slides and the footer graphics.
(cd slides && node render.mjs --video $V)    # to $O/slides

# 4. The local product, then the take (about 6 minutes; it needs the voices of step 2).
stack/up.sh
(cd record && node take.mjs --video $V)      # to $O/recording

# 5. The video: check, draft, review, final.
node assemble/assemble.mjs --video $V --check
node assemble/assemble.mjs --video $V --draft          # to $O/video
(cd record && node frames.mjs --video $V)    # review frames from the draft
node assemble/assemble.mjs --video $V --out $O/final --max-mb 25

# 6. Into the docs (the .mp4 is not in git: docs/.docs/media.sha256).
cp $O/final/$V.{mp4,vtt,chapters.json,jpg} ../public/media/
stack/down.sh
```

A change of a voice line needs steps 1, 2, 4 and 5: the take follows the length of each
line. A change of a slide needs steps 3 and 5 only. Step 5 alone takes about two minutes.

## Environment

All the variables are optional. The first six are folders and files of the machine.
The others adapt the stack and the checks to a deployment: its images, its model gateway and
its brand. The values of the takes (the owner's registry, the gateway's model names, the
first customer's brand words, the production hosts) are private and not in the repository;
the defaults are local builds and examples. Set the variables in the shell (for a file of
`NAME=value` lines: `set -a; . <file>; set +a`) before `stack/up.sh` and the tools of
`voice/`, `record/` and `videos/promo/`.

| Variable | Default | Read by | What it is |
| --- | --- | --- | --- |
| `LLDEMO_WORK` | `/var/tmp/linuxlab-demo` | `tools/video.mjs`, `record/`, `videos/promo/` | the work folder: the big files of each video |
| `LLDEMO_SECRETS` | `/var/tmp/linuxlab-demo/secrets` | `stack/up.sh`, `down.sh`, `compose.yaml`, `record/rig.mjs`, `videos/backoffice-tour-2/snapshot.sh` | the stack's made secrets, the demo CA, the two gateway files |
| `LLDEMO_DATA` | `/var/tmp/linuxlab-demo/data` | `stack/up.sh`, `down.sh`, `compose.yaml`, `videos/backoffice-tour-2/snapshot.sh` | the stack's data (the backoffice's database, the desktop recordings) |
| `LLDEMO_SCRATCH` | `/dev/shm/lldemo` | `record/rig.mjs` | what a take writes all the time (in RAM) |
| `LLDEMO_PROFILES` | `$LLDEMO_WORK/profiles`; in a take `$LLDEMO_SCRATCH/profiles` | `record/lib.mjs`, `record/director.mjs` | the Chrome profiles of the headless personas |
| `LLDEMO_NERD_FONT` | `~/.local/share/fonts/NerdFontsSymbols/SymbolsNerdFont-Regular.ttf` | `record/rig.mjs` | the icon font of the recorded Chrome |
| `LLDEMO_WEB_IMAGE` | `lldemo/linux-lab-web:catalogue` | `stack/compose.yaml`, `stack/build-catalogue.sh` | the page image |
| `LLDEMO_WEB_REF` | `HEAD` | `stack/build-catalogue.sh` | the commit of the page image (the takes: the tag `console-v1.20.1`) |
| `LLDEMO_WISP_IMAGE` | `lldemo/linux-lab-wisp:local` | `stack/compose.yaml` | the Wisp image |
| `LLDEMO_BACKOFFICE_IMAGE` | `lldemo/linux-lab-backoffice:local` | `stack/compose.yaml`, `stack/compose.aws.yaml` | the backoffice image |
| `LLDEMO_BACKOFFICE_AWS_IMAGE` | the value of `LLDEMO_BACKOFFICE_IMAGE` | `stack/compose.aws.yaml` | the backoffice image of the stack with the cloud sandbox |
| `LLDEMO_DOCS_IMAGE` | `lldemo/linux-lab-docs:local` | `stack/compose.yaml` | the docs site image |
| `LLDEMO_LITELLM_IMAGE` | `ghcr.io/berriai/litellm:v1.108.12` | `stack/compose.yaml` | the image of the local LiteLLM |
| `LLDEMO_S3_BUCKET` | `lab-desktops` | `stack/compose.yaml`, `stack/up.sh`, `record/verify-desktop.mjs` | the bucket of the desktop clips |
| `LLDEMO_MODEL_1`, `LLDEMO_MODEL_2` | `example-fast`, `example-max` | `stack/compose.yaml` (for the backoffice and `stack/litellm.yaml`) | the two model names that your gateway knows |
| `LLDEMO_PAGE_REWRITES` | `[]` | `stack/compose.yaml` (for `stack/proxy.mjs`) | a JSON list of `["regular expression", "replacement"]`: text changes in a page that has a deployment's brand pack |
| `LLDEMO_BLOCK_HOSTS` | `*.lab.example.com,lab.example.com` | `record/lib.mjs` | host patterns that the headless browsers never resolve: the production hosts of the page's deployment |
| `LLDEMO_BRAND_WORDS` | none | `record/lib.mjs` | a comma list of words that `hideBrand` takes out of the tab title |
| `LLDEMO_FORBIDDEN` | an example in `verify-capture.mjs`, none in `clips.mjs` | `record/verify-capture.mjs`, `videos/promo/clips.mjs` | comma-separated regular expressions that no frame may show (the text check): a brand's names, real hosts, the makers of the models |
| `LLDEMO_VOICE_<SPEAKER>` | the profile in `voice/voices.json` | `voice/tts.mjs` | another VoiceStudio profile for a speaker (`LLDEMO_VOICE_NARRATOR`) |

`CHROME_PATH` (the headless Chromium) and `CHROME_BIN` (the recorded Chrome) are in
`record/README.md`. The two gateway files of `$LLDEMO_SECRETS` are in `stack/README.md`
(The assistant).

## Add a new video

1. **Folder**: `videos/<slug>/` (lower-case letters, digits and `-`). Use scene ids that
   are clear in the video (`s00-...`); the voice files and marks use them.
2. **Script**: `videos/<slug>/script.json`, the same form as `videos/linux-lab-demo/`:
   `title`, `subtitle`, `language`, `page`, `characters` (`NARRATOR`, `TEACHER`,
   `STUDENT`: only the ones it uses), `scenes`. Slides can say their own build steps and
   layout (`slide.build`, `slide.style` and the other fields in `slides/build.mjs`, "SLIDE
   FIELDS"); without `build`, a slide shows everything from its first line. Then
   `node tools/screenplay.mjs --video <slug>` writes `script.md`.
3. **Take**: `videos/<slug>/take.mjs` with one async function for each recorded scene. It
   imports `../../record/director.mjs` (and `lib.mjs`, `rig.mjs`) and ends with
   `await run({ scenes, windows, background })`: `windows` is `["student"]` (only Lena's
   window), `["instructor"]` (only Daniel's) or both; `background` lists the students that
   run headless (`CLASS` is the class of the first video). `record/README.md` has the
   details; `node record/take.mjs --video <slug> --help` lists the scenes without the stack.
4. **Voices**: the cast and the spellings in `voice/voices.json` are shared. A line that
   needs another seed goes in `videos/<slug>/voices.json` (`{ "lines": { "<id>": { "seed": N } } }`).
5. **Slides**, **take**, **assembly**: steps 2 to 5 above with `V=<slug>`. The output
   names are the slug (`<slug>.mp4`, `<slug>.vtt`, ...).
6. **Docs page**: a page with the two transcript markers (copy them from
   `docs/0.product/1.demo.md`), its path in `page`, then `node tools/transcript.mjs --video <slug>`,
   and the files of step 6 in `../public/media/`.

## Rules

- The stack and the take use invented people on the `.example` domain. They do not use
  real accounts or real student data, and they do not contact the production services.
- The video shows no name, logo or font of a customer. `hideBrand` in `record/lib.mjs`
  and `stack/proxy.mjs` give the product its plain look.
- What the screen shows is real: the lab and the backoffice run as released, at their
  real speed. A shortened wait needs a time-lapse mark, and then the band shows a label.
- The sign-in page of the school is not recorded. A plate covers the start of the first
  recorded scene in its place.
- The voices are voice designs of VoxCPM2, with no human reference. Do not use a voice
  profile that is a copy of a real person's voice.
- Send VoiceStudio one request at a time.

## The videos

- `linux-lab-demo`: 4 min 47 s, 1920x1080 at 30 fps, 14 chapters, 50 voice lines
  (2026-12-11). The take is 231.9 s of both windows; it has no time-lapse and no cut.
  `marks.json` of this take has one change made by hand: the sign-in plate starts with
  its scene (`videos/linux-lab-demo/take.mjs` now writes this itself).
- `backoffice-tour-1` "Teach a class": 6 min 27 s, 6 chapters, 57 voice lines (2026-12-12).
  Docs page `docs/0.product/2.backoffice-tour-1.md`.
- `backoffice-tour-2` "Run the service": 7 min 11 s, 6 chapters, 60 voice lines (2026-12-13).
  It needs real assistant use on two UTC days: `prepare-day1.mjs` and `snapshot.sh` on
  day 1, then the take after 00:00 UTC from the snapshot with `prepare-day2.mjs`. Docs
  page `docs/0.product/3.backoffice-tour-2.md`.
- `console-tour-1` "Your first session": 7 min 44 s, 6 chapters, 63 voice lines
  (2026-12-12). Docs page `docs/0.product/4.console-tour-1.md`.
- `console-tour-2` "Share, move and recover": 7 min 27 s, 8 chapters, 62 voice lines
  (2026-12-13). Docs page `docs/0.product/5.console-tour-2.md`.
- `promo`: the promotional video for the home page, 1 min 42 s, 5 chapters, 16 voice
  lines, 21 MB (2026-12-13). Vector frames rendered frame by frame with short clips of
  the other videos; it has its own tools (`videos/promo/README.md`), not the take and
  the assembler.

The four tours are 1920x1080 at 30 fps, made with `--max-mb 45`, on the stack with all
modules.
