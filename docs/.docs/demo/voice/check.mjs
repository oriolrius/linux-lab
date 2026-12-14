#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Checks the voice lines that tts.mjs made, because nobody listens to all of
// them: each WAV goes to VoiceStudio's speech-to-text and the words that come
// back are compared with the words of the line. It also measures the silence
// at the start and at the end of each file, and the pace in syllables a second
// (words a minute misleads: a line of short words looks fast). A calm
// explanation has 3.5 to 4.5 syllables a second; VoxCPM2 with tempo 0.8 gives
// 3.1 to 4.8.
//
//   node check.mjs [VOICE_DIR | --video SLUG] [--max-wer 0.12] [--max-pace 5] [--url URL]
//   (VOICE_DIR default: /var/tmp/linuxlab-demo/<slug>/voice, slug default linux-lab-demo)
//
// One request at a time, as in tts.mjs, and never while tts.mjs runs (it
// stops when the lock of tts.mjs is there). Writes check.json next to the
// manifest. Exit code 1 when a line is above --max-wer or --max-pace. To fix
// a line, give it another seed in the "lines" part of the video's voices.json
// (../videos/<slug>/voices.json) and run tts.mjs again.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { video, videoOption } from '../tools/video.mjs'

const args = process.argv.slice(2)
const V = video(videoOption(args))
const opt = (name, def) => { const i = args.indexOf(name); return i < 0 ? def : args.splice(i, 2)[1] }
const maxWer = Number(opt('--max-wer', '0.12'))
const maxPace = Number(opt('--max-pace', '5'))
const url = opt('--url', 'http://127.0.0.1:3900')
const dir = resolve(args[0] ?? V.voice)
if (!existsSync(join(dir, 'manifest.json'))) { console.error(`check.mjs: no manifest.json in ${dir}`); process.exit(2) }
if (existsSync(join(dir, '.tts.lock'))) { console.error('check.mjs: tts.mjs runs (lock file); VoiceStudio takes one request at a time'); process.exit(2) }

const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))

// Words as speech-to-text writes them: lower case, no punctuation, numbers and
// the few technical words in one spelling.
const SAME = [
  [/\beighty[ -]eighty\b/g, '8080'], [/\beighty\b/g, '80'], [/\bengine ?x\b/g, 'nginx'], [/\bsoo ?doo?h?\b/g, 'sudo'],
  [/\bi will\b/g, "i'll"], [/\bthat is\b/g, "that's"], [/\bhere is\b/g, "here's"], [/\blet us\b/g, "let's"], [/\bthere is\b/g, "there's"],
  [/\bit is\b/g, "it's"], [/\bokay\b/g, 'ok'], [/\blina\b/g, 'lena'], [/\bdocker hub\b/g, 'dockerhub'], [/\bhello world\b/g, 'hello world']
]
function words (text) {
  let t = text.toLowerCase().replace(/[’‘]/g, "'").replace(/[“”"]/g, ' ').replace(/[^a-z0-9' ]+/g, ' ')
  for (const [re, to] of SAME) t = t.replace(re, to)
  return t.split(/\s+/).filter(Boolean)
}
// A rough count of English syllables: groups of vowels, without a silent ending.
function syllables (text) {
  let n = 0
  for (const word of text.split(/\s+/)) {
    let w = word.toLowerCase().replace(/[^a-z]/g, '')
    if (!w) { if (/\d/.test(word)) n += word.replace(/\D/g, '').length; continue }
    if (w.length <= 3) { n += 1; continue }
    w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '')
    n += Math.max(1, (w.match(/[aeiouy]{1,2}/g) || []).length)
  }
  return n
}
function distance (a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  }
  return d[a.length][b.length]
}

// 16-bit PCM WAV: seconds of silence (below -45 dBFS) at the start and at the end.
function edges (buf) {
  let p = 12; let fmt = null; let data = null
  while (p + 8 <= buf.length) {
    const id = buf.toString('ascii', p, p + 4); const size = buf.readUInt32LE(p + 4)
    if (id === 'fmt ') fmt = { channels: buf.readUInt16LE(p + 10), rate: buf.readUInt32LE(p + 12), bits: buf.readUInt16LE(p + 22) }
    if (id === 'data') { data = { start: p + 8, size: Math.min(size, buf.length - p - 8) }; break }
    p += 8 + size + (size % 2)
  }
  if (!fmt || !data || fmt.bits !== 16) return null
  const step = 2 * fmt.channels; const n = Math.floor(data.size / step); const limit = 32768 * 10 ** (-45 / 20)
  let first = -1; let last = -1; let peak = 0
  for (let i = 0; i < n; i++) {
    const v = Math.abs(buf.readInt16LE(data.start + i * step))
    if (v > peak) peak = v
    if (v > limit) { if (first < 0) first = i; last = i }
  }
  return { seconds: n / fmt.rate, lead: first < 0 ? null : first / fmt.rate, tail: last < 0 ? null : (n - 1 - last) / fmt.rate, peakDb: 20 * Math.log10(Math.max(peak, 1) / 32768) }
}

const out = []
let bad = 0
for (const line of Object.values(manifest.lines)) {
  const buf = readFileSync(join(dir, line.file))
  const form = new FormData()
  form.append('file', new Blob([buf], { type: 'audio/wav' }), line.file)
  form.append('model', 'whisper-1')
  form.append('language', 'en')
  form.append('response_format', 'json')
  let heard = ''
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch(`${url}/v1/audio/transcriptions`, { method: 'POST', body: form, signal: AbortSignal.timeout(600_000) })
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`)
      heard = (await r.json()).text ?? ''
      break
    } catch (e) {
      if (attempt === 3) { console.error(`check.mjs: ${line.id}: ${e.message}`); process.exit(2) }
      await new Promise((resolve) => setTimeout(resolve, 15_000))
    }
  }
  const want = words(line.spoken ?? line.text); const got = words(heard)
  const wer = distance(want, got) / Math.max(want.length, 1)
  const e = edges(buf)
  const row = { id: line.id, speaker: line.speaker, seconds: e?.seconds ?? line.seconds, pace: e ? Number((syllables(line.spoken ?? line.text) / (e.seconds - (e.lead ?? 0) - (e.tail ?? 0))).toFixed(2)) : null, lead: e?.lead, tail: e?.tail, peakDb: e?.peakDb, wer: Number(wer.toFixed(3)), text: line.text, heard: heard.trim() }
  out.push(row)
  const off = wer > maxWer || (row.pace ?? 0) > maxPace
  const flag = off ? 'CHECK' : 'ok   '
  if (off) bad++
  console.log(`${flag} ${row.id.padEnd(28)} ${String(row.seconds.toFixed(2)).padStart(6)} s  ${(row.pace ?? 0).toFixed(2)} syl/s  lead ${(row.lead ?? 0).toFixed(2)}  tail ${(row.tail ?? 0).toFixed(2)}  wer ${row.wer.toFixed(2)}${wer > 0 ? `  heard: ${row.heard}` : ''}`)
}
writeFileSync(join(dir, 'check.json'), `${JSON.stringify(out, null, 2)}\n`)
const total = out.reduce((a, r) => a + r.seconds, 0)
console.log(`${out.length} lines, ${total.toFixed(1)} s of voice, ${bad} to check (wer above ${maxWer} or pace above ${maxPace} syl/s)`)
process.exit(bad ? 1 : 0)
