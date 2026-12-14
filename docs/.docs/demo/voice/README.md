<!--
SPDX-License-Identifier: GPL-2.0-or-later
Copyright (C) 2026 Oriol Rius
-->

# Voices of the demo video

Three English voices for the 5-minute product demo, made by the local
VoiceStudio service (`http://127.0.0.1:3900`, a systemd user unit on the
recording machine). `tts.mjs` turns a list of lines into one WAV file per
line. `voices.json` holds the cast and the pronunciation spellings; all videos
share it. A video's own `../videos/<slug>/voices.json` can give single lines of
that video another seed or tempo.

## The cast

All three voices use the engine **VoxCPM2** (OpenBMB), 48 kHz mono output.
None of them is the voice of a real person: the references are synthetic
(VoxCPM2 "voice design" from a text description).

| Role | Profile (`voices.json`) | Character | Design seed |
| --- | --- | --- | --- |
| NARRATOR | `linuxlab-narrator` | calm, clear adult woman | 20261024 |
| TEACHER (Daniel) | `linuxlab-teacher` | warm adult man, about 40 | 4101 |
| STUDENT (Lena) | `linuxlab-student` | young woman, about 20 | 4202 |

Request for every line: `POST /v1/audio/speech`, `model: voxcpm2`,
`voice: <profile>`, `language: en`, `response_format: wav`, `num_step: 32`,
the seed of the voice, no `speed` (VoxCPM2 ignores it: tested, the file is
bit-identical). With the same text, voice and seed the file is bit-identical
on every run.

The profiles are names in one VoiceStudio: make your own with these names, or
give a speaker another profile with `LLDEMO_VOICE_<SPEAKER>` in the environment
(for example `LLDEMO_VOICE_NARRATOR`). The owner's narrator profile has another
name, which is not in the repository.

How the new voices were made (to make them again): VoxCPM2 designs a voice
when the request has `description` and no reference. The description below
and the reference sentence gave a clean clip. The clip and its transcript
(as Whisper heard it) were saved as a clone profile with `POST /profiles`
(`kind=clone`, `ref_audio`, `ref_text`, `seed`). The profile keeps the voice
identical for every later line. Reference clips are in
`/var/tmp/linuxlab-demo/design/`.

- Daniel: "adult man, around forty, warm and friendly teacher voice,
  medium-low pitch, clear neutral American accent, speaking slowly and
  calmly with a relaxed, unhurried pace", seed 4101.
- Lena: "young woman, around twenty, curious and friendly student voice,
  bright, higher pitch, clear neutral American accent, natural unhurried
  pace", seed 4202. The reference sentence says "Lina" in the transcript
  because that is what the model said; do not put a name in a reference.
- Narrator: a design with the same method gave a voice at 214 Hz, too close
  to the student (250 Hz). An earlier design with the same method is at
  177 Hz, so it is the narrator (seed 20261024).

## Licences (checked 2026-12-11)

| Part | Licence | Where it is written |
| --- | --- | --- |
| VoxCPM2 model | Apache-2.0, "free for commercial use" | model card `README.md` (lines 33, 66, 226) of `openbmb/VoxCPM2`, in VoiceStudio's model cache |
| VoiceStudio (the application) | AGPL-3.0-only; commercial use of the application is free | `LICENSE-NOTICE.md` of VoiceStudio |
| OmniVoice weights (not used) | CC-BY-NC, non-commercial, plus Boson Higgs Audio 2 and Meta Llama terms for its tokenizer | `LICENSE-NOTICE.md`, `backend/config/model_licenses.json` |
| Voices of this cast | synthetic, no human reference | this file |

Caveat. VoiceStudio's own licence registry
(`backend/config/model_licenses.json`, `GET /models/licenses/details/openbmb%2FVoxCPM2`)
says for VoxCPM2: licence `apache-2.0`, but `commercial_use: false`,
`review_status: unreviewed`, "licence identifier is upstream model-card
metadata, not verified permission". It is a "not reviewed yet" flag, not a
prohibition (`LICENSE-NOTICE.md` says so). Nobody did a legal review of the
model's training data or of the output. The model card is the only evidence.
Do not use a profile that is a clone of a real person's voice (no permission) and
do not use OmniVoice for this video.

## Measured (2026-12-11, three test lines)

Speech rate is words divided by the time from the first to the last sample
above -45 dBFS. "Raw" is the engine output; "final" is with the `tempo` of
`voices.json` (0.8, a slower file from ffmpeg `atempo`, same pitch).

| Voice | Mean F0 (median) | Raw wpm | Final wpm | Loudness raw / final | ASR text |
| --- | --- | --- | --- | --- | --- |
| NARRATOR | 190 Hz (177) | 201 | 161 | -16.5 / -16.3 LUFS | exact |
| TEACHER | 118 Hz (114) | 213 | 170 | -18.9 / -18.7 LUFS | exact |
| STUDENT | 258 Hz (246) | 231 | 185 | -16.6 / -16.7 LUFS | exact ("8080" for "eighty eighty") |

- The pitch differs clearly: 114, 177 and 246 Hz (median F0, Praat).
- The speed differs: 161, 170 and 185 wpm, so the student sounds quicker.
- ASR is the service's `POST /v1/audio/transcriptions` (faster-whisper
  large-v3): all three lines come back word for word, raw and final.
- Peak is -2.0 dBFS (the service peak-normalizes). Loudness differs by up to
  2.4 LU between voices: normalize in the final mix (see below).
- The raw pace of VoxCPM2 is fast (about 200 wpm or more; a teaching video
  wants 140 to 170). Neither `speed` nor `duration` in the request has an
  effect. That is why `voices.json` sets `tempo: 0.8`. Set `tempo: 1` for the
  raw voice. Every line takes about 10 to 20 s of GPU time.

## Pronunciation

Tested with a phoneme recognizer (`wav2vec2-xlsr-53-espeak-cv-ft`, CPU) and
Whisper on short lines of each term.

| Written | Heard | Spelling to use |
| --- | --- | --- |
| `nginx` | "engine x" (`ɛndʒənɛks`) | write `nginx`, nothing to fix |
| `localhost` | "local host" (`loʊkʊlhoʊst`) | `localhost` |
| `Docker` | "docker" (`dɑːkɚ`) | `Docker` |
| `curl` | "curl" (`kɚl`) | `curl` |
| `sudo` | "soo-doh" (`suːdoʊ`) | `sudo` (it is not "soo-doo"; write `sue doo` if you want that) |
| `Debian` | "deb-ee-an" (`dɛbiːən`) | `Debian` |
| `8080` | "eight thousand eighty" | **write `eighty eighty`**; `voices.json` does it (rule `8080`) |
| `eighty eighty` | "eighty eighty" (`teɪɾiːeɪɾi`) | correct |

Add a rule to `pronunciation` in `voices.json` when a word is read badly:
`{ "from": "8080", "to": "eighty eighty" }` (whole word, case sensitive; add
`"ci": true` to ignore case). The manifest keeps the original text and the
spoken text. Other numbers, IP addresses and file names were not tested: spell
them out in the script (older pipeline: `S S H dash capital V`, `hello dot
pie`).

## How to run

```sh
# Node 24 on the PATH
O=/var/tmp/linuxlab-demo/linux-lab-demo
node docs/.docs/demo/voice/tts.mjs $O/voice/lines.json --video linux-lab-demo   # to $O/voice
node docs/.docs/demo/voice/check.mjs --video linux-lab-demo                     # checks $O/voice
```

`--video SLUG` (default `linux-lab-demo`) chooses the video: its line overrides
(`../videos/<slug>/voices.json`) and the default output folder
`/var/tmp/linuxlab-demo/<slug>/voice`. `check.mjs` also takes a folder in place
of `--video`.

`lines.json` is a list `[ { "id": "n01", "speaker": "NARRATOR", "text": "..." } ]`
(`speaker`: `NARRATOR`, `TEACHER` or `STUDENT`; `id`: letters, digits, `_ . -`).

Output in the `--out` folder (default: the video's voice folder): `<id>.wav` per line (48 kHz mono, 16 bit) and
`manifest.json` with, for each line, the file, `seconds`, `sampleRate`,
`words`, `tempo`, the profile, the spoken text and a `hash` of the request
(text, voice, parameters, tempo). A line whose hash did not change is not sent
again; `--force` sends every line, `--dry-run` shows what would be sent.
Other options: `--voices FILE`, `--manifest FILE`, `--url URL`.

Rules the tool follows:

- It sends ONE request at a time and waits for the answer. A lock file
  (`<out>/.tts.lock`) stops a second run. Two requests at once deadlock
  VoiceStudio (503 after 300 s) or give 429.
- A failed request is tried again after 10 s, then after 30 s (twice as long
  after 429 or 503). After 3 failures it stops with a message, keeps the
  finished lines in the manifest, and the same command continues later.
- If VoiceStudio is stuck: restart its service (`systemctl --user restart
  <unit>`), wait about 15 s, run the command again.
- The first request after a start loads the model and can take 1 to 3 minutes.
  The first transcription also loads its model.

## Mix and loudness

The mix chain works at 48 kHz, compresses the
voice gently (`acompressor=threshold=-20dB:ratio=2.5:attack=6:release=140`),
measures EBU R128 loudness (`ebur128`), applies the gain to reach **-16 LUFS**
and limits (`alimiter=limit=0.89`). It
also cuts silence below -45 dBFS at the edges of each line and sets the
timeline from the measured duration, which `manifest.json` gives.
