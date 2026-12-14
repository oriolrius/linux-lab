// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Video: one intermediate file per scene (composed in RGB, converted once to
// BT.709 limited-range yuv420p), then one final encode of all scenes.

import { writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { C, run, ffprobeJson } from './common.mjs';

const SWS = 'lanczos+accurate_rnd+full_chroma_int';
const COLOR_TAGS = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];

const f6 = (x) => (Math.round(x * 1e6) / 1e6).toString();
const between = (a, b) => `'between(t,${f6(a - 0.5 / C.fps)},${f6(b - 0.5 / C.fps)})'`;

// RGB composition -> yuv420p BT.709 limited range (and the draft size).
function outChain(draft) {
  const size = draft ? `w=${C.draftWidth}:h=${C.draftHeight}:` : '';
  return `scale=${size}out_color_matrix=bt709:out_range=tv:flags=${SWS},format=yuv420p`;
}

function sceneFades(S, bg) {
  const d = S.frames / C.fps;
  const f = [];
  if (S.fadeIn) f.push(`fade=t=in:st=0:d=${C.sceneFade}:color=${bg}`);
  // The last frame is fully background, as the first frame of a fade-in is.
  if (S.fadeOut) f.push(`fade=t=out:st=${f6(Math.max(0, d - 1 / C.fps - C.sceneFade))}:d=${C.sceneFade}:color=${bg}`);
  return f;
}

function slideGraph(S, ctx) {
  const d = S.frames / C.fps + 0.5;
  const args = [];
  const g = [];
  S.steps.forEach((st) => args.push('-loop', '1', '-framerate', String(C.fps), '-t', f6(d), '-i', st.file));
  g.push(`[0:v]format=gbrp,setsar=1[b0]`);
  for (let k = 1; k < S.steps.length; k++) {
    const st = S.steps[k];
    g.push(`[${k}:v]format=rgba,fade=t=in:st=${f6(st.rel.fadeStart)}:d=${C.stepCrossFade}:alpha=1[o${k}]`);
    g.push(`[b${k - 1}][o${k}]overlay=0:0:format=gbrp[b${k}]`);
  }
  const last = `b${S.steps.length - 1}`;
  const tail = [`trim=end_frame=${S.frames}`, 'setpts=N/' + C.fps + '/TB', ...sceneFades(S, ctx.bg), outChain(ctx.draft)];
  g.push(`[${last}]${tail.join(',')}[out]`);
  return { args, graph: g.join(';\n') };
}

// Decode a segment of the master, pick the frames and convert to RGB.
function segmentSource(seg, ctx) {
  const rec = ctx.recording;
  const ss = Math.max(0, (seg.fa - 0.5) / C.fps);
  const len = (seg.fb - seg.fa + 3) / C.fps;
  const args = ['-ss', f6(ss), '-t', f6(len), '-i', rec.file];
  const pts = seg.speed === 1 ? 'setpts=PTS-STARTPTS' : `setpts=(PTS-STARTPTS)/${f6(seg.speed)}`;
  const pick = `${pts},fps=${C.fps},tpad=stop_mode=clone:stop_duration=2,trim=end_frame=${seg.frames},setpts=N/${C.fps}/TB`;
  return { args, pick };
}

function toRgb(rec, extra = '') {
  if (!rec.matrix) return `${extra ? `scale=${extra}:flags=${SWS},` : ''}format=gbrp`;
  return `scale=${extra ? extra + ':' : ''}in_color_matrix=${rec.matrix}:in_range=${rec.range}:flags=${SWS},format=gbrp`;
}

// One view part: crop from the master, fit into its box, as gbrp.
function partChain(p, rec) {
  const c = p.master;
  const pl = p.place;
  const scaleTo = pl.copy ? '' : `w=${pl.w}:h=${pl.h}`;
  const even = !rec.matrix || /^(yuv444|gbr)/.test(rec.pixFmt) || (c.x % 2 === 0 && c.y % 2 === 0 && c.w % 2 === 0 && c.h % 2 === 0);
  if (even) return `crop=${c.w}:${c.h}:${c.x}:${c.y},${toRgb(rec, scaleTo)}`;
  return `${toRgb(rec)},crop=${c.w}:${c.h}:${c.x}:${c.y}${scaleTo ? `,scale=${scaleTo}:flags=${SWS}` : ''}`;
}

function recordedGraph(S, ctx) {
  const rec = ctx.recording;
  const bg = ctx.bg;
  const args = [];
  const g = [];
  let n = 0;
  const segLabels = [];
  for (const [i, seg] of S.segments.entries()) {
    const src = segmentSource(seg, ctx);
    args.push(...src.args);
    const inp = n++;
    const v = seg.view;
    if (v.layout === 'full') {
      const pl = v.place;
      g.push(`[${inp}:v]${src.pick},${partChain(v, rec)},pad=${C.width}:${C.height}:${pl.x}:${pl.y}:color=${bg},setsar=1[s${i}]`);
    } else {
      args.push('-i', join(ctx.slidesDir, v.frame));
      const fr = n++;
      g.push(`[${inp}:v]${src.pick},split=2[s${i}pa][s${i}pb]`);
      g.push(`[s${i}pa]${partChain(v.a, rec)},pad=${C.width}:${C.height}:${v.a.place.x}:${v.a.place.y}:color=${bg}[s${i}ca]`);
      g.push(`[s${i}pb]${partChain(v.b, rec)}[s${i}cb]`);
      g.push(`[s${i}ca][s${i}cb]overlay=${v.b.place.x}:${v.b.place.y}:format=gbrp[s${i}cab]`);
      g.push(`[${fr}:v]format=rgba[s${i}fr]`);
      g.push(`[s${i}cab][s${i}fr]overlay=0:0:format=gbrp,setsar=1[s${i}]`);
    }
    segLabels.push(`[s${i}]`);
  }
  let cur = 'base';
  g.push(segLabels.length > 1 ? `${segLabels.join('')}concat=n=${segLabels.length}:v=1:a=0[base]` : `${segLabels[0]}null[base]`);
  const d = S.frames / C.fps;
  let k = 0;
  const over = (label, a, b) => {
    const nx = `v${k++}`;
    g.push(`[${cur}][${label}]overlay=0:0:format=gbrp:enable=${between(a, b)}[${nx}]`);
    cur = nx;
  };
  for (const p of S.plates) {
    args.push('-loop', '1', '-framerate', String(C.fps), '-t', f6(d + 0.5), '-i', p.file);
    const inp = n++;
    const outF = f6(Math.max(p.start, p.end - C.plateFade));
    // A plate at an edge of its scene has no fade there (timeline: fadeIn, fadeOut).
    const fades = [];
    if (p.fadeIn !== false) fades.push(`,fade=t=in:st=${f6(p.start)}:d=${C.plateFade}:alpha=1`);
    if (p.fadeOut !== false) fades.push(`,fade=t=out:st=${outF}:d=${C.plateFade}:alpha=1`);
    g.push(`[${inp}:v]format=rgba${fades.join('')}[pl${k}]`);
    over(`pl${k}`, p.start, p.end);
  }
  for (const b of S.bandItems) {
    args.push('-i', b.file);
    const inp = n++;
    g.push(`[${inp}:v]format=rgba[bi${k}]`);
    over(`bi${k}`, b.start, b.end);
  }
  const tail = [`trim=end_frame=${S.frames}`, ...sceneFades(S, bg), outChain(ctx.draft)];
  g.push(`[${cur}]${tail.join(',')}[out]`);
  return { args, graph: g.join(';\n') };
}

export async function renderScene(S, ctx) {
  const { args, graph } = S.kind === 'slide' ? slideGraph(S, ctx) : recordedGraph(S, ctx);
  const out = join(ctx.work, `scene-${String(S.index).padStart(2, '0')}-${S.id}.mp4`);
  writeFileSync(`${out}.graph.txt`, `${args.join(' ')}\n\n${graph}\n`);
  const enc = ctx.draft
    ? ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '16']
    : ['-c:v', 'libx264', '-preset', C.midPreset, '-crf', String(C.midCrf)];
  await run('ffmpeg', [
    '-hide_banner', '-nostdin', '-v', 'error', '-y',
    ...args,
    '-filter_complex', graph,
    '-map', '[out]',
    '-frames:v', String(S.frames),
    '-r', String(C.fps),
    ...enc,
    '-threads', String(ctx.threads),
    '-pix_fmt', 'yuv420p', ...COLOR_TAGS,
    '-an', out,
  ]);
  const j = await ffprobeJson(out);
  const v = j.streams.find((s) => s.codec_type === 'video');
  const got = +v.nb_frames;
  if (got !== S.frames) throw new Error(`scene ${S.id}: rendered ${got} frames, expected ${S.frames} (graph in ${out}.graph.txt)`);
  return out;
}

// Final encode: concat the scene files, add the voice track.
export async function encodeFinal({ files, frames, voiceWav, out, crf, draft, keyTimes, work, threads }) {
  const list = join(work, 'concat.txt');
  writeFileSync(list, files.map((f) => `file '${f.file.replace(/'/g, "'\\''")}'\nduration ${f6(f.frames / C.fps)}\n`).join(''));
  const preset = draft ? C.draftPreset : C.preset;
  const args = [
    '-hide_banner', '-nostdin', '-v', 'error', '-y',
    '-f', 'concat', '-safe', '0', '-i', list,
    '-i', voiceWav,
    '-map', '0:v:0', '-map', '1:a:0',
    '-vf', `setpts=N/${C.fps}/TB`,
    '-r', String(C.fps), '-vsync', 'cfr',
    // Not -frames:v: in ffmpeg 4.4 it ends the output and cuts the audio.
    '-t', f6(frames / C.fps),
    '-c:v', 'libx264', '-preset', preset, '-crf', String(crf),
    '-profile:v', 'high', '-pix_fmt', 'yuv420p',
    '-g', String(C.gop), '-keyint_min', String(C.fps),
    '-force_key_frames', keyTimes.map(f6).join(','),
    ...COLOR_TAGS,
    '-threads', String(threads),
    '-c:a', 'aac', '-b:a', C.audioBitrate, '-ar', String(C.audioRate), '-ac', '2',
    '-movflags', '+faststart',
    out,
  ];
  await run('ffmpeg', args);
  return statSync(out).size;
}

export async function poster(file, out) {
  await run('ffmpeg', [
    '-hide_banner', '-nostdin', '-v', 'error', '-y', '-i', file,
    '-vf', `scale=1280:720:flags=${SWS},format=yuvj420p`, '-frames:v', '1', '-q:v', '3', out,
  ]);
}
