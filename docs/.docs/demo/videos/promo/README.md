<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 Oriol Rius -->

# promo: the promotional video

The film in the hero of the home page: 102 s, 1920x1080 at 30 fps, 16 scenes, one
caption in the picture per scene (it starts muted), one narration line per scene.
`storyboard.json` is the source (scenes, narration, captions, clips with their crops,
layout, palette, motion, music); `storyboard.md` is the same for people, with the claim
sources.

It does not use the take and the assembler of the other videos. All footage comes from
the finished videos in `../../../public/media/` (fetched, see `docs/.docs/media.sha256`),
so the demo stack is not needed.

| File | Job |
| --- | --- |
| `voice.mjs` | One line per scene with the NARRATOR of `../../voice/voices.json`, then the speech-to-text check (`../../voice/tts.mjs`, `check.mjs`). `voices.json` here: a seed for a line that the check flags. |
| `timeline.mjs` | Scene times from the real voice lengths, the place and size of each clip card, the marks; writes `timeline.json`, `promo.vtt` and `promo.chapters.json`. |
| `clips.mjs` | Cuts each clip (exact frames, crop, lanczos scale to its card) to JPEG frames, then OCR of every frame for names that must not appear (`ocr-report.json`): the stack's internals, and the regular expressions of `LLDEMO_FORBIDDEN` (`../../README.md`, Environment). |
| `scenes.html`, `scenes.css`, `scenes.js` | The frame page: SVG and HTML drawn from the frame number only. |
| `render.mjs` | Headless Chromium screenshots of every frame, straight into ffmpeg (`video/picture.mp4`); `--png` for single frames. |
| `music.py` | The synthesised music bed (no samples). |
| `mix.mjs` | Voice, ducked music, -16 LUFS, the final H.264 file under `--max-mb`, the poster; `--publish` copies to the docs. |
| `stt.mjs` | Speech-to-text of the final mix, one slice per line. |

## Make it again

The big files go to `/var/tmp/linuxlab-demo/promo/`. Other sessions share VoiceStudio and
the browser rig: `voice.mjs` and `stt.mjs` take `/var/tmp/linuxlab-demo/voicestudio.lock`
themselves; run `render.mjs` under the stack lock.

```sh
# Node 24 on the PATH
cd docs/.docs/demo/videos/promo
node voice.mjs                     # 16 WAV + check (about 5 minutes)
node timeline.mjs                  # timing, layout, VTT, chapters
node clips.mjs                     # clip frames + OCR (about 5 minutes)
flock /var/tmp/linuxlab-demo/stack.lock node render.mjs --workers 6   # about 6 minutes
node mix.mjs --max-mb 24           # music, mix, final/promo.{mp4,jpg}
node stt.mjs                       # WER of the final mix
node mix.mjs --max-mb 24 --publish # or copy final/* to ../../../public/media/ (mode 644)
```

A text change of a scene needs every step. A change of the frame page needs `render.mjs`
and `mix.mjs` only. `render.mjs` uses the Playwright of `../../slides` (its browser build
is installed; the one of `../../record` is newer than the installed browser).

## Choices where the storyboard could not be followed to the letter

- **Length**: 102 s, not 96 s. Seven lines are longer than their scene; the scenes grew
  (the voice keeps its speed).
- **Poster**: the last frame of the desktop scene (15.8 s), as the storyboard asks; the
  storyboard's 14.97 s moved with the new timing.
- **Cursor**: "an orange terminal cursor at the start of each diagram line" is drawn as a
  block before each diagram label, and after the wordmark.
- **Tab rail**: a lighter navy (`#22246e`) with three dots, so that it is seen on the navy
  background. The navy shadow is drawn, but navy on navy hardly shows.
- **p11**: "a box marked School storage" is a storage cylinder (the symbol for a store).
- **p13**: the disk moves the whole arrow (36 frames), not at most 96 px in 15 frames.
- **p16**: the end card holds to the last frame and the sound fades. There is no cut to
  plain navy, because every scene shows its caption on its last frame.
- **Chapters**: the storyboard has none; five are chosen here.
