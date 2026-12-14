#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Assemble the product demo video from a script, slide pictures, voice lines
// and one screen recording with a marks file. See README.md.

import { mkdirSync, writeFileSync, rmSync, statSync, existsSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { cpus } from 'node:os';
import { parseArgs } from 'node:util';
import { C, r3, fmtTime, log, setVerbose, pool, ffprobeJson } from './lib/common.mjs';
import { buildTimeline, sceneTable } from './lib/timeline.mjs';
import { renderScene, encodeFinal, poster } from './lib/render.mjs';
import { buildVoice, measure } from './lib/audio.mjs';
import { buildCues, toVtt } from './lib/captions.mjs';
import { VIDEOS, video } from '../tools/video.mjs';

const USAGE = `usage: node assemble.mjs [--video SLUG] [--script FILE] [--slides DIR] [--voice DIR] [--recording DIR] [--out DIR]
         [--name NAME] [--work DIR] [--max-mb 25] [--check] [--draft] [--only SCENE_ID] [--keep] [--jobs N] [--verbose]
  --video SLUG gives the defaults (SLUG default linux-lab-demo): videos/SLUG/script.json and
  /var/tmp/linuxlab-demo/SLUG/{slides,voice,recording,video}; NAME (the output file names) is SLUG`;

function die(msg, code = 1) {
  console.error(msg);
  process.exit(code);
}

let o;
try {
  o = parseArgs({
    options: {
      video: { type: 'string' },
      name: { type: 'string' },
      script: { type: 'string' },
      slides: { type: 'string' },
      voice: { type: 'string' },
      recording: { type: 'string' },
      out: { type: 'string' },
      work: { type: 'string' },
      'max-mb': { type: 'string', default: String(C.maxMb) },
      check: { type: 'boolean', default: false },
      draft: { type: 'boolean', default: false },
      only: { type: 'string' },
      keep: { type: 'boolean', default: false },
      jobs: { type: 'string', default: '6' },
      verbose: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  }).values;
} catch (e) {
  die(`${e.message}\n${USAGE}`);
}
if (o.help) {
  log(USAGE);
  process.exit(0);
}
// The defaults of the video. Without --video, the video of the script's folder
// (videos/<slug>/script.json), else the first video.
const scriptDir = o.script ? dirname(resolve(o.script)) : null;
const slug = o.video ?? (scriptDir && dirname(scriptDir) === VIDEOS ? basename(scriptDir) : 'linux-lab-demo');
const V = video(slug);
o.script ??= V.scriptFile;
o.slides ??= V.slides;
o.voice ??= V.voice;
o.recording ??= V.recording;
o.out ??= V.video;
const NAME = o.name ?? slug;
const maxMb = Number(o['max-mb']);
if (!(maxMb > 0)) die(`--max-mb must be a number above 0, not "${o['max-mb']}"`);
setVerbose(o.verbose);

const t0 = Date.now();
const secs = () => ((Date.now() - t0) / 1000).toFixed(1);

const { errors, warnings, timeline: tl, internal } = await buildTimeline({
  script: o.script,
  slides: o.slides,
  voice: o.voice,
  recording: o.recording,
});

for (const w of warnings) console.error(`warning: ${w}`);
if (errors.length) {
  for (const e of errors) console.error(`error: ${e}`);
  die(`\n${errors.length} error(s), ${warnings.length} warning(s). No video made.`);
}

log(sceneTable(tl));
log(`total ${fmtTime(tl.duration)} (${tl.duration.toFixed(3)} s, ${tl.frames} frames), ${tl.lines.length} lines, ${warnings.length} warning(s)`);
if (o.check) {
  log('check: inputs are valid');
  process.exit(0);
}

// ---- Render
const draft = o.draft;
const outDir = resolve(o.out);
const work = resolve(o.work ?? join(outDir, 'work'));
mkdirSync(outDir, { recursive: true });
mkdirSync(work, { recursive: true });
const sfx = draft ? '.draft' : '';
let scenes = internal.scenes;
let base = NAME;
if (o.only) {
  scenes = scenes.filter((s) => s.id === o.only);
  if (!scenes.length) die(`--only: no scene "${o.only}" in the script`);
  base = `${NAME}.${o.only}`;
}
const name = (ext) => join(outDir, `${base}${sfx}${ext}`);
const jobs = Math.max(1, Number(o.jobs) || 6);
const threads = Math.max(2, Math.floor(cpus().length / jobs));
const ctx = { work, draft, bg: internal.background, recording: internal.recording, slidesDir: tl.inputs.slides, threads };

const lateWarnings = [];
const onWarn = (m) => {
  lateWarnings.push(m);
  console.error(`warning: ${m}`);
};

try {
  log(`\nrendering ${scenes.length} scene(s), ${jobs} at a time${draft ? ' (draft)' : ''}`);
  const files = await pool(scenes, jobs, async (S) => {
    const t = Date.now();
    const f = await renderScene(S, ctx);
    log(`  ${S.id}: ${S.frames} frames in ${((Date.now() - t) / 1000).toFixed(1)} s`);
    return { file: f, frames: S.frames };
  });
  const frames = scenes.reduce((a, s) => a + s.frames, 0);
  const offset = scenes[0].startFrame / C.fps;
  const totalSamples = Math.round((frames / C.fps) * C.audioRate);

  log(`voice track (${secs()} s)`);
  const ids = new Set(scenes.flatMap((s) => s.lines));
  const vlines = internal.lines.filter((L) => ids.has(L.id) && L.start !== undefined).map((L) => ({ ...L, start: L.start - offset }));
  const voice = await buildVoice(vlines, totalSamples, work, onWarn);
  for (const [sp, r] of Object.entries(voice.report.speakers)) log(`  ${sp}: ${r.lines} lines, ${r.measuredLufs} LUFS, gain ${r.gainDb} dB`);
  const keyTimes = scenes.map((s) => (s.startFrame - scenes[0].startFrame) / C.fps);

  let crf = draft ? C.draftCrf : C.crf;
  const mp4 = name('.mp4');
  let size;
  for (;;) {
    log(`encoding ${mp4} at CRF ${crf} (${secs()} s)`);
    size = await encodeFinal({ files, frames, voiceWav: voice.wav, out: mp4, crf, draft, keyTimes, work, threads: cpus().length });
    const mb = size / 1e6;
    log(`  ${mb.toFixed(2)} MB`);
    if (mb <= maxMb) break;
    if (crf + C.crfStep > C.maxCrf) {
      onWarn(`the video is ${mb.toFixed(2)} MB at CRF ${crf}, above --max-mb ${maxMb}; CRF ${C.maxCrf} is the limit`);
      break;
    }
    crf += C.crfStep;
  }

  // Probe and measure the result.
  const pj = await ffprobeJson(mp4);
  const vs = pj.streams.find((s) => s.codec_type === 'video');
  const as = pj.streams.find((s) => s.codec_type === 'audio');
  const loud = await measure(mp4);
  const result = {
    file: mp4,
    bytes: size,
    mb: +(size / 1e6).toFixed(2),
    crf,
    video: { codec: vs.codec_name, profile: vs.profile, pixFmt: vs.pix_fmt, width: vs.width, height: vs.height, fps: vs.r_frame_rate, frames: +vs.nb_frames, duration: +vs.duration },
    audio: { codec: as.codec_name, profile: as.profile, rate: +as.sample_rate, channels: as.channels, bitrate: +as.bit_rate, duration: +as.duration },
    loudness: { integratedLufs: loud.I, truePeakDbtp: loud.TP },
    voice: voice.report,
  };

  // Captions, chapters, poster, timeline.
  const sel = new Set(scenes.map((s) => s.id));
  const capLines = tl.lines.filter((L) => sel.has(L.scene)).map((L) => ({ ...L, start: L.start - offset, end: L.end - offset }));
  const cues = buildCues(capLines);
  if (!o.only) {
    writeFileSync(name('.vtt'), toVtt(cues));
    writeFileSync(
      name('.chapters.json'),
      JSON.stringify({ duration: r3(frames / C.fps), chapters: tl.scenes.map((s) => ({ id: s.id, title: s.chapter, start: r3(s.start) })) }, null, 2) + '\n',
    );
    const first = internal.scenes.find((s) => s.kind === 'slide');
    if (first) await poster(first.steps[0].file, name('.jpg'));
  }
  tl.warnings = [...warnings, ...lateWarnings];
  tl.cues = cues.map((c) => ({ ...c, start: r3(c.start), end: r3(c.end) }));
  tl.output = result;
  writeFileSync(join(outDir, `timeline${o.only ? `.${o.only}` : ''}${sfx}.json`), JSON.stringify(tl, null, 2) + '\n');

  log(`\ndone in ${secs()} s`);
  log(`  video  ${mp4}`);
  log(`         ${result.mb} MB at CRF ${crf}; ${result.video.width}x${result.video.height} ${result.video.fps} fps, ${result.video.frames} frames, video ${result.video.duration.toFixed(3)} s, audio ${result.audio.duration.toFixed(3)} s`);
  log(`  sound  ${loud.I} LUFS integrated, true peak ${loud.TP} dBTP (limiter ${voice.report.track.limiter ? 'on' : 'off'})`);
  if (!o.only) log(`  also   ${name('.vtt')} (${cues.length} cues), ${name('.chapters.json')}, ${name('.jpg')}`);
  log(`  review ${join(outDir, `timeline${o.only ? `.${o.only}` : ''}${sfx}.json`)}`);
  if (tl.warnings.length) log(`  ${tl.warnings.length} warning(s), see above`);
  if (!o.keep) rmSync(work, { recursive: true, force: true });
  else log(`  work files kept in ${work}`);
} catch (e) {
  console.error(`\nerror: ${e.message}`);
  console.error(`work files kept in ${work}`);
  process.exit(2);
}
