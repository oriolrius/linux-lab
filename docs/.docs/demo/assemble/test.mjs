#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// End-to-end test of assemble.mjs on the fixture of make-fixture.mjs.
// It renders the video, then measures it: container and streams, frames
// (barcode of the master frame number, source colour, overlays, slide steps,
// fades, background), audio/video sync with tone lines, loudness, captions,
// chapters, poster, and --check against broken copies of the fixture.
//
// usage: node test.mjs [--fixture DIR] [--out DIR] [--skip-render] [--clean]

import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, symlinkSync, existsSync, openSync, readSync, closeSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { run, ffprobeJson } from './lib/common.mjs';
import { measure } from './lib/audio.mjs';
import { buildTimeline } from './lib/timeline.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const o = parseArgs({
  options: {
    fixture: { type: 'string', default: '/var/tmp/linuxlab-demo/assemble-test/fixture' },
    out: { type: 'string', default: '/var/tmp/linuxlab-demo/assemble-test/out' },
    script: { type: 'string', default: resolve(here, '../videos/linux-lab-demo/script.json') },
    'skip-render': { type: 'boolean', default: false },
    clean: { type: 'boolean', default: false },
  },
}).values;
const FIX = resolve(o.fixture);
const OUT = resolve(o.out);
const BROKEN = join(dirname(OUT), 'broken');
const SHOTS = join(OUT, 'frames');
mkdirSync(SHOTS, { recursive: true });
const FPS = 30;
const W = 1920;
const H = 1080;

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  -- ${detail}` : ''}`);
}

const toolArgs = (dirs = {}) => [
  join(here, 'assemble.mjs'),
  '--script', o.script,
  '--slides', dirs.slides ?? join(FIX, 'slides'),
  '--voice', dirs.voice ?? join(FIX, 'voice'),
  '--recording', dirs.recording ?? join(FIX, 'recording'),
];

// ---- 1. Render
let renderSeconds = null;
if (!o['skip-render']) {
  console.log('rendering the full video ...');
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [...toolArgs(), '--out', OUT], { stdio: 'inherit' });
  renderSeconds = (Date.now() - t0) / 1000;
  check('full render exits 0', r.status === 0, `exit ${r.status}, ${renderSeconds.toFixed(1)} s`);
  if (r.status !== 0) process.exit(1);
}
const MP4 = join(OUT, 'linux-lab-demo.mp4');
const tl = JSON.parse(readFileSync(join(OUT, 'timeline.json'), 'utf8'));
const plan = JSON.parse(readFileSync(join(FIX, 'plan.json'), 'utf8'));
const BAR = plan.barcode;

// ---- 2. Container and streams
const pj = await ffprobeJson(MP4);
const vs = pj.streams.find((s) => s.codec_type === 'video');
const as = pj.streams.find((s) => s.codec_type === 'audio');
check('container is MP4', /mp4/.test(pj.format.format_name), pj.format.format_name);
check('video H.264 High yuv420p 1920x1080', vs.codec_name === 'h264' && vs.profile === 'High' && vs.pix_fmt === 'yuv420p' && vs.width === W && vs.height === H, `${vs.codec_name} ${vs.profile} ${vs.pix_fmt} ${vs.width}x${vs.height}`);
check('video tagged BT.709 limited range', vs.color_space === 'bt709' && vs.color_transfer === 'bt709' && vs.color_primaries === 'bt709' && vs.color_range === 'tv', `${vs.color_space}/${vs.color_transfer}/${vs.color_primaries}/${vs.color_range}`);
check('constant 30 fps', vs.r_frame_rate === '30/1' && vs.avg_frame_rate === '30/1', `r=${vs.r_frame_rate} avg=${vs.avg_frame_rate}`);
check('frame count equals the timeline', +vs.nb_frames === tl.frames, `${vs.nb_frames} vs ${tl.frames}`);
const vd = +vs.duration;
const ad = +as.duration;
check('video duration = timeline within 1 frame', Math.abs(vd - tl.duration) <= 1 / FPS + 1e-6, `video ${vd.toFixed(3)} s, timeline ${tl.duration.toFixed(3)} s`);
check('audio duration = timeline within 1 frame', Math.abs(ad - tl.duration) <= 1 / FPS + 1e-6, `audio ${ad.toFixed(3)} s`);
check('audio AAC-LC 48 kHz stereo ~160 kb/s', as.codec_name === 'aac' && as.profile === 'LC' && +as.sample_rate === 48000 && as.channels === 2 && +as.bit_rate <= 165000 && +as.bit_rate > 96000, `${as.codec_name} ${as.profile} ${as.sample_rate} ${as.channels}ch, average ${as.bit_rate} b/s at -b:a 160k (silence costs less)`);

// faststart: moov before mdat.
{
  const fd = openSync(MP4, 'r');
  const size = statSync(MP4).size;
  const order = [];
  let p = 0;
  const b = Buffer.alloc(16);
  while (p < size && order.length < 10) {
    readSync(fd, b, 0, 16, p);
    let len = b.readUInt32BE(0);
    const type = b.toString('ascii', 4, 8);
    if (len === 1) len = Number(b.readBigUInt64BE(8));
    order.push(type);
    if (len < 8) break;
    p += len;
  }
  closeSync(fd);
  check('faststart (moov before mdat)', order.indexOf('moov') >= 0 && order.indexOf('moov') < order.indexOf('mdat'), order.join(','));
}

// Keyframes.
{
  const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v', '-skip_frame', 'nokey', '-show_entries', 'frame=best_effort_timestamp_time', '-of', 'csv=p=0', MP4]);
  const keys = stdout.split('\n').filter(Boolean).map(Number);
  let gap = 0;
  for (let i = 1; i < keys.length; i++) gap = Math.max(gap, keys[i] - keys[i - 1]);
  gap = Math.max(gap, tl.duration - keys[keys.length - 1]);
  check('a keyframe at least every 2 s', gap <= 2.0 + 1e-3, `${keys.length} keyframes, largest gap ${gap.toFixed(3)} s`);
  const missing = tl.scenes.filter((s) => !keys.some((k) => Math.abs(k - s.start) < 0.5 / FPS));
  check('a keyframe at every chapter start', missing.length === 0, missing.map((s) => s.id).join(', '));
}

// ---- 3. Frames
// Seek: a coarse input seek 3 s early, then an exact -ss after -i.
function seek(t) {
  const pre = Math.max(0, t - 3);
  return { pre: ['-ss', pre.toFixed(6)], post: ['-ss', (t - pre).toFixed(6)] };
}
const rgbCache = new Map();
async function frame(k, shot) {
  if (rgbCache.has(k) && !shot) return rgbCache.get(k);
  const sk = seek(Math.max(0, (k - 0.3) / FPS));
  const { stdout } = await run('ffmpeg', ['-v', 'error', '-nostdin', ...sk.pre, '-i', MP4, ...sk.post, '-frames:v', '1', '-vf', 'scale=in_color_matrix=bt709:in_range=tv:flags=bicubic+accurate_rnd+full_chroma_int,format=rgb24', '-f', 'rawvideo', '-'], { stdoutBuffer: true });
  if (stdout.length !== W * H * 3) throw new Error(`frame ${k}: got ${stdout.length} bytes`);
  rgbCache.set(k, stdout);
  if (shot) await run('ffmpeg', ['-v', 'error', '-y', '-nostdin', ...sk.pre, '-i', MP4, ...sk.post, '-frames:v', '1', '-vf', 'scale=960:-1', join(SHOTS, `${shot}.png`)]);
  return stdout;
}
async function yuvAt(k, pts) {
  const sk = seek(Math.max(0, (k - 0.3) / FPS));
  const { stdout } = await run('ffmpeg', ['-v', 'error', '-nostdin', ...sk.pre, '-i', MP4, ...sk.post, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-'], { stdoutBuffer: true });
  return pts.map(([x, y]) => [stdout[y * W + x], stdout[W * H + (y >> 1) * (W / 2) + (x >> 1)], stdout[W * H * 1.25 + (y >> 1) * (W / 2) + (x >> 1)]]);
}
const pngCache = new Map();
async function pngRGBA(file) {
  if (!pngCache.has(file)) {
    const { stdout } = await run('ffmpeg', ['-v', 'error', '-nostdin', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { stdoutBuffer: true });
    pngCache.set(file, stdout);
  }
  return pngCache.get(file);
}
function px(buf, x, y, r = 2) {
  const s = [0, 0, 0];
  let n = 0;
  for (let j = -r; j <= r; j++)
    for (let i = -r; i <= r; i++) {
      const xx = Math.min(W - 1, Math.max(0, Math.round(x) + i));
      const yy = Math.min(H - 1, Math.max(0, Math.round(y) + j));
      const o2 = (yy * W + xx) * 3;
      s[0] += buf[o2];
      s[1] += buf[o2 + 1];
      s[2] += buf[o2 + 2];
      n++;
    }
  return s.map((v) => v / n);
}
function where(k) {
  const sc = tl.scenes.find((s) => k >= s.startFrame && k < s.startFrame + s.frames);
  const seg = sc?.segments?.find((g) => k - sc.startFrame >= g.outFrame && k - sc.startFrame < g.outFrame + g.frames);
  return { sc, seg };
}
// Map a point in source coordinates to the frame through a view part.
function mapPt(part, sx, sy) {
  return [part.place.x + ((sx - part.crop.x) * part.place.w) / part.crop.w, part.place.y + ((sy - part.crop.y) * part.place.h) / part.crop.h];
}
function readPart(buf, part) {
  let n = 0;
  for (let b = 0; b < BAR.bits; b++) {
    const [x, y] = mapPt(part, BAR.x0 + b * BAR.pitch + BAR.w / 2, BAR.y + BAR.h / 2);
    const [r, g, bl] = px(buf, x, y, 3);
    if ((r + g + bl) / 3 > 150) n |= 1 << b;
  }
  const c = px(buf, ...mapPt(part, 1400, 750), 3);
  const d = (ref) => Math.hypot(c[0] - ref[0], c[1] - ref[1], c[2] - ref[2]);
  const source = d(plan.colors.student) < d(plan.colors.instructor) ? 'student' : 'instructor';
  return { frame: n, source, colour: c.map(Math.round) };
}
function expectedMaster(seg, local) {
  return seg.type === 'timelapse' ? seg.source.startFrame + local * seg.speed : seg.source.startFrame + local;
}
const fmt = (k) => `${(k / FPS).toFixed(3)} s (frame ${k})`;
async function checkRecorded(label, k) {
  const buf = await frame(k, label);
  const { sc, seg } = where(k);
  if (!seg) return check(`frame ${label}`, false, `${fmt(k)} is not in a recorded segment`);
  const local = k - sc.startFrame - seg.outFrame;
  const exp = expectedMaster(seg, local);
  // fps picks a source frame within half a step of the ideal one.
  const tol = seg.type === 'timelapse' ? seg.speed / 2 + 0.5 : 0;
  const parts = seg.view.layout === 'full' ? [['', seg.view]] : [['a', seg.view.a], ['b', seg.view.b]];
  for (const [p, part] of parts) {
    const got = readPart(buf, part);
    const ok = Math.abs(got.frame - exp) <= tol + 1e-9 && got.source === part.source;
    check(
      `frame ${label}${p ? ` part ${p}` : ''}`,
      ok,
      `${fmt(k)} in ${sc.id} (${seg.type}${seg.type === 'timelapse' ? ` x${seg.speed}` : ''}, ${part.source}${part.crop.w !== 1920 || part.crop.h !== 1008 ? ` crop ${part.crop.x},${part.crop.y},${part.crop.w}x${part.crop.h}` : ''}): shows ${got.source} master frame ${got.frame} (${(got.frame / FPS).toFixed(3)} s), timeline says ${part.source} ${typeof exp === 'number' ? exp.toFixed(1) : exp}`,
    );
  }
  return buf;
}
// Fraction of the opaque pixels of an overlay picture that the frame shows.
async function overlayShown(buf, file) {
  const img = await pngRGBA(file);
  let n = 0;
  let hit = 0;
  for (let y = 0; y < H; y += 3)
    for (let x = 0; x < W; x += 3) {
      const i = (y * W + x) * 4;
      if (img[i + 3] !== 255) continue;
      n++;
      const j = (y * W + x) * 3;
      if (Math.abs(buf[j] - img[i]) + Math.abs(buf[j + 1] - img[i + 1]) + Math.abs(buf[j + 2] - img[i + 2]) < 60) hit++;
    }
  return n ? hit / n : 0;
}
async function checkOverlays(label, k, buf) {
  const sc = where(k).sc;
  const t = k / FPS;
  const items = [...(sc.bandItems ?? []), ...(sc.plates ?? []).map((p) => ({ ...p, what: `plate.${p.key}` }))];
  const files = new Map();
  for (const b of items) files.set(b.file, b.what);
  const shown = [];
  for (const [file, what] of files) {
    const on = items.some((b) => b.file === file && t >= b.start + 0.2 && t < b.end - 0.2);
    const off = !items.some((b) => b.file === file && t >= b.start - 0.1 && t < b.end + 0.1);
    if (!on && !off) continue;
    const f = await overlayShown(buf, file);
    shown.push(`${what}=${f.toFixed(2)}`);
    check(`overlay ${what} ${on ? 'shown' : 'hidden'} at ${label}`, on ? f > 0.85 : f < 0.6, `${fmt(k)} match ${f.toFixed(3)}`);
  }
  return shown;
}
// Also the band pictures that belong to no item of this scene must be hidden.

const sceneById = Object.fromEntries(tl.scenes.map((s) => [s.id, s]));
const F = (t) => Math.round(t * FPS);
const recScenes = tl.scenes.filter((s) => s.kind !== 'slide');
for (const s of recScenes) {
  const k = s.startFrame + 8; // just after the start (after the fade, when there is one)
  // A plate hides the recording: read the recording just after the plate.
  const pl = (s.plates ?? []).find((p) => k / FPS >= p.start && k / FPS < p.end);
  const buf = pl ? await frame(k, `start of ${s.id}`) : await checkRecorded(`start of ${s.id}`, k);
  if (pl) await checkRecorded(`start of ${s.id}, after its plate`, F(pl.end) + 2);
  await checkOverlays(`start of ${s.id}`, k, buf);
}
// Inside the cropped view, inside the split view, mid time-lapse, after the cut, during the plate.
{
  const s07 = sceneById['s07-find-lenas-terminal'];
  const k = s07.startFrame + Math.floor(s07.frames / 2);
  await checkRecorded('cropped view (s07 middle)', k);
  const s08 = sceneById['s08-check-the-ports'];
  const k8 = s08.startFrame + Math.floor(s08.frames / 2);
  await checkRecorded('split view (s08 middle)', k8);
  const s05 = sceneById['s05-start-the-container'];
  const tg = s05.segments.find((g) => g.type === 'timelapse');
  const kt = s05.startFrame + tg.outFrame + Math.floor(tg.frames / 2);
  const bt = await checkRecorded('time-lapse middle', kt);
  await checkOverlays('time-lapse middle', kt, bt);
  const kt2 = s05.startFrame + tg.outFrame + tg.frames + 5;
  const bt2 = await checkRecorded('after the time-lapse', kt2);
  await checkOverlays('after the time-lapse', kt2, bt2);
  const s06 = sceneById['s06-test-the-connection'];
  const cutOut = Math.round(plan.cut.to * FPS);
  const segAfter = s06.segments.find((g) => g.source.startFrame === cutOut);
  check('a segment starts at the cut end', !!segAfter, `cut ${plan.cut.t} -> ${plan.cut.to}`);
  if (segAfter) {
    await checkRecorded('last frame before the cut', s06.startFrame + segAfter.outFrame - 1);
    await checkRecorded('first frame after the cut', s06.startFrame + segAfter.outFrame);
  }
  const s03 = sceneById['s03-join-the-workshop'];
  const pl = s03.plates[0];
  const kp = F((pl.start + pl.end) / 2);
  const bp = await frame(kp, 'plate middle');
  await checkOverlays('plate middle', kp, bp);
  // The plate fades in: its match grows over the first 0.15 s.
  const fr = [];
  for (const d of [0, 2, 4, 6]) fr.push(await overlayShown(await frame(F(pl.start) + d), (s03.plates[0].file)));
  check('plate fades in over 0.15 s', fr[0] < fr[1] + 0.05 && fr[3] > 0.85 && fr[0] < 0.5, fr.map((x) => x.toFixed(2)).join(' -> '));
  // Scene s09 starts between two frames of the master. Its first line and a plate have the time of the scene mark.
  {
    const s09 = sceneById['s09-publish-the-port'];
    const m9 = JSON.parse(readFileSync(join(FIX, 'recording', 'marks.json'), 'utf8')).marks.find((m) => m.type === 'scene' && m.id === s09.id);
    check('fixture: the s09 mark is between two frames', Math.abs(m9.t * FPS - Math.round(m9.t * FPS)) > 0.005 && Math.round(m9.t * FPS) / FPS > m9.t, `t=${m9.t}`);
    const l9 = tl.lines.find((x) => x.id === `${s09.id}.0`);
    check('a line at the time of its scene mark starts with the scene', !!l9 && Math.abs(l9.start - s09.start) < 1e-3, l9 ? `line ${l9.start}, scene ${s09.start}` : 'the line is not in the timeline');
    const p9 = (s09.plates ?? [])[0];
    check('a plate at the time of its scene mark starts with the scene, with no fade-in', !!p9 && Math.abs(p9.start - s09.start) < 1e-3 && p9.fadeIn === false && p9.fadeOut === true, p9 ? JSON.stringify({ start: p9.start, fadeIn: p9.fadeIn, fadeOut: p9.fadeOut }) : 'the plate is not in the timeline');
    if (p9) {
      const f0 = await overlayShown(await frame(s09.startFrame, 'plate at the scene start'), p9.file);
      const f1 = await overlayShown(await frame(F(p9.end) + 2), p9.file);
      check('that plate covers the first frame of its scene and goes away', f0 > 0.85 && f1 < 0.5, `${f0.toFixed(2)} -> ${f1.toFixed(2)}`);
    }
  }
  // View change inside s10, to a pillarboxed crop.
  const s10 = sceneById['s10-open-the-page'];
  const g2 = s10.segments[1];
  check('s10 has a view change inside the scene', !!g2 && g2.view.crop?.w === 1440, JSON.stringify(g2?.view.crop));
  if (g2) {
    await checkRecorded('last frame before the view change', s10.startFrame + g2.outFrame - 1);
    await checkRecorded('first frame after the view change (pillarbox)', s10.startFrame + g2.outFrame);
  }
}

// Slide steps: before, in and after the cross-fade of s12 step 1.
{
  const s12 = sceneById['s12-what-the-class-gets'];
  const st = s12.steps;
  const a = await pngRGBA(st[0].path);
  const b = await pngRGBA(st[1].path);
  const mask = [];
  for (let i = 0; i < W * H; i += 7) if (Math.abs(a[i * 4] - b[i * 4]) + Math.abs(a[i * 4 + 1] - b[i * 4 + 1]) + Math.abs(a[i * 4 + 2] - b[i * 4 + 2]) > 90) mask.push(i);
  const dist = (buf, img) => mask.reduce((s, i) => s + Math.abs(buf[i * 3] - img[i * 4]) + Math.abs(buf[i * 3 + 1] - img[i * 4 + 1]) + Math.abs(buf[i * 3 + 2] - img[i * 4 + 2]), 0) / mask.length / 3;
  const k0 = F(st[1].fadeStart) - 2;
  const k1 = F((st[1].fadeStart + st[1].visible) / 2);
  const k2 = F(st[1].visible) + 2;
  const f0 = await frame(k0, 'slide step before');
  const f1 = await frame(k1, 'slide step mid cross-fade');
  const f2 = await frame(k2, 'slide step after');
  const r = [[dist(f0, a), dist(f0, b)], [dist(f1, a), dist(f1, b)], [dist(f2, a), dist(f2, b)]];
  check('slide step change: step 0 before the cross-fade', r[0][0] < 4 && r[0][1] > 20, `${fmt(k0)} d(step0)=${r[0][0].toFixed(1)} d(step1)=${r[0][1].toFixed(1)}`);
  check('slide step change: a mix during the cross-fade', r[1][0] > 8 && r[1][1] > 8, `${fmt(k1)} d(step0)=${r[1][0].toFixed(1)} d(step1)=${r[1][1].toFixed(1)}`);
  check('slide step change: step 1 after the cross-fade', r[2][1] < 4 && r[2][0] > 20, `${fmt(k2)} d(step0)=${r[2][0].toFixed(1)} d(step1)=${r[2][1].toFixed(1)}`);
  const line = tl.lines.find((L) => L.id === `${s12.id}.${st[1].revealAtLine}`);
  check('slide step fully visible 0.15 s before its line', Math.abs(line.start - st[1].visible - 0.15) < 0.002, `visible ${st[1].visible}, line starts ${line.start}`);
}

// Scene fades: s02 (slide) -> s03 (recorded), and s11 (recorded) -> s12 (slide); hard cut s03 -> s04.
{
  const bgHex = (JSON.parse(readFileSync(join(FIX, 'slides', 'manifest.json'), 'utf8')).frame?.background ?? '#0a0a0a').replace('#', '');
  const bgRgb = [0, 2, 4].map((i) => parseInt(bgHex.slice(i, i + 2), 16));
  const diffBg = (buf) => {
    let s = 0;
    let n = 0;
    for (let i = 0; i < W * H; i += 37) {
      s += Math.abs(buf[i * 3] - bgRgb[0]) + Math.abs(buf[i * 3 + 1] - bgRgb[1]) + Math.abs(buf[i * 3 + 2] - bgRgb[2]);
      n++;
    }
    return s / n / 3;
  };
  for (const [id, dir] of [['s03-join-the-workshop', 'in'], ['s11-replay-the-session', 'out']]) {
    const s = sceneById[id];
    const ks = dir === 'in' ? [0, 2, 4, 6, 8].map((d) => s.startFrame + d) : [8, 6, 4, 2, 0].map((d) => s.startFrame + s.frames - 1 - d);
    const v = [];
    for (const [i, k] of ks.entries()) v.push(diffBg(await frame(k, i === 2 ? `fade ${dir} ${id} middle` : undefined)));
    // In: grows from the background; out: shrinks to the background.
    // The ramp covers frames 0-6; frame 8 is past it (its content may differ).
    const ramp = dir === 'in' ? v.slice(0, 4) : v.slice(1).reverse();
    const ok = ramp[0] < 1.5 && ramp.every((x, i) => i === 0 || x > ramp[i - 1] + 3) && v[dir === 'in' ? 4 : 0] > 10;
    check(`fade ${dir} of ${id} (0.2 s to the background)`, ok, `distance to background ${v.map((x) => x.toFixed(1)).join(' -> ')}`);
  }
  const s04 = sceneById['s04-write-the-page'];
  const b4 = await frame(s04.startFrame, 'hard cut s03-s04');
  check('hard cut between two recorded scenes (no fade)', diffBg(b4) > 20, `distance to background at the first frame of s04: ${diffBg(b4).toFixed(1)}`);
}

// Background: Y/U/V of the slides' background colour (frame.background of the slides
// manifest), in a slide and in a recorded scene.
{
  const sman = JSON.parse(readFileSync(join(FIX, 'slides', 'manifest.json'), 'utf8'));
  const hex = (sman.frame?.background ?? '#0a0a0a').replace('#', '');
  const rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  // BT.709, limited range.
  const [r, g, b] = rgb.map((v) => v / 255);
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const want = [16 + 219 * y, 128 + 224 * ((b - y) / 1.8556), 128 + 224 * ((r - y) / 1.5748)].map(Math.round);
  const s00 = sceneById['s00-title'];
  const img = await pngRGBA(s00.steps[0].path);
  // Below the orange top rule (8 px) of the slides.
  const at = (x, yy) => { const i = (yy * W + x) * 4; return img.slice(i, i + 3); };
  const p0 = at(8, 40);
  const [slideYuv] = await yuvAt(s00.startFrame + 30, [[8, 40]]);
  const s10 = sceneById['s10-open-the-page'];
  const g2 = s10.segments[1];
  const [recYuv] = await yuvAt(s10.startFrame + g2.outFrame + 10, [[40, 500]]);
  const [fadeYuv] = await yuvAt(sceneById['s03-join-the-workshop'].startFrame, [[960, 500]]);
  check(`slide picture background is #${hex}`, p0[0] === rgb[0] && p0[1] === rgb[1] && p0[2] === rgb[2], `rgb ${[...p0].join(',')}`);
  const ok = (v) => v.every((c, i) => Math.abs(c - want[i]) <= 1);
  check(`background in a slide scene: YUV ${want.join(',')} (BT.709 limited for #${hex})`, ok(slideYuv), `YUV ${slideYuv.join(',')}`);
  check('background in a recorded scene (pillarbox) matches', ok(recYuv) && recYuv.join() === slideYuv.join(), `YUV ${recYuv.join(',')}`);
  check('background in a fade start frame matches', ok(fadeYuv), `YUV ${fadeYuv.join(',')}`);
}

// ---- 4. Sync with tone lines
async function onset(t0, len) {
  const sk = seek(t0);
  const { stdout } = await run('ffmpeg', ['-v', 'error', '-nostdin', ...sk.pre, '-i', MP4, '-vn', ...sk.post, '-t', String(len), '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { stdoutBuffer: true });
  const a = new Float32Array(Buffer.from(stdout).buffer, 0, stdout.length / 4);
  let mx = 0;
  for (const v of a) mx = Math.max(mx, Math.abs(v));
  const i = a.findIndex((v) => Math.abs(v) > 0.1 * mx);
  return t0 + i / 48000;
}
for (const id of plan.tones) {
  const L = tl.lines.find((x) => x.id === id);
  const on = await onset(L.start - 0.4, 0.9);
  check(`tone ${id}: audio onset at the timeline time`, Math.abs(on - L.start) <= 0.04, `onset ${on.toFixed(4)} s, timeline ${L.start.toFixed(3)} s, offset ${((on - L.start) * 1000).toFixed(1)} ms`);
  if (L.markT !== undefined && L.from === 'mark') {
    const sc = tl.scenes.find((s) => s.id === L.scene);
    const m = Math.round(L.markT * FPS);
    const seg = sc.segments.find((g) => g.type === 'normal' && m >= g.source.startFrame && m < g.source.endFrame);
    const k = sc.startFrame + seg.outFrame + (m - seg.source.startFrame);
    const buf = await frame(k, `sync ${id}`);
    const got = readPart(buf, seg.view);
    const off = on - k / FPS;
    check(`tone ${id}: sound starts with the picture of its mark`, got.frame === m && Math.abs(off) <= 0.04, `mark t=${L.markT} = master frame ${m}; output frame ${k} shows master frame ${got.frame}; sound onset - frame time = ${(off * 1000).toFixed(1)} ms`);
  }
}

// ---- 5. Loudness
const loud = await measure(MP4);
check('loudness -16 LUFS integrated (+-0.5)', Math.abs(loud.I + 16) <= 0.5, `${loud.I} LUFS`);
check('true peak not above -1.5 dBTP', loud.TP <= -1.5, `${loud.TP} dBTP`);

// ---- 6. Captions
{
  const vtt = readFileSync(join(OUT, 'linux-lab-demo.vtt'), 'utf8');
  const blocks = vtt.trim().split(/\n\n+/);
  const head = blocks.shift();
  const sec = (s) => {
    const [h, m, x] = s.split(':');
    return +h * 3600 + +m * 60 + +x;
  };
  const cues = [];
  let bad = [];
  for (const b of blocks) {
    const ls = b.split('\n');
    const ti = ls.findIndex((l) => l.includes('-->'));
    const m = /^(\d\d:\d\d:\d\d\.\d{3}) --> (\d\d:\d\d:\d\d\.\d{3})$/.exec(ls[ti] ?? '');
    if (!m) {
      bad.push(`bad timing: ${b.slice(0, 40)}`);
      continue;
    }
    const rows = ls.slice(ti + 1);
    const v = /^<v ([^>]+)>/.exec(rows[0] ?? '');
    if (!v) bad.push(`no voice tag: ${rows[0]}`);
    const text = rows.map((r, i) => (i === 0 ? r.replace(/^<v [^>]+>/, '') : r).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
    cues.push({ a: sec(m[1]), b: sec(m[2]), name: v?.[1], rows: text });
  }
  check('VTT parses (header, timings, voice tags)', head.startsWith('WEBVTT') && bad.length === 0 && cues.length > 0, `${cues.length} cues ${bad.slice(0, 3).join('; ')}`);
  const names = new Set(cues.map((c) => c.name));
  check('voice tags use the names', [...names].every((n) => ['Lena', 'Daniel', 'Narrator'].includes(n)) && names.size === 3, [...names].join(', '));
  const overl = cues.filter((c, i) => i > 0 && c.a < cues[i - 1].b - 1e-6);
  check('cues do not overlap', overl.length === 0, overl.length ? `${overl.length} overlaps` : `${cues.length} cues in order`);
  const rowsBad = cues.filter((c) => c.rows.length > 2 || c.rows.some((r) => [...r].length > 42));
  check('at most 2 rows of 42 characters', rowsBad.length === 0, rowsBad.length ? JSON.stringify(rowsBad[0].rows) : `longest row ${Math.max(...cues.flatMap((c) => c.rows.map((r) => [...r].length)))} chars`);
  const split = tl.cues.reduce((m, c) => m.set(c.line, (m.get(c.line) ?? 0) + 1), new Map());
  const multi = [...split].filter(([, n]) => n > 1);
  check('long lines are split into several cues', multi.length > 0, multi.map(([l, n]) => `${l}:${n}`).join(' '));
  const late = tl.cues.filter((c) => {
    const L = tl.lines.find((x) => x.id === c.line);
    return c.end > L.end + 0.2 + 0.002;
  });
  check('a cue ends at most 0.2 s after its audio', late.length === 0, late.map((c) => c.line).join(' '));
}

// ---- 7. Chapters and poster
{
  const ch = JSON.parse(readFileSync(join(OUT, 'linux-lab-demo.chapters.json'), 'utf8'));
  const ok = ch.chapters.length === tl.scenes.length && ch.chapters.every((c, i) => c.id === tl.scenes[i].id && c.start === tl.scenes[i].start && c.title === tl.scenes[i].chapter);
  check('chapters: every scene in order with title and start', ok && Math.abs(ch.duration - tl.duration) < 0.001 && ch.chapters[0].start === 0, `${ch.chapters.length} chapters, duration ${ch.duration}`);
  const pp = await ffprobeJson(join(OUT, 'linux-lab-demo.jpg'));
  check('poster 1280x720 JPEG', pp.streams[0].codec_name === 'mjpeg' && pp.streams[0].width === 1280 && pp.streams[0].height === 720, `${pp.streams[0].codec_name} ${pp.streams[0].width}x${pp.streams[0].height}`);
}

// ---- 8. --check against broken copies of the fixture
function variant(name, { marks, voice, slides, removeVoice = [], removeSlides = [] }) {
  const dir = join(BROKEN, name);
  rmSync(dir, { recursive: true, force: true });
  const out = {};
  const copy = (kind, file, mut, remove) => {
    const src = join(FIX, kind);
    const dst = join(dir, kind);
    mkdirSync(dst, { recursive: true });
    for (const f of readdirSync(src)) if (f !== file && !remove.includes(f)) symlinkSync(join(src, f), join(dst, f));
    const j = JSON.parse(readFileSync(join(src, file), 'utf8'));
    writeFileSync(join(dst, file), JSON.stringify(mut ? mut(j) ?? j : j, null, 2));
    out[kind] = dst;
  };
  if (marks) copy('recording', 'marks.json', marks, []);
  if (voice || removeVoice.length) copy('voice', 'manifest.json', voice, removeVoice);
  if (slides || removeSlides.length) copy('slides', 'manifest.json', slides, removeSlides);
  return out;
}
const lm = (j, id) => j.marks.find((m) => m.type === 'line' && m.id === id);
const sm = (j, id) => j.marks.find((m) => m.type === 'scene' && m.id === id);
const cases = [
  ['a missing slide picture', { removeSlides: ['s12-what-the-class-gets.2.png'] }, /scene s12-what-the-class-gets step 2: file missing: .*s12-what-the-class-gets\.2\.png/],
  ['a missing recording file', { marks: (j) => { j.recording.file = 'nope.mkv'; } }, /recording file missing: .*nope\.mkv/],
  ['a missing band picture', { removeSlides: ['band-s09-publish-the-port.png'] }, /band of scene s09-publish-the-port: file missing/],
  ['a line without a voice manifest entry', { voice: (j) => { delete j.lines['s04-write-the-page.3']; } }, /line s04-write-the-page\.3: no entry in the voice manifest/],
  ['a line whose WAV is missing', { removeVoice: ['s09-publish-the-port.1.wav'] }, /line s09-publish-the-port\.1: WAV file missing/],
  ['a recorded scene without a scene mark', { marks: (j) => { j.marks = j.marks.filter((m) => !(m.type === 'scene' && m.id === 's07-find-lenas-terminal')); } }, /scene s07-find-lenas-terminal: recorded scene without a "scene" mark/],
  ['scene marks out of script order', { marks: (j) => { const a = sm(j, 's04-write-the-page'); const b = sm(j, 's05-start-the-container'); [a.id, b.id] = [b.id, a.id]; } }, /scene marks out of script order: marks\[\d+\] \(scene s04-write-the-page at t=[\d.]+\) comes after marks\[\d+\] \(scene s05-start-the-container/],
  ['a line neither marked nor in a time-lapse', { marks: (j) => { j.marks = j.marks.filter((m) => !(m.type === 'line' && m.id === 's06-test-the-connection.0')); } }, /line s06-test-the-connection\.0: recorded-scene line is neither marked nor in a time-lapse/],
  ['a line placed twice', { marks: (j) => { const tlm = j.marks.find((m) => m.type === 'timelapse'); j.marks.push({ ...lm(j, 's05-start-the-container.0') }); tlm.lines.push({ id: 's05-start-the-container.1', at: tlm.dur - 0.1 }); } }, /line s05-start-the-container\.1: placed 2 times/],
  ['a line mark inside a time-lapse', { marks: (j) => { const tlm = j.marks.find((m) => m.type === 'timelapse'); lm(j, 's05-start-the-container.4').t = tlm.t + 5; } }, /marks\[\d+\] \(line s05-start-the-container\.4 at t=[\d.]+\): inside the time-lapse marks\[\d+\]/],
  ['a line mark inside a cut', { marks: (j) => { const c = j.marks.find((m) => m.type === 'cut'); lm(j, 's06-test-the-connection.2').t = c.t + 1; } }, /marks\[\d+\] \(line s06-test-the-connection\.2 at t=[\d.]+\): inside the cut marks\[\d+\]/],
  ['overlapping lines', { marks: (j) => { lm(j, 's04-write-the-page.2').t = lm(j, 's04-write-the-page.1').t + 1.0; } }, /lines overlap by [\d.]+ s: s04-write-the-page\.1 .* and s04-write-the-page\.2/],
  ['a view with an unknown source', { marks: (j) => { j.marks.find((m) => m.type === 'view' && m.source === 'instructor' && !m.crop).source = 'teacher'; } }, /marks\[\d+\] \(view full at t=[\d.]+\): unknown source "teacher"/],
  ['a crop outside its source', { marks: (j) => { j.marks.find((m) => m.type === 'view' && m.crop?.w === 1440 && m.crop?.y === 200).crop.x = 600; } }, /marks\[\d+\] \(view full at t=[\d.]+\): crop \{x:600,y:200,w:1440,h:756\} is outside source "instructor" \(1920x1008\)/],
  ['a split part with an unknown source', { marks: (j) => { j.marks.find((m) => m.layout === 'split').b.source = 'nobody'; } }, /marks\[\d+\] \(view split at t=[\d.]+\) part b: unknown source "nobody"/],
  ['a time-lapse with speed below 1', { marks: (j) => { const tlm = j.marks.find((m) => m.type === 'timelapse'); tlm.dur = (tlm.to - tlm.t) * 2; } }, /marks\[\d+\] \(timelapse at t=[\d.]+\): speed 0\.500 is below 1/],
  ['an unknown plate', { marks: (j) => { j.marks.find((m) => m.type === 'plate').plate = 'login'; } }, /marks\[\d+\] \(plate login at t=[\d.]+\): plate "login" is not in the slides manifest/],
  ['marks beyond the end of the recording', { marks: (j) => { j.marks.find((m) => m.type === 'end').t = 9999; } }, /marks\[\d+\] \(end at t=9999\.000\): t=9999 is beyond the end of the recording/],
];
{
  const r = spawnSync(process.execPath, [...toolArgs(), '--check'], { encoding: 'utf8' });
  check('--check on the good fixture exits 0', r.status === 0, `exit ${r.status}`);
}
for (const [name, mut, re] of cases) {
  const dirs = variant(name.replace(/\W+/g, '-'), mut);
  const r = spawnSync(process.execPath, [...toolArgs(dirs), '--check'], { encoding: 'utf8' });
  const msg = r.stderr.split('\n').find((l) => re.test(l));
  check(`--check finds ${name}`, r.status === 1 && !!msg, msg ? msg.replace(/^error: /, '') : `exit ${r.status}; stderr: ${r.stderr.split('\n').slice(0, 4).join(' | ')}`);
}

// ---- 9. Plates at the end of a scene (the timeline only)
{
  const dirs = variant('plate-to-the-scene-end', { marks: (j) => { const s = sm(j, 's05-start-the-container'); j.marks.push({ t: Math.round((s.t - 1) * 1000) / 1000, type: 'plate', plate: 'signin', dur: 5 }); } });
  const r = await buildTimeline({ script: o.script, slides: join(FIX, 'slides'), voice: join(FIX, 'voice'), recording: dirs.recording });
  const s04 = r.timeline?.scenes.find((s) => s.id === 's04-write-the-page');
  const p = (s04?.plates ?? [])[0];
  check('a plate that runs to its scene end is cut there, with a warning and no fade-out', r.errors.length === 0 && !!p && Math.abs(p.end - s04.end) < 1e-3 && p.fadeIn === true && p.fadeOut === false && r.warnings.some((w) => /runs past the end of scene s04-write-the-page/.test(w)), p ? JSON.stringify({ end: p.end, sceneEnd: s04.end, fadeIn: p.fadeIn, fadeOut: p.fadeOut }) : (r.errors[0] ?? 'no plate'));
}

// ---- Report
const failed = results.filter((r) => !r.ok);
const report = { when: new Date().toISOString(), renderSeconds, output: tl.output, results };
writeFileSync(join(dirname(OUT), 'test-report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(`\n${results.length - failed.length}/${results.length} checks pass${renderSeconds ? `; render took ${renderSeconds.toFixed(1)} s` : ''}`);
console.log(`file ${tl.output.mb} MB at CRF ${tl.output.crf}; ${loud.I} LUFS, ${loud.TP} dBTP`);
console.log(`frames for review: ${SHOTS}`);
if (o.clean) {
  rmSync(OUT, { recursive: true, force: true });
  rmSync(BROKEN, { recursive: true, force: true });
  console.log(`removed ${OUT} and ${BROKEN}`);
}
process.exit(failed.length ? 1 : 0);
