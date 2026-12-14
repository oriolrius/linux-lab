<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 Oriol Rius -->

# Slides and frame assets of the demo video

This folder makes two sets of 1920x1080 PNG files from the script of a video
(`../videos/<slug>/script.json`). The look, the band and the frame are the same for
all videos:

- the slides (scenes of kind `slide`);
- the frame assets of the recorded scenes (kinds `console`, `backoffice` and
  `split`): the footer bands, the split-view frame and the plates.

They have the look of the documentation site in dark mode, which is the
oriolrius.me theme (`../../components/OriolriusTheme.vue`): the navy
surface, the orange rule on top and the short orange bar over each heading,
Ubuntu for the text, Yanone Kaffeesatz for the small labels, grid guides with
crosses, and the Linux Lab pixel mark. The title slide also carries the
oriolrius.me mark (`../../public/brand/`). Terminal text and commands use VictorMono, the font of
the lab's terminals.

| File | What it does |
| --- | --- |
| `build.mjs` | Makes the HTML of each slide step and each frame asset from the script. It also holds the frame geometry, and for the first video what its script does not say (the build steps of each slide, the code words of the task, the guide sections, the text of the sign-in plate). A new video says these in its script ("SLIDE FIELDS" in `build.mjs`: `slide.build`, `slide.style`, `slide.code`, `slide.taskBar`, `slide.note`, `slide.accent`, `slide.labels`, and the top-level `plates`). |
| `slides.css` | The styles. The colour values come from `OriolriusTheme.vue` (`:root.dark`). |
| `render.mjs` | Renders all pages with Playwright's Chromium at scale 1, checks the frame assets and writes `manifest.json`. |

## Render

```sh
cd docs/.docs/demo/slides
# Node 24 on the PATH
npm install                      # playwright-core 1.65.2, which uses Chromium 1255 in ~/.cache/ms-playwright
node render.mjs --video linux-lab-demo   # to /var/tmp/linuxlab-demo/linux-lab-demo/slides/
node render.mjs                  # the same (the default video)
node render.mjs --video SLUG OUT_DIR     # to another folder
node render.mjs --video SLUG OUT_DIR --check CHECK_DIR   # also each transparent asset on a dark and a light test picture
```

The fonts are local files only: Ubuntu and Yanone Kaffeesatz from
`../../public/fonts/oriolrius/` and VictorMono from `../../public/fonts/`. The render serves them from a fake
origin, blocks all other requests, and stops when a font did not load. It
prints a warning when text does not fit its box, or leaves its area: the
safe area of a slide (120 px left and right, 90 px top and bottom), or the
part of the frame that the asset owns.

The render reads each frame asset back and stops when it draws outside its
region (alpha must be 0 there) or is not fully opaque where it must be.

## The frame of a recorded scene

The recording fills the capture area pixel for pixel. The band under it
carries the production graphics.

| Part | Rectangle |
| --- | --- |
| Capture area | x 0, y 0, 1920 x 1008 |
| Band | x 0, y 1008, 1920 x 72 |
| Chapter (left part of the band) | x 0 to 700; text starts at x 32 |
| Time-lapse note (centre of the band) | x 700 to 1220 |
| Whose screen (right part of the band) | x 1400 to 1920; text ends at x 1888 |

The band is a strip of the slide surface with a hairline on top. Its text
is 28 px or more, so that it reads when the video is 750 px wide.

## Output

All frame assets go on the frame at 0,0. Outside its region, each one is
fully transparent.

- `<sceneId>.<step>.png`: one picture for each build step of a slide. Step 0
  is the slide as it appears; each later step adds one element, and the
  elements that are already visible do not move.
- `band-<sceneId>.png`: the band of a recorded scene, opaque over y 1008 to
  1079: the pixel mark and the chapter title.
- `band-who-lena.png`, `band-who-daniel.png`: whose screen is shown (name,
  role, accent bar). Put it on top of the band. Only for the characters
  (`STUDENT`, `TEACHER`) that the script has.
- `band-timelapse.png`: the time-lapse note. Put it on top of the band while
  a shortened wait plays.
- `split-frame.png` (only when the script has both `STUDENT` and `TEACHER`): the split view. Two label rows (y 0 to 47 and y 504 to
  551) and two holes (x 0, y 48 and x 0, y 552, each 1920 x 456). Put Lena's
  recording in hole `a` and Daniel's in hole `b`, under the frame.
- `plate-<key>.png`: an opaque plate for the capture area. The first video has
  `plate-signin.png`: it replaces the school's sign-in page in s03 while Lena
  says her first line. A script adds plates in `plates`.
- `manifest.json`: for each slide, its steps (`file`, `revealAtLine`: the
  index of the narrator line at which the step appears; `at: "end"` when it
  appears as that line ends). `frame` gives the capture area, the band and
  the background colour as rendered. `recorded` gives the band of each
  recorded scene, the two who labels, the time-lapse note, the split frame
  with its holes `{ x, y, w, h }`, and the plates.

A change of the script text changes the pictures at the next render. A new
slide scene of the first video needs its build steps in `LEGACY_BUILDS`
(`build.mjs`); in another video, `slide.build` in its script (without it, the
slide shows everything from its first line). A new recorded scene gets its
band from its `chapter`.
