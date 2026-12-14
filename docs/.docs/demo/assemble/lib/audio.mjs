// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Voice track: decode each line, fade it, match the speakers, place the
// lines at their output times, then bring the track to the loudness target.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { C, run, floatWav, pool } from './common.mjs';

async function decode(file) {
  const { stdout } = await run('ffmpeg', ['-v', 'error', '-nostdin', '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', String(C.audioRate), '-f', 'f32le', '-'], {
    stdoutBuffer: true,
  });
  const copy = Buffer.from(stdout);
  return new Float32Array(copy.buffer, copy.byteOffset, copy.length / 4);
}

// Integrated loudness (LUFS) and true peak (dBTP) of a file, by ffmpeg ebur128.
export async function measure(file, stream = 'a:0') {
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostdin', '-nostats', '-i', file, '-map', `0:${stream}`, '-af', 'ebur128=peak=true:framelog=verbose', '-f', 'null', '-']);
  const sum = stderr.slice(stderr.lastIndexOf('Summary:'));
  const I = /I:\s+(-?[\d.]+|-inf)\s+LUFS/.exec(sum);
  const P = /Peak:\s+(-?[\d.]+|-inf)\s+dBFS/.exec(sum);
  if (!I || !P) throw new Error(`cannot read the ebur128 summary of ${file}`);
  const n = (s) => (s === '-inf' ? -Infinity : +s);
  return { I: n(I[1]), TP: n(P[1]) };
}

const db = (x) => Math.pow(10, x / 20);

/**
 * lines: [{ id, speaker, file, start }] with start in seconds on the track.
 * Returns { wav, report }.
 */
export async function buildVoice(lines, totalSamples, work, onWarn) {
  const fadeN = Math.round(C.lineFade * C.audioRate);
  const pcm = await pool(lines, 8, async (L) => {
    const s = await decode(L.file);
    const n = s.length;
    const f = Math.min(fadeN, Math.floor(n / 2));
    for (let i = 0; i < f; i++) {
      const g = i / f;
      s[i] *= g;
      s[n - 1 - i] *= g;
    }
    return s;
  });

  // One gain for each speaker.
  const speakers = {};
  for (const [i, L] of lines.entries()) (speakers[L.speaker] ??= []).push(pcm[i]);
  const report = { speakers: {}, track: {} };
  const gains = {};
  for (const [sp, parts] of Object.entries(speakers)) {
    const len = parts.reduce((a, p) => a + p.length, 0);
    const all = new Float32Array(len);
    let o = 0;
    for (const p of parts) {
      all.set(p, o);
      o += p.length;
    }
    const f = join(work, `speaker-${sp}.wav`);
    writeFileSync(f, floatWav(all, C.audioRate));
    const m = await measure(f);
    let gain = Number.isFinite(m.I) ? C.speakerRef - m.I : 0;
    if (Math.abs(gain) > 20) onWarn(`speaker ${sp}: loudness ${m.I} LUFS needs ${gain.toFixed(1)} dB; check the voice files`);
    gains[sp] = gain;
    report.speakers[sp] = { lines: parts.length, measuredLufs: m.I, gainDb: +gain.toFixed(2) };
  }

  // Place the lines.
  const track = new Float32Array(totalSamples);
  for (const [i, L] of lines.entries()) {
    const at = Math.round(L.start * C.audioRate);
    const g = db(gains[L.speaker]);
    const s = pcm[i];
    const end = Math.min(totalSamples, at + s.length);
    if (at + s.length > totalSamples) onWarn(`line ${L.id}: cut by ${((at + s.length - totalSamples) / C.audioRate).toFixed(3)} s at the end of the video`);
    for (let j = Math.max(0, at); j < end; j++) track[j] += s[j - at] * g;
  }
  // The same signal on both channels; loudness is measured on this stereo track.
  const stereo = (gainDb) => {
    const g = db(gainDb);
    const st = new Float32Array(totalSamples * 2);
    for (let j = 0; j < totalSamples; j++) st[2 * j] = st[2 * j + 1] = track[j] * g;
    return floatWav(st, C.audioRate, 2);
  };
  const raw = join(work, 'voice-raw.wav');
  writeFileSync(raw, stereo(0));
  const m0 = await measure(raw);
  report.track.before = m0;

  // Whole-track gain; a true-peak limiter only when the gain alone breaks the peak target.
  let gain = C.targetLufs - m0.I;
  const out = join(work, 'voice.wav');
  if (m0.TP + gain <= C.targetTruePeak - 0.5) {
    writeFileSync(out, stereo(gain));
    report.track.limiter = false;
  } else {
    const delay = Math.round((C.limiterAttackMs / 1000) * C.audioRate);
    let m;
    for (let it = 0; it < 5; it++) {
      const chain = [
        `volume=${gain.toFixed(3)}dB`,
        'aresample=192000',
        `alimiter=limit=${db(C.limiterCeiling).toFixed(5)}:attack=${C.limiterAttackMs}:release=50:level=0`,
        `aresample=${C.audioRate}`,
        `atrim=start_sample=${delay}`,
        'asetpts=PTS-STARTPTS',
        `apad=whole_len=${totalSamples}`,
        `atrim=end_sample=${totalSamples}`,
      ].join(',');
      await run('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-i', raw, '-af', chain, '-c:a', 'pcm_f32le', out]);
      m = await measure(out);
      if (Math.abs(m.I - C.targetLufs) <= 0.2) break;
      gain += C.targetLufs - m.I;
    }
    report.track.limiter = true;
  }
  report.track.gainDb = +gain.toFixed(2);
  report.track.after = await measure(out);
  return { wav: out, report };
}
