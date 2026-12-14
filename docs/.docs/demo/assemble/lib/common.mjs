// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Constants, process helpers, probing and WAV/PNG header readers.

import { spawn } from 'node:child_process';
import { openSync, readSync, closeSync, statSync, existsSync } from 'node:fs';

// All timing and format constants live here.
export const C = {
  fps: 30,
  width: 1920,
  height: 1080,
  audioRate: 48000,
  // Slide scenes: lead before the first line, gap between lines, tail after the last.
  slideLead: 0.6,
  slideGap: 0.45,
  slideTail: 0.9,
  // A slide step is fully visible this long before its line starts.
  revealBefore: 0.15,
  stepCrossFade: 0.25,
  sceneFade: 0.2,
  plateFade: 0.15,
  lineFade: 0.005,
  overlapTolerance: 0.02,
  wavTolerance: 0.05,
  // Captions.
  cueTail: 0.2,
  cueRows: 2,
  cueChars: 42,
  // Loudness.
  speakerRef: -16,
  targetLufs: -16,
  targetTruePeak: -1.5,
  limiterCeiling: -2.2, // dBTP aimed at by the limiter, under the target for AAC overshoot
  limiterAttackMs: 5,
  // Final encode.
  crf: 21,
  crfStep: 2,
  maxCrf: 29,
  preset: 'slow',
  gop: 60,
  audioBitrate: '160k',
  maxMb: 25,
  // Intermediate scene files.
  midCrf: 12,
  midPreset: 'veryfast',
  // Draft.
  draftWidth: 960,
  draftHeight: 540,
  draftCrf: 23,
  draftPreset: 'fast',
  narratorName: 'Narrator',
};

export const FRAME = 1 / C.fps;

export function sec2frames(s) {
  return Math.round(s * C.fps + 1e-9);
}

export function r3(x) {
  return Math.round(x * 1000) / 1000;
}

export function fmtTime(s) {
  const neg = s < 0;
  s = Math.abs(s);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${neg ? '-' : ''}${m}:${rest.toFixed(3).padStart(6, '0')}`;
}

let verbose = false;
export function setVerbose(v) { verbose = v; }
export const log = (...a) => console.log(...a);
export const vlog = (...a) => { if (verbose) console.log(...a); };

// Run a command; resolve with { code, stdout, stderr }. Reject on spawn errors only.
export function run(cmd, args, { input, stdoutBuffer = false, allowFail = false } = {}) {
  return new Promise((resolve, reject) => {
    vlog(`$ ${cmd} ${args.map((a) => (/[\s'"()\[\];,]/.test(a) ? JSON.stringify(a) : a)).join(' ')}`);
    const p = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const out = [];
    const err = [];
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => err.push(d));
    p.on('error', (e) => reject(new Error(`cannot run ${cmd}: ${e.message}`)));
    p.on('close', (code) => {
      const stdout = stdoutBuffer ? Buffer.concat(out) : Buffer.concat(out).toString();
      const stderr = Buffer.concat(err).toString();
      if (code !== 0 && !allowFail) {
        const tail = stderr.split('\n').filter(Boolean).slice(-15).join('\n');
        reject(new Error(`${cmd} failed (exit ${code}):\n${tail}`));
      } else resolve({ code, stdout, stderr });
    });
    if (input) p.stdin.end(input);
    else p.stdin.end();
  });
}

export async function ffprobeJson(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
  return JSON.parse(stdout);
}

// Simple worker pool.
export async function pool(items, size, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

function readHead(file, n) {
  const fd = openSync(file, 'r');
  try {
    const size = statSync(file).size;
    const buf = Buffer.alloc(Math.min(n, size));
    readSync(fd, buf, 0, buf.length, 0);
    return { buf, size };
  } finally {
    closeSync(fd);
  }
}

// PNG size and colour type from the IHDR chunk; null when the file is not a PNG.
export function pngInfo(file) {
  const { buf } = readHead(file, 33);
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47 || buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  const colorType = buf[25];
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), alpha: colorType === 4 || colorType === 6 };
}

// WAV format and duration from the header; null when the header cannot be read.
export function wavInfo(file) {
  const { buf, size } = readHead(file, 1 << 16);
  if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return null;
  let p = 12;
  let fmt = null;
  while (p + 8 <= buf.length) {
    const id = buf.toString('ascii', p, p + 4);
    const len = buf.readUInt32LE(p + 4);
    if (id === 'fmt ') {
      fmt = {
        format: buf.readUInt16LE(p + 8),
        channels: buf.readUInt16LE(p + 10),
        rate: buf.readUInt32LE(p + 12),
        blockAlign: buf.readUInt16LE(p + 20),
        bits: buf.readUInt16LE(p + 22),
      };
    } else if (id === 'data') {
      if (!fmt) return null;
      let dataLen = len;
      const avail = size - (p + 8);
      if (dataLen === 0 || dataLen === 0xffffffff || dataLen > avail) dataLen = avail;
      const frames = Math.floor(dataLen / fmt.blockAlign);
      return { ...fmt, frames, seconds: frames / fmt.rate };
    }
    p += 8 + len + (len & 1);
  }
  return null;
}

// Write a 32-bit float WAV (samples interleaved when channels > 1).
export function floatWav(samples, rate, channels = 1) {
  const data = Buffer.from(samples.buffer, samples.byteOffset, samples.length * 4);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(3, 20); // IEEE float
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 4 * channels, 28);
  h.writeUInt16LE(4 * channels, 32);
  h.writeUInt16LE(32, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

export function exists(f) {
  return existsSync(f);
}
