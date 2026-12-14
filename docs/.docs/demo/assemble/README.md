<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 Oriol Rius -->

# assemble: make the demo video

`assemble.mjs` makes the product demo video from four inputs:

1. the script (`script.json`),
2. the slide pictures and their manifest,
3. one WAV file for each voice line,
4. one screen recording with a marks file.

It makes a 1920x1080, 30 fps MP4 with the voice track, WebVTT captions, a
chapter list, a poster picture and a `timeline.json` for review.

The tool is Node 24 (ES modules, built-in modules only) plus `ffmpeg` and
`ffprobe` 4.4.

## Command line

```sh
node assemble.mjs [--video SLUG] [--script FILE] [--slides DIR] [--voice DIR] [--recording DIR] [--out DIR] \
  [--name NAME] [--work DIR] [--max-mb 25] [--check] [--draft] [--only SCENE_ID] [--keep] [--jobs 6] [--verbose]
```

| Option | Meaning |
| --- | --- |
| `--video SLUG` | The video (default `linux-lab-demo`, or the folder of `--script` when it is `../videos/<slug>/script.json`). It gives the defaults of the five options below and of `--name`. |
| `--script FILE` | The script. Default `../videos/<slug>/script.json`. |
| `--slides DIR` | The folder with the slide pictures and `manifest.json`. Default `/var/tmp/linuxlab-demo/<slug>/slides`. |
| `--voice DIR` | The folder with the voice WAV files and `manifest.json`. Default `<slug>/voice`. |
| `--recording DIR` | The folder with the master recording and `marks.json`. Default `<slug>/recording`. |
| `--out DIR` | The output folder. Default `<slug>/video`. |
| `--name NAME` | The name of the output files. Default the slug. |
| `--work DIR` | The folder for work files. Default: `<out>/work`. |
| `--max-mb N` | The largest MP4 size in MB (default 25). When the file is larger, the tool encodes again with CRF +2, up to CRF 29. |
| `--check` | Validate all inputs, print the timeline and the warnings. Make no video. |
| `--draft` | A fast review version: 960x540, preset `fast`. The names get `.draft` (`<slug>.draft.mp4`). |
| `--only SCENE_ID` | Only this scene, video and sound (`<slug>.SCENE_ID.mp4`). |
| `--keep` | Keep the work files. The tool deletes them after a successful run. |
| `--jobs N` | The number of scenes that render at the same time (default 6). |
| `--verbose` | Print each ffmpeg command. |

Exit codes: 0 success, 1 input errors (all errors are printed, each names its
scene, line or mark), 2 render failure (the work files stay for a look).

Example for the real run:

```sh
node docs/.docs/demo/assemble/assemble.mjs --video linux-lab-demo --check
```

Remove `--check` to make the video (in `/var/tmp/linuxlab-demo/linux-lab-demo/video`).
The long form with all paths still works:

```sh
D=docs/.docs/demo O=/var/tmp/linuxlab-demo/linux-lab-demo
node $D/assemble/assemble.mjs --script $D/videos/linux-lab-demo/script.json \
  --slides $O/slides --voice $O/voice --recording $O/recording --out $O/video --check
```

## Inputs

### Script

`scenes[]` in output order. Each scene has `id`, `chapter`, `kind` (`slide`,
or a recorded kind: `console`, `backoffice`, `split`), an optional `hold`
(seconds, for a slide scene without lines) and `lines[]`. Each line has
`speaker` (`NARRATOR`, `TEACHER`, `STUDENT`) and `text` (the caption text).
The tool does not use other fields.

The id of a voice line is `<sceneId>.<index in scene.lines>`, for example
`s03-join-the-workshop.0`.

Caption names: `characters.TEACHER.name`, `characters.STUDENT.name`, and
"Narrator" for the narrator.

### Slides

`manifest.json` in the slides folder:

```json
{
  "slides": {
    "s12-what-the-class-gets": [
      { "file": "s12-what-the-class-gets.0.png", "revealAtLine": 0 },
      { "file": "s12-what-the-class-gets.1.png", "revealAtLine": 1 },
      { "file": "s12-what-the-class-gets.2.png", "revealAtLine": 1, "at": "end" }
    ]
  },
  "frame": {
    "capture": { "x": 0, "y": 0, "w": 1920, "h": 1008 },
    "band": { "x": 0, "y": 1008, "w": 1920, "h": 72 },
    "background": "#0a0a0a"
  },
  "recorded": {
    "bands": { "s03-join-the-workshop": "band-s03-join-the-workshop.png" },
    "who": { "student": "band-who-lena.png", "instructor": "band-who-daniel.png" },
    "timelapse": "band-timelapse.png",
    "split": { "file": "split-frame.png",
               "holes": { "a": { "x": 0, "y": 48, "w": 1920, "h": 456 },
                          "b": { "x": 0, "y": 552, "w": 1920, "h": 456 } } },
    "plates": { "signin": "plate-signin.png" }
  }
}
```

- `slides[sceneId]` gives the steps of a slide scene. Step 0 shows from the
  scene start. A later step is fully visible 0.15 s before line
  `revealAtLine` starts. With `"at": "end"`, it starts to appear when that
  line ends. Each step cross-fades in over 0.25 s.
- Every picture is a 1920x1080 PNG. The pictures in `recorded` are RGBA and go
  on the frame at 0,0 (the position is part of the picture).
- `recorded.bands` needs one picture for each recorded scene. `who` has one
  picture for each source name of the marks file.

### Voice

`manifest.json` in the voice folder, and one WAV file for each line (48 kHz,
mono, 16-bit PCM; other formats are converted, with a warning):

```json
{ "lines": { "s03-join-the-workshop.0": { "id": "s03-join-the-workshop.0", "speaker": "STUDENT",
  "file": "s03-join-the-workshop.0.wav", "seconds": 4.12 } } }
```

The tool ignores other fields. The WAV file gives the true duration. When it
differs from `seconds` by more than 0.05 s, the tool gives a warning.

### Recording and marks

The recording folder has one master video file and `marks.json`. The master
holds the browser windows side by side for the whole take. Every time `t` is
in seconds on the timeline of the master file (0 = its first frame).

```json
{
  "version": 1,
  "recording": { "file": "master.mkv", "fps": 30, "width": 3840, "height": 1008 },
  "sources": {
    "student":    { "x": 0,    "y": 0, "w": 1920, "h": 1008 },
    "instructor": { "x": 1920, "y": 0, "w": 1920, "h": 1008 }
  },
  "marks": [
    { "t": 5.20, "type": "scene", "id": "s03-join-the-workshop" },
    { "t": 5.20, "type": "view", "layout": "full", "source": "student" },
    { "t": 5.70, "type": "line", "id": "s03-join-the-workshop.0" },
    { "t": 7.90, "type": "plate", "plate": "signin", "dur": 1.8 },
    { "t": 61.0, "type": "timelapse", "to": 131.0, "dur": 17.4,
      "lines": [ { "id": "s05-start-the-container.2", "at": 0.3 },
                 { "id": "s05-start-the-container.3", "at": 5.6 } ] },
    { "t": 150.0, "type": "view", "layout": "full", "source": "instructor",
      "crop": { "x": 0, "y": 200, "w": 1440, "h": 756 } },
    { "t": 170.0, "type": "view", "layout": "split",
      "a": { "source": "student",    "crop": { "x": 0, "y": 500, "w": 1920, "h": 456 } },
      "b": { "source": "instructor", "crop": { "x": 0, "y": 480, "w": 1920, "h": 456 } } },
    { "t": 200.0, "type": "cut", "to": 204.5 },
    { "t": 300.0, "type": "end" }
  ]
}
```

`recording`:

- `file`: the master file name in the recording folder (any container and
  codec that ffmpeg reads; MKV with H.264 is good).
- `width`, `height`: must be the size of the file.
- `fps`: the frame rate. 30 is best. With another rate or a variable rate,
  the tool picks the nearest frame for each output frame.
- `matrix` (optional): `"bt709"` or `"bt601"`, only for a YUV file without a
  colour tag. A tagged file needs nothing. Without tag and without `matrix`,
  the tool uses BT.709 and gives a warning.

`sources`: a name and a rectangle in the master for each browser window.

`marks`: the order in the list does not matter; the tool sorts by `t`.

| Type | Fields | Meaning |
| --- | --- | --- |
| `scene` | `id` | A recorded scene starts. It ends at the next `scene` mark or at `end`. Recorded scenes come in script order. The tool does not use material before the first `scene` mark or after `end`. |
| `view` | `layout`, ... | What the capture area shows from `t` until the next `view` mark. A view stays across scene marks. Every recorded scene needs a view at or before its start. |
| `view` `full` | `source`, optional `crop` | One source. `crop` is in the coordinates of that source (default: the whole source). It is fitted into the capture area: same aspect ratio, centred, the rest is background colour. When the size is the same as the capture area, the pixels are copied without scaling. |
| `view` `split` | `a`, `b`: each `{ source, crop }` | Crop `a` goes into hole `a` and crop `b` into hole `b` of the split frame (same fit rule), with the background colour below and the split frame picture on top. |
| `line` | `id` | The WAV file of that line starts at `t`. |
| `plate` | `plate`, `dur` | From `t`, for `dur` seconds of output, the plate picture (a key of `recorded.plates`) covers the capture area. It fades in and out in 0.15 s. A plate that starts with its scene (`t` of the scene mark) has no fade-in, and a plate that runs to the end of its scene has no fade-out: there the fade or the cut of the scene applies. The recording continues below it. |
| `timelapse` | `to`, `dur`, `lines` | The recording from `t` to `to` plays in `dur` seconds of output (speed = (to - t) / dur, at least 1; frames are dropped, not blended). Each entry of `lines` starts `at` seconds of output time after the start of the time-lapse. The time-lapse note is on the band while it plays. |
| `cut` | `to` | The recording from `t` to `to` is dropped (a jump cut). |
| `end` | | The end of the last recorded scene. Exactly one. |

Rules (`--check` finds each one and names the mark or line):

- Each line of a recorded scene is either in one `line` mark or in the `lines`
  of one time-lapse, never in both or twice. The mark is inside the scene of
  the line.
- A `line` mark is not inside a time-lapse or a cut (from `t` up to `to`).
- A `view` mark is not inside a time-lapse. A `plate` mark is not inside a cut.
- A time-lapse or a cut stays inside one scene, and they do not overlap.
- Lines do not overlap in the output by more than 0.02 s.
- Each `view` names a known source, and each crop is inside its source.
- Each `plate` names a key of `recorded.plates`.
- No time is beyond the end of the master file.

A scene starts on the frame of the master nearest to its mark. A `line` or `plate`
mark that is less than one frame before the first frame of its part of the scene
(the time of the scene mark itself, or the end of a cut) goes to that frame.

## The output frame

- Slide scene: the slide picture, full frame.
- Recorded scene: the capture area (1920x1008 at the top) shows the current
  view. On top, at 0,0, in this order: the plate when active; the band of
  the scene, for the whole scene; `who.student` or `who.instructor` when the
  view is `full` with that source (nothing for `split`); the time-lapse note
  during a time-lapse.
- Scene changes: when one or both sides of a boundary are slide scenes, the
  first scene fades to the background colour in 0.2 s and the next one fades
  in from it in 0.2 s. Scene lengths do not change. The video also fades in
  at its start and out at its end. Between two recorded scenes and at view
  changes: hard cuts.

## Timing

All constants are in `C` in `lib/common.mjs`.

| Constant | Value | Meaning |
| --- | --- | --- |
| `slideLead` | 0.6 s | Slide scene: time before the first line. |
| `slideGap` | 0.45 s | Slide scene: time between lines. |
| `slideTail` | 0.9 s | Slide scene: time after the last line. |
| `hold` | from the script | A slide scene without lines. |
| `revealBefore` | 0.15 s | A slide step is fully visible this long before its line. |
| `stepCrossFade` | 0.25 s | Cross-fade from one slide step to the next. |
| `sceneFade` | 0.2 s | Fade to and from the background at slide scene boundaries. |
| `plateFade` | 0.15 s | Plate fade in and out. |
| `lineFade` | 5 ms | Fade in and out of each voice line. |

A recorded scene lasts as long as its part of the master, without the cuts,
with each time-lapse at its `dur`. Scene lengths are whole frames.

## Sound

- Each line starts at its output time (the output time of its mark, or the
  slide timing).
- Each speaker gets one gain, so that all of that speaker's lines together
  measure -16 LUFS integrated. Then the whole track gets one gain to -16 LUFS
  integrated. When that gain would put the true peak above -2.0 dBTP, a
  true-peak limiter (4x oversampled, ceiling -2.2 dBTP) works on the peaks.
- The mono voice goes on both channels. AAC-LC, 48 kHz, 160 kb/s.
- The tool prints the loudness and true peak of the final file.

## Outputs

In `--out` (the names start with the slug, here `linux-lab-demo`):

- `linux-lab-demo.mp4`: H.264 High, yuv420p (BT.709, limited range,
  tagged), 1920x1080, constant 30 fps, a keyframe at each chapter start and
  at least every 2 s, `+faststart`; AAC-LC stereo. CRF 21, preset `slow`;
  with `--max-mb`, CRF +2 up to 29.
- `linux-lab-demo.vtt`: captions with voice tags (`<v Lena>`). At most 2
  rows of 42 characters in a cue. A longer line is split into several cues at
  sentence, then clause, then word boundaries; the times are in proportion to
  the characters. A cue ends 0.2 s after its audio, but never after the next
  cue starts.
- `linux-lab-demo.chapters.json`: `{ "duration", "chapters": [ { "id",
  "title", "start" } ] }`, one chapter for each scene.
- `linux-lab-demo.jpg`: the poster, 1280x720, from the first step of the
  first slide scene.
- `timeline.json`: all computed times (output seconds): scenes, video
  segments (source times, crop, speed), band items, plates, lines, fades,
  cues, the measured output (size, CRF, loudness) and the warnings.

## How it works

1. Read and validate the inputs. Compute the timeline in frames.
2. Render each scene to an intermediate H.264 file (CRF 12) with one ffmpeg
   filter graph: compose in RGB, scale with lanczos, convert once to
   yuv420p BT.709 limited range. Six scenes render at the same time.
3. Build the voice track in Node (each line at its sample offset), measure
   and set the loudness with ffmpeg `ebur128`.
4. Join the scenes (concat demuxer) and encode the final file with the sound.

The work folder needs about 0.5 GB for a 6-minute video.

## Limits

- A 5-minute test video renders in about 3.5 minutes on 24 cores: about
  1.5 minutes for the scenes, then about 40 s for each final encode. Each
  CRF step for `--max-mb` adds one final encode. `--draft` takes about
  1.5 minutes.
- In a time-lapse, each output frame shows the source frame nearest to its
  ideal time (within half a step of the speed).
- The final AAC bit rate is 160 kb/s at the most; silence costs less, so the
  average is lower.

## Test

```sh
# Node 24 on the PATH
node make-fixture.mjs            # fixture in /var/tmp/linuxlab-demo/assemble-test/fixture
node test.mjs                    # render it and measure it
node test.mjs --clean            # the same, then delete the outputs
```

`make-fixture.mjs` makes:

- a voice WAV for every line of the script (0.4 s for each word, from the
  three samples in `/var/tmp/linuxlab-demo/voice-samples`); three lines are a
  1 kHz tone for the sync test;
- a slides folder: links to the real slide pictures, and stand-ins for the
  recorded-scene pictures that do not exist (`--stand-ins` makes stand-ins
  for all of them);
- a master recording, 3840x1008, 30 fps: blue "student" on the left, red
  "instructor" on the right, a large time code, and a barcode of the frame
  number that the test reads;
- a marks file for all recorded scenes, with every mark type.

`test.mjs` renders the video and checks the streams, the frames (barcode and
source at chosen times), overlays, slide steps, fades, the background colour,
audio/video sync with the tone lines, loudness, captions, chapters, the
poster, and `--check` against broken copies of the fixture. It writes
`/var/tmp/linuxlab-demo/assemble-test/test-report.json` and saves the checked
frames as PNG in `<out>/frames`.
