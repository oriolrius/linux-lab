#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Make a synthetic test fixture for assemble.mjs: voice lines for every line
// of the script, a slides folder (real slide pictures by symbolic link, plus
// stand-ins for the recorded-scene pictures that do not exist yet), a master
// recording with burnt-in time code and a machine-readable frame barcode, and
// a marks file that uses every mark type.
//
// usage: node make-fixture.mjs [--script FILE] [--slides DIR] [--samples DIR] [--out DIR]

import { mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync, rmSync, readdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { run, pool, wavInfo } from './lib/common.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const o = parseArgs({
  options: {
    script: { type: 'string', default: resolve(here, '../videos/linux-lab-demo/script.json') },
    slides: { type: 'string', default: '/var/tmp/linuxlab-demo/linux-lab-demo/slides' },
    samples: { type: 'string', default: '/var/tmp/linuxlab-demo/voice-samples' },
    out: { type: 'string', default: '/var/tmp/linuxlab-demo/assemble-test/fixture' },
    // Make stand-ins even when the real recorded-scene pictures exist.
    'stand-ins': { type: 'boolean', default: false },
    // Skip the master recording (for a quick look at the other parts).
    'no-master': { type: 'boolean', default: false },
  },
}).values;

const FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf';
const FPS = 30;
// Lines whose WAV is a 1 kHz tone (sync test), one near the start, one near the end.
const TONES = ['s03-join-the-workshop.0', 's11-replay-the-session.3', 's13-try-one-workshop.2'];
// Barcode: bit k of the master frame number is a white box at x = 40 + 100k, y = 560, 90x60,
// in each source's own coordinates.
const BAR = { bits: 14, x0: 40, pitch: 100, y: 560, w: 90, h: 60 };

const script = JSON.parse(readFileSync(o.script, 'utf8'));
const out = resolve(o.out);
rmSync(out, { recursive: true, force: true });
for (const d of ['voice', 'slides', 'recording']) mkdirSync(join(out, d), { recursive: true });
const ff = (args) => run('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', '-y', ...args]);

// ---- Voice
const sample = { NARRATOR: 'narrator.wav', TEACHER: 'teacher.wav', STUDENT: 'student.wav' };
const lines = [];
script.scenes.forEach((sc) => sc.lines.forEach((l, i) => lines.push({ id: `${sc.id}.${i}`, scene: sc.id, speaker: l.speaker, text: l.text, words: l.text.split(/\s+/).length })));
console.log(`voice: ${lines.length} lines`);
const vman = { lines: {} };
await pool(lines, 12, async (L, n) => {
  const secs = Math.round(0.4 * L.words * 1000) / 1000;
  const file = `${L.id}.wav`;
  const dst = join(out, 'voice', file);
  if (TONES.includes(L.id)) {
    await ff(['-f', 'lavfi', '-i', `sine=f=1000:sample_rate=48000:d=${secs}`, '-af', 'volume=4', '-ac', '1', '-c:a', 'pcm_s16le', dst]);
  } else {
    // Loop the speaker's sample from a different offset for each line.
    const off = (n * 0.7) % 3;
    await ff(['-stream_loop', '-1', '-i', join(o.samples, sample[L.speaker]), '-ss', String(off), '-t', String(secs), '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', dst]);
  }
  const info = wavInfo(dst);
  L.seconds = info.seconds;
  vman.lines[L.id] = { id: L.id, speaker: L.speaker, file, seconds: Math.round(info.seconds * 1000) / 1000, text: L.text, tone: TONES.includes(L.id) || undefined };
});
writeFileSync(join(out, 'voice', 'manifest.json'), JSON.stringify(vman, null, 2) + '\n');
const dur = Object.fromEntries(lines.map((L) => [L.id, L.seconds]));

// ---- Slides
const real = JSON.parse(readFileSync(join(o.slides, 'manifest.json'), 'utf8'));
const sdir = join(out, 'slides');
const link = (f) => {
  const src = join(o.slides, f);
  const dst = join(sdir, f);
  if (existsSync(src) && !existsSync(dst)) symlinkSync(src, dst);
  return existsSync(dst);
};
for (const steps of Object.values(real.slides ?? {})) for (const st of steps) link(st.file);
const recScenes = script.scenes.filter((s) => s.kind !== 'slide');
const frame = real.frame ?? { capture: { x: 0, y: 0, w: 1920, h: 1008 }, band: { x: 0, y: 1008, w: 1920, h: 72 }, background: '#0a0a0a' };
const recorded = (!o['stand-ins'] && real.recorded) || {
  bands: Object.fromEntries(recScenes.map((s) => [s.id, `band-${s.id}.png`])),
  who: { student: 'band-who-lena.png', instructor: 'band-who-daniel.png' },
  timelapse: 'band-timelapse.png',
  split: { file: 'split-frame.png', holes: { a: { x: 0, y: 48, w: 1920, h: 456 }, b: { x: 0, y: 552, w: 1920, h: 456 } } },
  plates: { signin: 'plate-signin.png' },
};
const txt = (t, x, y, size, color = 'white') => `drawtext=fontfile=${FONT}:text='${t}':x=${x}:y=${y}:fontsize=${size}:fontcolor=${color}`;
const png = async (file, chain) => {
  if (!o['stand-ins'] && link(file)) return 'real';
  await ff(['-f', 'lavfi', '-i', 'color=c=black@0.0:s=1920x1080,format=rgba', '-vf', chain.join(','), '-frames:v', '1', '-pix_fmt', 'rgba', join(sdir, file)]);
  return 'stand-in';
};
const made = {};
const bandBar = 'drawbox=x=0:y=1008:w=1920:h=72:color=0x151652@1:t=fill:replace=1';
for (const s of recScenes) made[recorded.bands[s.id]] = await png(recorded.bands[s.id], [bandBar, txt(s.chapter.replace(/[’']/g, ''), 40, 1028, 34)]);
made[recorded.who.student] = await png(recorded.who.student, ['drawbox=x=1480:y=1016:w=420:h=56:color=0xff6600@1:t=fill:replace=1', txt('Lena - student', 1500, 1028, 32)]);
made[recorded.who.instructor] = await png(recorded.who.instructor, ['drawbox=x=1480:y=1016:w=420:h=56:color=0x2e8b57@1:t=fill:replace=1', txt('Daniel - instructor', 1500, 1028, 32)]);
made[recorded.timelapse] = await png(recorded.timelapse, ['drawbox=x=1000:y=1016:w=440:h=56:color=0xffd700@1:t=fill:replace=1', txt('TIME-LAPSE', 1030, 1026, 36, 'black')]);
made[recorded.split.file] = await png(recorded.split.file, [
  'drawbox=x=0:y=0:w=1920:h=48:color=0x151652@1:t=fill:replace=1',
  'drawbox=x=0:y=504:w=1920:h=48:color=0x151652@1:t=fill:replace=1',
  txt('A - Lena', 20, 8, 30),
  txt('B - Daniel', 20, 512, 30),
]);
for (const [k, f] of Object.entries(recorded.plates)) made[f] = await png(f, ['drawbox=x=0:y=0:w=1920:h=1008:color=0x3c3c78@1:t=fill:replace=1', txt(`PLATE ${k}`, 600, 450, 120)]);
writeFileSync(join(sdir, 'manifest.json'), JSON.stringify({ ...real, frame, recorded }, null, 2) + '\n');
console.log('slides:', Object.entries(made).map(([f, k]) => `${f}=${k}`).join(' '));

// ---- Marks
const marks = [];
let t = 4.0;
const GAP = 0.6;
const r = (x) => Math.round(x * 1000) / 1000;
const say = (id) => {
  marks.push({ t: r(t), type: 'line', id });
  t = r(t + dur[id] + GAP);
};
const sources = { student: { x: 0, y: 0, w: 1920, h: 1008 }, instructor: { x: 1920, y: 0, w: 1920, h: 1008 } };
// A time with 3 decimals, 0.3 or 0.7 ms before a frame of the master. The marks of a real
// take have 3 decimals, so a scene can start between two frames.
const beforeFrame = (x) => {
  let k = Math.round(x * FPS) + 1;
  if (k % 3 === 0) k++;
  return Math.floor((k / FPS) * 1000) / 1000;
};
let tlMark = null;
let cutMark = null;
for (const sc of recScenes) {
  const ids = sc.lines.map((_, i) => `${sc.id}.${i}`);
  if (sc.id === 's09-publish-the-port') t = beforeFrame(t);
  const t0 = r(t);
  marks.push({ t: t0, type: 'scene', id: sc.id });
  const view = {
    's03-join-the-workshop': { layout: 'full', source: 'student' },
    's07-find-lenas-terminal': { layout: 'full', source: 'instructor', crop: { x: 0, y: 200, w: 1440, h: 756 } },
    's08-check-the-ports': {
      layout: 'split',
      a: { source: 'student', crop: { x: 0, y: 500, w: 1920, h: 456 } },
      b: { source: 'instructor', crop: { x: 0, y: 480, w: 1920, h: 456 } },
    },
    's09-publish-the-port': { layout: 'full', source: 'student' },
    's11-replay-the-session': { layout: 'full', source: 'instructor' },
  }[sc.id];
  if (view) marks.push({ t: r(t), type: 'view', ...view });
  t = r(t + 1.0);
  if (sc.id === 's03-join-the-workshop') {
    say(ids[0]);
    marks.push({ t: r(t), type: 'plate', plate: 'signin', dur: 1.8 });
    t = r(t + 2.2);
    ids.slice(1).forEach(say);
  } else if (sc.id === 's05-start-the-container') {
    say(ids[0]);
    say(ids[1]);
    const at2 = 0.3;
    const at3 = r(at2 + dur[ids[2]] + 0.5);
    const d = r(at3 + dur[ids[3]] + 0.6);
    tlMark = { t: r(t), type: 'timelapse', to: r(t + 40), dur: d, lines: [{ id: ids[2], at: at2 }, { id: ids[3], at: at3 }] };
    marks.push(tlMark);
    t = r(t + 40 + 0.5);
    say(ids[4]);
  } else if (sc.id === 's06-test-the-connection') {
    say(ids[0]);
    say(ids[1]);
    cutMark = { t: r(t), type: 'cut', to: r(t + 4.5) };
    marks.push(cutMark);
    t = r(t + 4.5 + 0.4);
    ids.slice(2).forEach(say);
  } else if (sc.id === 's09-publish-the-port') {
    // The scene starts between two frames. Its first line and a plate have the time of the scene mark.
    marks.push({ t: t0, type: 'line', id: ids[0] });
    marks.push({ t: t0, type: 'plate', plate: 'signin', dur: 1.2 });
    t = r(t0 + dur[ids[0]] + GAP);
    ids.slice(1).forEach(say);
  } else if (sc.id === 's10-open-the-page') {
    // A view change inside a scene, to a crop with another aspect ratio (pillarbox).
    say(ids[0]);
    marks.push({ t: r(t - 0.3), type: 'view', layout: 'full', source: 'student', crop: { x: 0, y: 100, w: 1440, h: 900 } });
    ids.slice(1).forEach(say);
  } else ids.forEach(say);
  t = r(t + 0.6);
}
marks.push({ t: r(t), type: 'end' });
const masterDur = Math.ceil(t + 3);
const markFile = { version: 1, recording: { file: 'master.mkv', fps: FPS, width: 3840, height: 1008 }, sources, marks };
writeFileSync(join(out, 'recording', 'marks.json'), JSON.stringify(markFile, null, 2) + '\n');
console.log(`marks: ${marks.length}, end at ${t.toFixed(3)} s, master ${masterDur} s`);

// ---- Master recording
function side(name, color) {
  const f = [`color=c=${color}:s=1920x1008:r=${FPS}:d=${masterDur}`, 'format=rgb24', 'drawgrid=w=1920:h=100:t=2:c=white@0.25'];
  for (let y = 100; y < 1008; y += 100) f.push(txt(`y=${y}`, 1760, y + 6, 26, 'white@0.7'));
  f.push(txt(name, 60, 40, 150));
  f.push(txt('%{pts\\:hms}', 60, 230, 130, 'yellow'));
  f.push(txt('f=%{n}', 60, 390, 110, 'yellow'));
  for (let k = 0; k < BAR.bits; k++) {
    const x = BAR.x0 + k * BAR.pitch;
    f.push(`drawbox=x=${x}:y=${BAR.y}:w=${BAR.w}:h=${BAR.h}:color=gray:t=3`);
    f.push(`drawbox=x=${x}:y=${BAR.y}:w=${BAR.w}:h=${BAR.h}:color=white:t=fill:enable='mod(floor(n/${2 ** k}),2)'`);
  }
  f.push(txt(`${name} source`, 60, 680, 60));
  // A second, smaller time code that every crop of the fixture shows.
  f.push(txt(`${name}  %{pts\\:hms}  f=%{n}`, 60, 800, 64, 'yellow'));
  return f.join(',');
}
if (!o['no-master']) {
console.log('master: encoding');
await ff([
  '-filter_complex',
  `${side('student', '0x1d3557')}[l];${side('instructor', '0x6a1b1b')}[r];[l][r]hstack=inputs=2,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[v]`,
  '-map', '[v]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '32', '-g', '60',
  '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
  join(out, 'recording', 'master.mkv'),
]);
}
writeFileSync(join(out, 'plan.json'), JSON.stringify({ tones: TONES, barcode: BAR, timelapse: tlMark, cut: cutMark, masterDuration: masterDur, colors: { student: [0x1d, 0x35, 0x57], instructor: [0x6a, 0x1b, 0x1b] } }, null, 2) + '\n');
const size = readdirSync(join(out, 'recording')).length;
console.log(`fixture ready in ${out} (${size} files in recording/)`);
