// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Load and validate the four inputs, then compute the output timeline.
// Every error and warning names the scene, line or mark it is about.

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { C, FRAME, sec2frames, r3, fmtTime, ffprobeJson, pngInfo, wavInfo, exists } from './common.mjs';

const RECORDED = new Set(['console', 'backoffice', 'split']);
const KINDS = new Set(['slide', ...RECORDED]);
const MARK_TYPES = new Set(['scene', 'view', 'line', 'plate', 'timelapse', 'cut', 'overlay', 'end']);
const EPS = 1e-6;

function readJson(file, what, errors) {
  if (!exists(file)) {
    errors.push(`${what}: file missing: ${file}`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    errors.push(`${what}: not valid JSON: ${file}: ${e.message}`);
    return null;
  }
}

function num(x) {
  return typeof x === 'number' && Number.isFinite(x);
}

function parseColor(s) {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(String(s ?? ''));
  return m ? `0x${m[1].toLowerCase()}` : null;
}

function rectOk(r) {
  return r && num(r.x) && num(r.y) && num(r.w) && num(r.h) && r.w > 0 && r.h > 0;
}

function rectStr(r) {
  return `{x:${r.x},y:${r.y},w:${r.w},h:${r.h}}`;
}

// Fit a w x h picture into a W x H box: keep the aspect ratio, centre it.
export function fit(w, h, box) {
  if (w === box.w && h === box.h) return { scale: 1, w, h, x: box.x, y: box.y, copy: true };
  const s = Math.min(box.w / w, box.h / h);
  const sw = Math.min(box.w, Math.max(1, Math.round(w * s)));
  const sh = Math.min(box.h, Math.max(1, Math.round(h * s)));
  return { scale: s, w: sw, h: sh, x: box.x + Math.floor((box.w - sw) / 2), y: box.y + Math.floor((box.h - sh) / 2), copy: false };
}

export async function buildTimeline(opt) {
  const errors = [];
  const warnings = [];
  const err = (m) => errors.push(m);
  const warn = (m) => warnings.push(m);

  // ---- 1. Script
  const script = readJson(opt.script, 'script', errors);
  if (!script) return { errors, warnings };
  if (!Array.isArray(script.scenes) || script.scenes.length === 0) {
    err('script: "scenes" is missing or empty');
    return { errors, warnings };
  }
  const names = {
    NARRATOR: C.narratorName,
    TEACHER: script.characters?.TEACHER?.name,
    STUDENT: script.characters?.STUDENT?.name,
  };
  for (const k of ['TEACHER', 'STUDENT']) if (!names[k]) err(`script: characters.${k}.name is missing`);
  const sceneIds = new Set();
  const lineById = new Map();
  for (const [si, sc] of script.scenes.entries()) {
    if (!sc.id) err(`script: scenes[${si}] has no id`);
    if (sceneIds.has(sc.id)) err(`script: scene id "${sc.id}" appears twice`);
    sceneIds.add(sc.id);
    if (!KINDS.has(sc.kind)) err(`scene ${sc.id}: unknown kind "${sc.kind}" (use slide, console, backoffice or split)`);
    if (!Array.isArray(sc.lines)) {
      err(`scene ${sc.id}: "lines" is not a list`);
      sc.lines = [];
    }
    sc.lines.forEach((l, i) => {
      const id = `${sc.id}.${i}`;
      if (!names[l.speaker]) err(`line ${id}: unknown speaker "${l.speaker}"`);
      if (typeof l.text !== 'string' || !l.text.trim()) err(`line ${id}: no "text"`);
      lineById.set(id, { id, scene: sc.id, sceneIndex: si, index: i, speaker: l.speaker, name: names[l.speaker], text: (l.text ?? '').trim() });
    });
    if (sc.kind === 'slide' && sc.lines.length === 0 && !(num(sc.hold) && sc.hold > 0))
      err(`scene ${sc.id}: a slide scene without lines needs "hold" (seconds)`);
  }
  const recordedScenes = script.scenes.filter((s) => RECORDED.has(s.kind));

  // ---- 2. Slides manifest
  const slidesDir = resolve(opt.slides);
  const sm = readJson(join(slidesDir, 'manifest.json'), 'slides manifest', errors) ?? {};
  const pngs = new Map(); // path -> checked
  const png = (file, what) => {
    if (typeof file !== 'string' || !file) {
      err(`${what}: no file name in the slides manifest`);
      return null;
    }
    const p = join(slidesDir, file);
    if (!pngs.has(p)) {
      if (!exists(p)) err(`${what}: file missing: ${p}`);
      else {
        const info = pngInfo(p);
        if (!info) err(`${what}: not a PNG file: ${p}`);
        else if (info.width !== C.width || info.height !== C.height)
          err(`${what}: ${file} is ${info.width}x${info.height}, it must be ${C.width}x${C.height}`);
      }
      pngs.set(p, true);
    }
    return p;
  };

  let background = '0x0a0a0a';
  let capture = { x: 0, y: 0, w: 1920, h: 1008 };
  if (recordedScenes.length) {
    const fr = sm.frame;
    if (!fr) err('slides manifest: "frame" is missing (needed for recorded scenes)');
    else {
      if (!rectOk(fr.capture)) err('slides manifest: frame.capture must be {x,y,w,h}');
      else capture = fr.capture;
      const bg = parseColor(fr.background);
      if (!bg) err(`slides manifest: frame.background "${fr.background}" is not a #rrggbb colour`);
      else background = bg;
      if (capture.x < 0 || capture.y < 0 || capture.x + capture.w > C.width || capture.y + capture.h > C.height)
        err(`slides manifest: frame.capture ${rectStr(capture)} is outside the ${C.width}x${C.height} frame`);
    }
    if (!sm.recorded) err('slides manifest: "recorded" is missing (needed for recorded scenes)');
  } else if (sm.frame?.background && parseColor(sm.frame.background)) background = parseColor(sm.frame.background);
  const rec = sm.recorded ?? {};

  // ---- 3. Voice
  const voiceDir = resolve(opt.voice);
  const vm = readJson(join(voiceDir, 'manifest.json'), 'voice manifest', errors);
  const vlines = vm?.lines ?? {};
  if (vm && (typeof vlines !== 'object' || Array.isArray(vlines))) err('voice manifest: "lines" must be an object keyed by line id');
  const probeWav = async (file) => {
    const h = wavInfo(file);
    if (h) return h;
    try {
      const j = await ffprobeJson(file);
      const a = j.streams.find((s) => s.codec_type === 'audio');
      if (!a) return null;
      return { rate: +a.sample_rate, channels: a.channels, bits: a.bits_per_sample, format: a.codec_name, seconds: +(a.duration ?? j.format.duration) };
    } catch {
      return null;
    }
  };
  if (vm) {
    await Promise.all(
      [...lineById.values()].map(async (L) => {
        const e = vlines[L.id];
        if (!e) return err(`line ${L.id}: no entry in the voice manifest (${L.speaker}: "${L.text.slice(0, 50)}")`);
        const file = join(voiceDir, e.file || `${L.id}.wav`);
        if (!exists(file)) return err(`line ${L.id}: WAV file missing: ${file}`);
        const info = await probeWav(file);
        if (!info || !(info.seconds > 0)) return err(`line ${L.id}: cannot read the WAV file or it is empty: ${file}`);
        L.file = file;
        L.duration = info.seconds;
        if (info.rate !== C.audioRate || info.channels !== 1 || (info.bits && info.bits !== 16))
          warn(`line ${L.id}: WAV is ${info.rate} Hz, ${info.channels} ch, ${info.bits ?? '?'} bit (expected 48000 Hz mono 16 bit); it is converted`);
        if (num(e.seconds) && Math.abs(e.seconds - info.seconds) > C.wavTolerance)
          warn(`line ${L.id}: manifest says ${e.seconds} s, the WAV file has ${info.seconds.toFixed(3)} s (the WAV wins)`);
        if (e.speaker && e.speaker !== L.speaker) warn(`line ${L.id}: voice manifest speaker ${e.speaker}, script speaker ${L.speaker}`);
      }),
    );
  }

  // ---- 4. Slide scenes
  for (const sc of script.scenes) {
    if (sc.kind !== 'slide') continue;
    const steps = sm.slides?.[sc.id];
    if (!Array.isArray(steps) || steps.length === 0) {
      err(`scene ${sc.id}: no slides in the slides manifest (slides["${sc.id}"])`);
      continue;
    }
    steps.forEach((st, k) => {
      png(st.file, `scene ${sc.id} step ${k}`);
      if (k > 0) {
        if (!Number.isInteger(st.revealAtLine) || st.revealAtLine < 0 || st.revealAtLine >= sc.lines.length)
          err(`scene ${sc.id} step ${k}: revealAtLine ${st.revealAtLine} is not a line of the scene (it has ${sc.lines.length})`);
        if (st.at !== undefined && st.at !== 'end') err(`scene ${sc.id} step ${k}: "at" must be "end" or absent`);
      }
    });
  }

  // ---- 5. Recording and marks
  let recording = null;
  const recScene = new Map(); // scene id -> computed recorded data
  if (recordedScenes.length) {
    const recDir = resolve(opt.recording ?? '.');
    if (!opt.recording) err('the script has recorded scenes: give --recording DIR');
    const mk = opt.recording ? readJson(join(recDir, 'marks.json'), 'marks', errors) : null;
    if (mk) recording = await loadRecording(mk, recDir, { err, warn });
    if (recording && rec) {
      for (const sc of recordedScenes) {
        if (!rec.bands?.[sc.id]) err(`scene ${sc.id}: no band in the slides manifest (recorded.bands["${sc.id}"])`);
        else png(rec.bands[sc.id], `band of scene ${sc.id}`);
      }
      for (const [src, f] of Object.entries(rec.who ?? {})) png(f, `recorded.who.${src}`);
      for (const src of Object.keys(recording.sources))
        if (!rec.who?.[src]) warn(`slides manifest: recorded.who has no picture for source "${src}"; full views of it show no name`);
      if (rec.timelapse) png(rec.timelapse, 'recorded.timelapse');
      if (rec.split) {
        png(rec.split.file, 'recorded.split.file');
        for (const h of ['a', 'b'])
          if (!rectOk(rec.split.holes?.[h])) {
            err(`slides manifest: recorded.split.holes.${h} must be {x,y,w,h}`);
            delete rec.split;
            break;
          }
      }
      for (const [k, f] of Object.entries(rec.plates ?? {})) png(f, `recorded.plates.${k}`);
      for (const [k, f] of Object.entries(rec.notes ?? {})) png(f, `recorded.notes["${k}"]`);
      for (const [k, f] of Object.entries(rec.overlays ?? {})) png(f, `recorded.overlays.${k}`);
      computeRecorded({ recording, recordedScenes, script, lineById, rec, capture, png, err, warn, recScene });
    }
  }

  // ---- 6. Output times
  const scenes = [];
  let frame = 0;
  for (const [si, sc] of script.scenes.entries()) {
    const S = { index: si, id: sc.id, chapter: sc.chapter ?? sc.id, kind: sc.kind, startFrame: frame };
    const lines = sc.lines.map((_, i) => lineById.get(`${sc.id}.${i}`));
    if (sc.kind === 'slide') {
      let t = C.slideLead;
      let rel = 0;
      if (lines.length) {
        lines.forEach((L, i) => {
          if (i > 0) t += C.slideGap;
          L.rel = t;
          L.from = 'slide';
          t += L.duration ?? 0;
        });
        rel = t + C.slideTail;
      } else rel = num(sc.hold) ? sc.hold : 0;
      S.frames = Math.max(1, Math.ceil(rel * C.fps - 1e-6));
      const steps = sm.slides?.[sc.id] ?? [];
      S.steps = steps.map((st, k) => {
        let fadeStart = 0;
        let visible = 0;
        if (k > 0 && lines[st.revealAtLine]) {
          const L = lines[st.revealAtLine];
          if (st.at === 'end') {
            fadeStart = L.rel + (L.duration ?? 0);
            visible = fadeStart + C.stepCrossFade;
          } else {
            visible = Math.max(0, L.rel - C.revealBefore);
            fadeStart = Math.max(0, visible - C.stepCrossFade);
          }
        }
        return { file: join(slidesDir, st.file ?? ''), name: st.file, revealAtLine: st.revealAtLine, at: st.at, rel: { fadeStart, visible } };
      });
    } else {
      const R = recScene.get(sc.id);
      S.frames = R?.frames ?? 0;
      if (R) Object.assign(S, R.out);
      for (const L of lines) {
        const x = R?.lineRel.get(L.id);
        if (x) {
          L.rel = x.rel;
          L.from = x.from;
          L.markT = x.markT;
        }
      }
    }
    S.lines = lines.map((L) => L.id);
    frame += S.frames;
    scenes.push(S);
  }
  const totalFrames = frame;

  // Scene fades: when one side of a boundary is a slide scene, and at the start and the end.
  const fades = [];
  scenes.forEach((S, i) => {
    const prev = scenes[i - 1];
    const next = scenes[i + 1];
    S.fadeIn = !prev || prev.kind === 'slide' || S.kind === 'slide';
    S.fadeOut = !next || next.kind === 'slide' || S.kind === 'slide';
  });

  // Absolute times.
  const lines = [];
  for (const S of scenes) {
    S.start = r3(S.startFrame / C.fps);
    S.duration = r3(S.frames / C.fps);
    S.end = r3((S.startFrame + S.frames) / C.fps);
    if (S.fadeIn) fades.push({ scene: S.id, type: 'in', start: S.start, end: r3(S.start + C.sceneFade) });
    if (S.fadeOut) fades.push({ scene: S.id, type: 'out', start: r3(S.end - C.sceneFade), end: S.end });
    for (const id of S.lines) {
      const L = lineById.get(id);
      if (L.rel === undefined || L.duration === undefined) continue;
      L.start = S.startFrame / C.fps + L.rel;
      L.end = L.start + L.duration;
      lines.push(L);
      if (L.end > S.start + S.frames / C.fps + 1e-3)
        warn(`line ${id}: runs ${(L.end - S.end).toFixed(2)} s past the end of scene ${S.id} (ends ${fmtTime(L.end)}, scene ends ${fmtTime(S.end)})`);
      if (L.start < S.start - 1e-3) warn(`line ${id}: starts before its scene ${S.id}`);
    }
  }
  lines.sort((a, b) => a.start - b.start);
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1];
    const b = lines[i];
    const ov = a.end - b.start;
    if (ov > C.overlapTolerance)
      err(`lines overlap by ${ov.toFixed(3)} s: ${a.id} (${fmtTime(a.start)}-${fmtTime(a.end)}) and ${b.id} (starts ${fmtTime(b.start)})`);
  }

  const timeline = {
    version: 1,
    fps: C.fps,
    width: C.width,
    height: C.height,
    background: `#${background.slice(2)}`,
    capture,
    frames: totalFrames,
    duration: r3(totalFrames / C.fps),
    inputs: { script: resolve(opt.script), slides: slidesDir, voice: voiceDir, recording: recording?.dir ?? null },
    constants: { ...C },
    recording: recording
      ? { file: recording.file, duration: recording.duration, width: recording.width, height: recording.height, fps: recording.fps, matrix: recording.matrix, range: recording.range, pixFmt: recording.pixFmt }
      : null,
    scenes: scenes.map((S) => {
      const o = {
        id: S.id,
        chapter: S.chapter,
        kind: S.kind,
        start: S.start,
        end: S.end,
        duration: S.duration,
        startFrame: S.startFrame,
        frames: S.frames,
        fadeIn: S.fadeIn,
        fadeOut: S.fadeOut,
        lines: S.lines,
      };
      const off = S.startFrame / C.fps;
      if (S.steps)
        o.steps = S.steps.map((s) => ({ file: s.name, path: s.file, revealAtLine: s.revealAtLine, at: s.at, fadeStart: r3(off + s.rel.fadeStart), visible: r3(off + s.rel.visible) }));
      if (S.segments)
        o.segments = S.segments.map((g) => ({
          type: g.type,
          source: { start: r3(g.fa / C.fps), end: r3(g.fb / C.fps), startFrame: g.fa, endFrame: g.fb },
          speed: r3(g.speed),
          start: r3(off + g.outF / C.fps),
          end: r3(off + (g.outF + g.frames) / C.fps),
          frames: g.frames,
          outFrame: g.outF,
          view: g.view,
        }));
      if (S.bandItems) o.bandItems = S.bandItems.map((b) => ({ ...b, start: r3(off + b.start), end: r3(off + b.end) }));
      if (S.plates) o.plates = S.plates.map((p) => ({ ...p, start: r3(off + p.start), end: r3(off + p.end) }));
      return o;
    }),
    lines: lines.map((L) => ({
      id: L.id,
      scene: L.scene,
      speaker: L.speaker,
      name: L.name,
      text: L.text,
      file: L.file,
      start: r3(L.start),
      end: r3(L.end),
      duration: r3(L.duration),
      from: L.from,
      ...(L.markT !== undefined ? { markT: L.markT } : {}),
    })),
    fades,
    warnings,
  };
  // Keep precise values for rendering (not in timeline.json).
  const internal = { scenes, lines, background, capture, recording, rec, lineById };
  return { errors, warnings, timeline, internal };
}

async function loadRecording(mk, recDir, { err, warn }) {
  if (mk.version !== 1) warn(`marks: version is ${mk.version}, this tool reads version 1`);
  const R = mk.recording ?? {};
  if (!R.file) {
    err('marks: recording.file is missing');
    return null;
  }
  const file = join(recDir, R.file);
  if (!exists(file)) {
    err(`marks: recording file missing: ${file}`);
    return null;
  }
  let j;
  try {
    j = await ffprobeJson(file);
  } catch (e) {
    err(`marks: cannot read the recording ${file}: ${e.message}`);
    return null;
  }
  const v = j.streams.find((s) => s.codec_type === 'video');
  if (!v) {
    err(`marks: the recording has no video stream: ${file}`);
    return null;
  }
  const duration = +(j.format.duration ?? v.duration);
  const [fn, fd] = String(v.avg_frame_rate || v.r_frame_rate).split('/').map(Number);
  const fps = fd ? fn / fd : fn;
  if (R.width && R.width !== v.width) err(`marks: recording.width is ${R.width}, the file is ${v.width} wide`);
  if (R.height && R.height !== v.height) err(`marks: recording.height is ${R.height}, the file is ${v.height} high`);
  if (R.fps && Math.abs(R.fps - fps) > 0.05) warn(`marks: recording.fps is ${R.fps}, the file has ${fps.toFixed(3)} fps`);
  if (Math.abs(fps - C.fps) > 0.05) warn(`marks: the recording has ${fps.toFixed(3)} fps; frames are picked for ${C.fps} fps output`);

  // Colour: the file's tag wins, then recording.matrix, then BT.709.
  const pixFmt = v.pix_fmt;
  const isRgb = /^(rgb|bgr|gbr|argb|abgr|rgba|bgra|0rgb|rgb0|0bgr|bgr0)/.test(pixFmt);
  let matrix = null;
  if (!isRgb) {
    const cs = v.color_space;
    if (cs === 'bt709') matrix = 'bt709';
    else if (cs === 'smpte170m' || cs === 'bt470bg') matrix = 'bt601';
    else if (R.matrix === 'bt709' || R.matrix === 'bt601') matrix = R.matrix;
    else {
      matrix = 'bt709';
      warn(`marks: the recording has no colour matrix tag (color_space=${cs ?? 'unknown'}); BT.709 is assumed. Tag the file, or set recording.matrix to "bt601" or "bt709"`);
    }
  }
  const range = isRgb ? null : /^yuvj/.test(pixFmt) || v.color_range === 'pc' ? 'pc' : 'tv';

  const sources = {};
  for (const [name, s] of Object.entries(mk.sources ?? {})) {
    if (!rectOk(s)) {
      err(`marks: sources.${name} must be {x,y,w,h} with w and h above 0`);
      continue;
    }
    if (s.x < 0 || s.y < 0 || s.x + s.w > v.width || s.y + s.h > v.height)
      err(`marks: sources.${name} ${rectStr(s)} is outside the recording (${v.width}x${v.height})`);
    sources[name] = s;
  }
  if (!Object.keys(sources).length) err('marks: "sources" is empty');
  if (!Array.isArray(mk.marks) || !mk.marks.length) {
    err('marks: "marks" is missing or empty');
    return null;
  }
  const marks = mk.marks.map((m, i) => ({ ...m, idx: i }));
  return { dir: recDir, file, duration, width: v.width, height: v.height, fps, matrix, range, pixFmt, sources, marks };
}

function markName(m) {
  const what = m.type === 'line' || m.type === 'scene' ? ` ${m.id}` : m.type === 'plate' ? ` ${m.plate}` : m.type === 'overlay' ? ` ${m.overlay}` : m.type === 'view' ? ` ${m.layout}` : '';
  return `marks[${m.idx}] (${m.type}${what} at t=${num(m.t) ? m.t.toFixed(3) : m.t})`;
}

function computeRecorded({ recording, recordedScenes, lineById, rec, capture, png, err, warn, recScene }) {
  const { sources, duration: masterDur } = recording;
  const limit = masterDur + 1 / C.fps + EPS;

  // Per-mark checks.
  const marks = [];
  for (const m of recording.marks) {
    const n = markName(m);
    if (!MARK_TYPES.has(m.type)) {
      err(`${n}: unknown mark type "${m.type}"`);
      continue;
    }
    if (!num(m.t) || m.t < 0) {
      err(`${n}: "t" must be a number of seconds, 0 or more`);
      continue;
    }
    if (m.t > limit) err(`${n}: t=${m.t} is beyond the end of the recording (${masterDur.toFixed(3)} s)`);
    if ((m.type === 'timelapse' || m.type === 'cut' || m.type === 'overlay') && (!num(m.to) || m.to <= m.t)) {
      err(`${n}: "to" must be a number larger than t`);
      continue;
    }
    if (num(m.to) && m.to > limit) err(`${n}: to=${m.to} is beyond the end of the recording (${masterDur.toFixed(3)} s)`);
    if (m.type === 'view') {
      const parts = m.layout === 'full' ? [['', m]] : m.layout === 'split' ? [['a', m.a], ['b', m.b]] : null;
      if (!parts) {
        err(`${n}: layout must be "full" or "split", not "${m.layout}"`);
        continue;
      }
      if (m.layout === 'split' && !rec.split) err(`${n}: split view, but the slides manifest has no recorded.split`);
      let ok = true;
      for (const [k, p] of parts) {
        const lab = k ? `${n} part ${k}` : n;
        if (!p || !sources[p.source]) {
          err(`${lab}: unknown source "${p?.source}" (sources: ${Object.keys(sources).join(', ')})`);
          ok = false;
          continue;
        }
        const s = sources[p.source];
        if (p.crop !== undefined) {
          if (!rectOk(p.crop)) {
            err(`${lab}: crop must be {x,y,w,h} with w and h above 0`);
            ok = false;
          } else if (p.crop.x < 0 || p.crop.y < 0 || p.crop.x + p.crop.w > s.w || p.crop.y + p.crop.h > s.h) {
            err(`${lab}: crop ${rectStr(p.crop)} is outside source "${p.source}" (${s.w}x${s.h})`);
            ok = false;
          }
        }
      }
      if (!ok) continue;
    }
    if (m.type === 'plate') {
      if (!rec.plates?.[m.plate]) {
        err(`${n}: plate "${m.plate}" is not in the slides manifest (recorded.plates has: ${Object.keys(rec.plates ?? {}).join(', ') || 'nothing'})`);
        continue;
      }
      if (!num(m.dur) || m.dur <= 0) {
        err(`${n}: "dur" must be a number of seconds above 0`);
        continue;
      }
    }
    if (m.type === 'timelapse') {
      if (!num(m.dur) || m.dur <= 0) {
        err(`${n}: "dur" must be a number of seconds above 0`);
        continue;
      }
      const speed = (m.to - m.t) / m.dur;
      if (speed < 1 - EPS) {
        err(`${n}: speed ${speed.toFixed(3)} is below 1 (${(m.to - m.t).toFixed(3)} s of recording in ${m.dur} s); a time-lapse must not slow down`);
        continue;
      }
      if (!rec.timelapse) warn(`${n}: the slides manifest has no recorded.timelapse picture`);
      if (m.label !== undefined && !rec.notes?.[m.label]) warn(`${n}: label "${m.label}" has no picture in the slides manifest (recorded.notes): the plain time-lapse note shows`);
      for (const [k, x] of (m.lines ?? []).entries()) {
        if (!lineById.has(x?.id)) err(`${n} lines[${k}]: unknown line id "${x?.id}"`);
        if (!num(x?.at) || x.at < 0 || x.at >= m.dur) err(`${n} lines[${k}] (${x?.id}): "at" must be between 0 and dur (${m.dur})`);
      }
    }
    if (m.type === 'overlay' && !rec.overlays?.[m.overlay]) {
      err(`${n}: overlay "${m.overlay}" is not in the slides manifest (recorded.overlays has: ${Object.keys(rec.overlays ?? {}).join(', ') || 'nothing'})`);
      continue;
    }
    if (m.type === 'line' && !lineById.has(m.id)) {
      err(`${n}: unknown line id "${m.id}"`);
      continue;
    }
    if (m.type === 'scene' && !recordedScenes.some((s) => s.id === m.id)) {
      err(`${n}: "${m.id}" is not a recorded scene of the script`);
      continue;
    }
    marks.push(m);
  }
  marks.sort((a, b) => a.t - b.t || a.idx - b.idx);

  // Scene marks and order.
  const sceneMarks = marks.filter((m) => m.type === 'scene');
  const ends = marks.filter((m) => m.type === 'end');
  if (ends.length !== 1) err(`marks: there must be exactly one "end" mark (found ${ends.length})`);
  const end = ends[0];
  const seen = new Map();
  for (const m of sceneMarks) {
    if (seen.has(m.id)) err(`${markName(m)}: scene ${m.id} already has a scene mark (${markName(seen.get(m.id))})`);
    else seen.set(m.id, m);
  }
  for (const sc of recordedScenes) if (!seen.has(sc.id)) err(`scene ${sc.id}: recorded scene without a "scene" mark`);
  const order = recordedScenes.map((s) => s.id);
  let last = null;
  for (const m of sceneMarks) {
    if (last && order.indexOf(m.id) < order.indexOf(last.id))
      err(`scene marks out of script order: ${markName(m)} comes after ${markName(last)}, but the script has ${m.id} first`);
    last = m;
  }
  if (end && sceneMarks.length && end.t <= sceneMarks[sceneMarks.length - 1].t)
    err(`${markName(end)}: must come after the last scene mark (${markName(sceneMarks[sceneMarks.length - 1])})`);

  // Scene spans by time.
  const bounds = [...sceneMarks, ...(end ? [end] : [])].sort((a, b) => a.t - b.t);
  const spans = new Map();
  for (let i = 0; i < bounds.length - 1; i++) if (bounds[i].type === 'scene') spans.set(bounds[i].id, { S: bounds[i].t, E: bounds[i + 1].t, mark: bounds[i] });
  const spanAt = (t) => {
    for (const [id, sp] of spans) if (t >= sp.S - EPS && t < sp.E - EPS) return id;
    return null;
  };

  const views = marks.filter((m) => m.type === 'view');
  const viewAt = (t) => {
    let v = null;
    for (const m of views) if (m.t <= t + EPS) v = m;
    return v;
  };
  const cuts = marks.filter((m) => m.type === 'cut');
  const tls = marks.filter((m) => m.type === 'timelapse');

  // Line coverage.
  const where = new Map(); // line id -> [descriptions]
  const add = (id, d) => where.set(id, [...(where.get(id) ?? []), d]);
  for (const m of marks.filter((x) => x.type === 'line')) add(m.id, { mark: m, how: markName(m) });
  for (const m of tls) for (const x of m.lines ?? []) if (lineById.has(x.id)) add(x.id, { mark: m, tl: x, how: `${markName(m)} lines` });
  for (const sc of recordedScenes)
    sc.lines.forEach((_, i) => {
      const id = `${sc.id}.${i}`;
      const w = where.get(id) ?? [];
      if (w.length === 0) err(`line ${id}: recorded-scene line is neither marked nor in a time-lapse`);
      if (w.length > 1) err(`line ${id}: placed ${w.length} times: ${w.map((x) => x.how).join('; ')}`);
    });
  for (const [id, w] of where) {
    const L = lineById.get(id);
    for (const x of w) {
      const t = x.mark.t;
      if (L && !RECORDED.has(recordedScenes.find((s) => s.id === L.scene)?.kind)) {
        err(`${x.how}: line ${id} belongs to slide scene ${L.scene}; only recorded-scene lines take marks`);
        continue;
      }
      const sp = spanAt(t);
      if (L && sp !== L.scene) err(`${x.how}: line ${id} belongs to scene ${L.scene}, but the mark is ${sp ? `in scene ${sp}` : 'outside every recorded scene'}`);
    }
  }
  for (const m of marks.filter((x) => x.type === 'line')) {
    for (const c of cuts) if (m.t >= c.t - EPS && m.t < c.to - EPS) err(`${markName(m)}: inside the cut ${markName(c)} (to ${c.to})`);
    for (const c of tls) if (m.t >= c.t - EPS && m.t < c.to - EPS) err(`${markName(m)}: inside the time-lapse ${markName(c)} (to ${c.to}); put the line in the time-lapse "lines" list`);
  }
  for (const v of views)
    for (const c of tls) if (v.t > c.t + EPS && v.t < c.to - EPS) err(`${markName(v)}: a view change inside the time-lapse ${markName(c)} is not supported; move it to t=${c.t} or t=${c.to}`);
  for (const p of marks.filter((x) => x.type === 'plate'))
    for (const c of cuts) if (p.t >= c.t - EPS && p.t < c.to - EPS) err(`${markName(p)}: inside the cut ${markName(c)}`);

  // Segments for each scene.
  for (const sc of recordedScenes) {
    const sp = spans.get(sc.id);
    if (!sp) continue;
    const { S, E } = sp;
    const evs = [...cuts, ...tls].filter((m) => m.t < E - EPS && m.to > S + EPS).sort((a, b) => a.t - b.t);
    let bad = false;
    for (const m of evs)
      if (m.t < S - EPS || m.to > E + EPS) {
        err(`${markName(m)}: goes past the edge of scene ${sc.id} (${S.toFixed(3)}-${E.toFixed(3)}); a ${m.type} must stay inside one scene`);
        bad = true;
      }
    for (let i = 1; i < evs.length; i++)
      if (evs[i].t < evs[i - 1].to - EPS) {
        err(`${markName(evs[i])}: overlaps ${markName(evs[i - 1])}`);
        bad = true;
      }
    if (bad) continue;

    const segs = [];
    const viewOf = (t) => {
      const v = viewAt(t);
      if (!v) {
        err(`scene ${sc.id}: no view mark at or before t=${t.toFixed(3)}`);
        return null;
      }
      return v;
    };
    const pushNormal = (a, b) => {
      const cutsAt = views.filter((v) => v.t > a + EPS && v.t < b - EPS).map((v) => v.t);
      const pts = [a, ...cutsAt, b];
      for (let i = 0; i < pts.length - 1; i++) {
        const fa = sec2frames(pts[i]);
        const fb = sec2frames(pts[i + 1]);
        if (fb > fa) segs.push({ type: 'normal', fa, fb, frames: fb - fa, speed: 1, vmark: viewOf(pts[i]) });
      }
    };
    let pos = S;
    for (const m of evs) {
      if (m.t > pos + EPS) pushNormal(pos, m.t);
      if (m.type === 'timelapse') {
        const fa = sec2frames(m.t);
        const fb = sec2frames(m.to);
        const frames = Math.max(1, Math.round(m.dur * C.fps));
        segs.push({ type: 'timelapse', fa, fb, frames, speed: (fb - fa) / frames, vmark: viewOf(m.t), mark: m });
      }
      pos = Math.max(pos, m.to);
    }
    if (E > pos + EPS) pushNormal(pos, E);
    if (segs.some((g) => !g.vmark)) continue;

    let outF = 0;
    for (const g of segs) {
      g.outF = outF;
      outF += g.frames;
      g.view = viewSpec(g.vmark, sources, rec, capture);
    }
    if (segs.length && segs[segs.length - 1].fb > Math.round(masterDur * C.fps) + 1)
      err(`scene ${sc.id}: needs the recording up to ${(segs[segs.length - 1].fb / C.fps).toFixed(3)} s, the file has ${masterDur.toFixed(3)} s`);

    // Master time -> output seconds relative to the scene start. The parts of a scene
    // start and end on whole frames of the master, so a mark can fall less than one frame
    // before the first frame of a part (at the scene start, after a cut), or after the last
    // frame of the scene: it goes to that part's first frame, or to the scene end.
    const map = (t) => {
      for (const g of segs) {
        const a = g.fa / C.fps;
        const b = g.fb / C.fps;
        if (t >= a - EPS && t < b - EPS) return g.type === 'timelapse' ? g.outF / C.fps + (t - a) / g.speed : g.outF / C.fps + (t - a);
        if (t < a - EPS && a - t < FRAME + EPS) return g.outF / C.fps;
      }
      if (segs.length && t >= segs[segs.length - 1].fb / C.fps - EPS && t < E + EPS) return outF / C.fps;
      return null;
    };
    // A mark in a cut has its own error; any other mark that has no place is an error here,
    // so that no line and no plate is left out without a message.
    const inCut = (m) => cuts.some((c) => m.t >= c.t - EPS && m.t < c.to - EPS);
    const lineRel = new Map();
    for (const m of marks.filter((x) => x.type === 'line' && lineById.get(x.id)?.scene === sc.id)) {
      const r = map(m.t);
      if (r !== null) lineRel.set(m.id, { rel: r, from: 'mark', markT: m.t });
      else if (m.t >= S - EPS && m.t < E + EPS && !inCut(m)) err(`${markName(m)}: no frame of scene ${sc.id} is at this time; the line has no place in the video`);
    }
    for (const g of segs.filter((x) => x.type === 'timelapse'))
      for (const x of g.mark.lines ?? [])
        if (lineById.get(x.id)?.scene === sc.id) lineRel.set(x.id, { rel: g.outF / C.fps + x.at, from: 'timelapse', markT: g.mark.t });

    const durS = outF / C.fps;
    const plates = [];
    for (const m of marks.filter((x) => x.type === 'plate' && x.t >= S - EPS && x.t < E - EPS)) {
      const a = map(m.t);
      if (a === null) {
        if (!inCut(m)) err(`${markName(m)}: no frame of scene ${sc.id} is at this time; the plate has no place in the video`);
        continue;
      }
      let b = a + m.dur;
      if (b > durS + EPS) {
        warn(`${markName(m)}: runs past the end of scene ${sc.id}; it is cut at the scene end`);
        b = durS;
      }
      // No fade at an edge of the scene: there the scene's own fade or cut applies.
      plates.push({ key: m.plate, file: png(rec.plates[m.plate], `plate ${m.plate}`), start: a, end: b, fadeIn: a > FRAME / 2, fadeOut: b < durS - FRAME / 2, mark: m.idx });
    }

    const bandItems = [{ what: 'band', file: png(rec.bands?.[sc.id], `band of scene ${sc.id}`), start: 0, end: durS }];
    const push = (what, file, a, b) => {
      const lastI = bandItems[bandItems.length - 1];
      if (lastI.what === what && Math.abs(lastI.end - a) < EPS) lastI.end = b;
      else bandItems.push({ what, file, start: a, end: b });
    };
    for (const g of segs) {
      const a = g.outF / C.fps;
      const b = (g.outF + g.frames) / C.fps;
      if (g.view.layout === 'full' && rec.who?.[g.view.source]) push(`who.${g.view.source}`, png(rec.who[g.view.source], `recorded.who.${g.view.source}`), a, b);
    }
    for (const g of segs.filter((x) => x.type === 'timelapse')) {
      // A labelled time-lapse shows its own note (the label of the cut and the time it removes).
      const note = g.mark.label !== undefined && rec.notes?.[g.mark.label];
      if (note) push(`note.${g.mark.label}`, png(note, `recorded.notes["${g.mark.label}"]`), g.outF / C.fps, (g.outF + g.frames) / C.fps);
      else if (rec.timelapse) push('timelapse', png(rec.timelapse, 'recorded.timelapse'), g.outF / C.fps, (g.outF + g.frames) / C.fps);
    }
    // Overlays (a label over the frame from t to "to", master times): across cuts and
    // time-lapses, and across scenes (each scene shows its part). A time in a cut maps to the
    // end of the cut.
    const mapClamp = (t) => {
      if (t <= S + EPS) return 0;
      if (t >= E - EPS) return durS;
      const r = map(t);
      if (r !== null) return r;
      const c = cuts.find((x) => t >= x.t - EPS && t < x.to - EPS);
      return c ? (c.to >= E - EPS ? durS : map(c.to)) : null;
    };
    for (const m of marks.filter((x) => x.type === 'overlay' && x.t < E - EPS && x.to > S + EPS)) {
      const a = mapClamp(m.t);
      const b = mapClamp(m.to);
      if (a === null || b === null) {
        err(`${markName(m)}: no frame of scene ${sc.id} is at its start or end`);
        continue;
      }
      if (b > a) bandItems.push({ what: `overlay.${m.overlay}`, file: png(rec.overlays[m.overlay], `recorded.overlays.${m.overlay}`), start: a, end: b });
    }

    recScene.set(sc.id, {
      frames: outF,
      lineRel,
      out: { segments: segs, plates, bandItems, srcSpan: { start: S, end: E } },
    });
  }
}

function viewSpec(m, sources, rec, capture) {
  const part = (p, box) => {
    const s = sources[p.source];
    const crop = p.crop ?? { x: 0, y: 0, w: s.w, h: s.h };
    const abs = { x: s.x + crop.x, y: s.y + crop.y, w: crop.w, h: crop.h };
    return { source: p.source, crop, master: abs, place: fit(crop.w, crop.h, box) };
  };
  if (m.layout === 'full') return { layout: 'full', mark: m.idx, ...part(m, capture) };
  const holes = rec.split?.holes ?? {};
  return {
    layout: 'split',
    mark: m.idx,
    frame: rec.split?.file,
    a: part(m.a, holes.a),
    b: part(m.b, holes.b),
  };
}

export function sceneTable(tl) {
  const rows = [['#', 'scene', 'kind', 'start', 'length', 'lines', 'chapter']];
  tl.scenes.forEach((s, i) => rows.push([String(i), s.id, s.kind, fmtTime(s.start), s.duration.toFixed(3), String(s.lines.length), s.chapter]));
  const w = rows[0].map((_, c) => Math.max(...rows.map((r) => r[c].length)));
  return rows.map((r) => r.map((x, c) => (c === 3 || c === 4 ? x.padStart(w[c]) : x.padEnd(w[c]))).join('  ')).join('\n');
}
