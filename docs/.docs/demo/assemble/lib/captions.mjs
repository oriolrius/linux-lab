// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// WebVTT captions: at most C.cueRows rows of C.cueChars characters in a cue.

import { C } from './common.mjs';

const len = (s) => [...s].length;

// Wrap into at most `rows` rows with balanced lengths; null when it does not fit.
export function wrap(text, rows = C.cueRows, max = C.cueChars) {
  if (len(text) <= max) return [text];
  if (rows < 2) return null;
  const words = text.split(' ');
  let best = null;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ');
    const rest = wrap(words.slice(i).join(' '), rows - 1, max);
    if (len(a) > max || !rest) continue;
    const worst = Math.max(len(a), ...rest.map(len));
    if (!best || worst < best.worst) best = { worst, rows: [a, ...rest] };
  }
  return best?.rows ?? null;
}

const fits = (t) => wrap(t) !== null;

function splitKeep(text, re) {
  return text.split(re).map((s) => s.trim()).filter(Boolean);
}

// Split by words into the fewest chunks that fit, with balanced lengths.
function byWords(text) {
  const words = text.split(' ');
  for (let k = 2; k <= words.length; k++) {
    const total = len(text);
    const chunks = [];
    let start = 0;
    for (let c = 1; c <= k; c++) {
      let end = words.length;
      if (c < k) {
        // The word boundary nearest to c/k of the characters.
        const goal = (total * c) / k;
        let acc = 0;
        end = start + 1;
        for (let i = start; i < words.length - (k - c); i++) {
          acc = len(words.slice(0, i + 1).join(' '));
          end = i + 1;
          if (acc >= goal) break;
        }
      }
      chunks.push(words.slice(start, end).join(' '));
      start = end;
    }
    if (chunks.every(fits) && start === words.length) return chunks;
  }
  return words; // one word longer than a row: it stays on its own
}

function pack(pieces, next) {
  const out = [];
  let cur = '';
  for (const p of pieces) {
    if (!fits(p)) {
      if (cur) out.push(cur);
      cur = '';
      out.push(...next(p));
      continue;
    }
    const cand = cur ? `${cur} ${p}` : p;
    if (fits(cand)) cur = cand;
    else {
      out.push(cur);
      cur = p;
    }
  }
  if (cur) out.push(cur);
  return out;
}

// Split a caption into cue texts: sentences, then clauses, then words.
export function chunk(text) {
  text = text.replace(/\s+/g, ' ').trim();
  if (fits(text)) return [text];
  const clauses = (s) => {
    const parts = splitKeep(s, /(?<=[,;:—–])\s+/);
    return parts.length > 1 ? pack(parts, byWords) : byWords(s);
  };
  return pack(splitKeep(text, /(?<=[.!?…]["”’]?)\s+/), clauses);
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function ts(s) {
  const ms = Math.round(Math.max(0, s) * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const sec = Math.floor((ms % 60000) / 1000);
  const r = ms % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(r).padStart(3, '0')}`;
}

// lines: sorted by start, with { name, text, start, end }.
export function buildCues(lines) {
  const cues = [];
  lines.forEach((L, i) => {
    const parts = chunk(L.text);
    const total = parts.reduce((a, p) => a + len(p), 0);
    const D = L.end - L.start;
    let acc = 0;
    const nextStart = lines[i + 1]?.start ?? Infinity;
    parts.forEach((p, k) => {
      const a = L.start + (D * acc) / total;
      acc += len(p);
      const b = k === parts.length - 1 ? Math.min(L.end + C.cueTail, nextStart) : L.start + (D * acc) / total;
      cues.push({ line: L.id, name: L.name, start: a, end: b, rows: wrap(p) ?? [p] });
    });
  });
  return cues;
}

export function toVtt(cues) {
  const body = cues.map((c, i) => `${i + 1}\n${ts(c.start)} --> ${ts(c.end)}\n<v ${esc(c.name)}>${c.rows.map(esc).join('\n')}`);
  return `WEBVTT\n\n${body.join('\n\n')}\n`;
}
