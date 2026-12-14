#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
//
// Voices for the demo video: lines of dialogue in, one WAV file per line out.
//
//   node tts.mjs lines.json [--video SLUG] [--out DIR]
//
// lines.json:  [ { "id": "n01", "speaker": "NARRATOR", "text": "..." }, ... ]
// voices.json (next to this file) maps NARRATOR, TEACHER and STUDENT to a
// VoiceStudio profile and its parameters, and holds the pronunciation spellings.
// It is shared by all videos. LLDEMO_VOICE_<SPEAKER> in the environment (for example
// LLDEMO_VOICE_NARRATOR) gives that speaker another profile of your VoiceStudio. The "lines" of the video's own voices.json
// (../videos/<slug>/voices.json, optional) give one line another seed or tempo:
// { "lines": { "<id>": { "seed": 7 } } } (another seed is another reading of the
// same voice: use it when check.mjs flags a line), or { "say": "..." }: the text
// for the voice only (the caption keeps the script text). They go over the "lines" of
// the shared file, so the ids of two videos never meet.
//
// The lines go to VoiceStudio ONE AT A TIME: two requests at once deadlock it
// (HTTP 503 after 300 s) or give 429. A lock file stops a second run too.
// A line whose text and voice have not changed is not synthesized again.

import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { video, videoOption } from '../tools/video.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const MAX_TRIES = 3
const WAIT_S = [10, 30].map((s) => s * Number(process.env.TTS_WAIT_SCALE ?? 1)) // seconds before try 2 and try 3 (TTS_WAIT_SCALE=0 in tests)

function usage () {
  console.error(`Usage: node tts.mjs <lines.json> [--video SLUG] [--out DIR] [--voices voices.json] [--manifest FILE] [--url URL] [--force] [--dry-run]

  --video SLUG      the video (default linux-lab-demo): its voices.json line overrides, its output folder
  --out DIR         where the WAV files go (default: /var/tmp/linuxlab-demo/<slug>/voice)
  --manifest FILE   default: <out>/manifest.json
  --voices FILE     default: voices.json next to tts.mjs
  --url URL         VoiceStudio base URL (default: voices.json "url", else http://127.0.0.1:3900)
  --force           synthesize every line again
  --dry-run         show what would be synthesized, send nothing`)
  process.exit(2)
}

function parseArgs (argv) {
  const a = { force: false, dry: false }
  const rest = []
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    if (k === '--out') a.out = argv[++i]
    else if (k === '--manifest') a.manifest = argv[++i]
    else if (k === '--voices') a.voices = argv[++i]
    else if (k === '--url') a.url = argv[++i]
    else if (k === '--force') a.force = true
    else if (k === '--dry-run') a.dry = true
    else if (k === '-h' || k === '--help') usage()
    else if (k.startsWith('--')) { console.error(`Unknown option ${k}`); usage() } else rest.push(k)
  }
  if (rest.length !== 1) usage()
  a.lines = rest[0]
  return a
}

function fail (msg) {
  console.error(`tts.mjs: ${msg}`)
  process.exit(1)
}

const readJson = (f) => {
  try { return JSON.parse(readFileSync(f, 'utf8')) } catch (e) { return fail(`cannot read ${f}: ${e.message}`) }
}
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000))
const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16)

// ---- the text as it is spoken --------------------------------------------

/** Apply the pronunciation spellings, in order, whole words only, case-sensitive
 *  unless the rule has "ci": true. The line's original text stays in the manifest. */
export function spoken (text, rules = []) {
  let t = text
  for (const r of rules) {
    const esc = r.from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(`(?<![\\w])${esc}(?![\\w])`, r.ci ? 'gi' : 'g')
    t = t.replace(re, r.to)
  }
  return t
}

// ---- WAV --------------------------------------------------------------------

/** Rate, channels, bits and duration of a PCM WAV. Tolerates a streamed header
 *  (data size 0 or 0xFFFFFFFF) by using the rest of the file. */
export function wavInfo (buf) {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('the answer is not a WAV file')
  }
  let off = 12; let fmt = null
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4)
    let size = buf.readUInt32LE(off + 4)
    const body = off + 8
    if (id === 'fmt ') {
      fmt = { format: buf.readUInt16LE(body), channels: buf.readUInt16LE(body + 2), rate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) }
    } else if (id === 'data') {
      if (!fmt) throw new Error('WAV data before fmt')
      if (size === 0 || size === 0xffffffff || body + size > buf.length) size = buf.length - body
      const frames = size / (fmt.channels * fmt.bits / 8)
      return { ...fmt, frames, seconds: frames / fmt.rate }
    }
    off = body + size + (size % 2)
  }
  throw new Error('WAV without a data chunk')
}

// ---- VoiceStudio ----------------------------------------------------------------

async function synth (url, body) {
  const ctl = AbortSignal.timeout(900_000)
  const res = await fetch(`${url}/v1/audio/speech`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl
  })
  if (!res.ok) {
    const e = new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 300)}`)
    e.status = res.status
    throw e
  }
  const buf = Buffer.from(await res.arrayBuffer())
  const info = wavInfo(buf)
  if (info.seconds < 0.2) throw new Error(`the audio is only ${info.seconds.toFixed(2)} s long`)
  return { buf, info }
}

function requestBody (voice, text) {
  // `speed` is sent only when the voice sets it: VoxCPM2 ignores it.
  const { profile, model, language, seed, num_step: numStep, guidance_scale: gs, speed, description, instruct } = voice
  const b = { model, input: text, voice: profile, language: language || 'en', response_format: 'wav' }
  if (seed != null) b.seed = seed
  if (numStep != null) b.num_step = numStep
  if (gs != null) b.guidance_scale = gs
  if (speed != null) b.speed = speed
  if (description) b.description = description
  if (instruct) b.instruct = instruct
  return b
}

// ---- lock: never two runs at once ------------------------------------------------

function takeLock (file) {
  for (let i = 0; i < 2; i++) {
    try { closeSync(openSync(file, 'wx')); writeFileSync(file, String(process.pid)); return } catch (e) {
      if (e.code !== 'EEXIST') throw e
      const pid = Number(readFileSync(file, 'utf8'))
      let alive = false
      try { process.kill(pid, 0); alive = pid > 0 } catch { alive = false }
      if (alive) return fail(`another tts.mjs (pid ${pid}) is running; VoiceStudio takes one request at a time. Lock: ${file}`)
      unlinkSync(file) // stale lock
    }
  }
  return fail(`cannot take the lock ${file}`)
}

// ---- tempo (optional) -----------------------------------------------------------
// VoxCPM2 ignores the request's "speed", so a voice can set "tempo" (0.5 to 2.0) in
// voices.json: ffmpeg slows or speeds the finished WAV without changing the pitch.

function applyTempo (buf, tempo, rate) {
  const out = execFileSync('ffmpeg', ['-v', 'error', '-f', 'wav', '-i', 'pipe:0', '-af', `atempo=${tempo}`,
    '-ar', String(rate), '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav', 'pipe:1'], { input: buf, maxBuffer: 1 << 28 })
  return Buffer.from(out)
}

// ---- main -------------------------------------------------------------------

async function main () {
  const argv = process.argv.slice(2)
  const V = video(videoOption(argv))
  const a = parseArgs(argv)
  const lines = readJson(a.lines)
  if (!Array.isArray(lines) || !lines.length) fail(`${a.lines} must hold a non-empty JSON list`)
  const cfg = readJson(resolve(a.voices || join(HERE, 'voices.json')))
  if (existsSync(V.voicesFile)) cfg.lines = { ...cfg.lines, ...readJson(V.voicesFile).lines }
  for (const k of Object.keys(cfg.voices || {})) { // LLDEMO_VOICE_<SPEAKER>: another profile
    const profile = process.env[`LLDEMO_VOICE_${k}`]
    if (profile) cfg.voices[k] = { ...cfg.voices[k], profile }
  }
  const url = (a.url || cfg.url || 'http://127.0.0.1:3900').replace(/\/$/, '')
  const out = resolve(a.out || V.voice)
  const manifestFile = resolve(a.manifest || join(out, 'manifest.json'))

  const ids = new Set()
  for (const [i, l] of lines.entries()) {
    if (!l || typeof l.id !== 'string' || !/^[\w.-]+$/.test(l.id)) fail(`line ${i}: "id" must be a string of letters, digits, _ . -`)
    if (ids.has(l.id)) fail(`line ${i}: the id "${l.id}" is used twice`)
    ids.add(l.id)
    if (!cfg.voices?.[l.speaker]) fail(`line "${l.id}": speaker "${l.speaker}" is not in voices.json (${Object.keys(cfg.voices || {}).join(', ')})`)
    if (typeof l.text !== 'string' || !l.text.trim()) fail(`line "${l.id}": "text" is empty`)
  }

  mkdirSync(out, { recursive: true })
  const old = existsSync(manifestFile) ? readJson(manifestFile) : { lines: {} }
  const manifest = { service: url, generated: new Date().toISOString(), lines: {} }

  const todo = lines.map((l) => {
    // The video's voices.json "lines" can give one line its own seed or tempo (the take we keep),
    // or "say": the text for the voice only (a spelling of a number or a name; the caption keeps the text).
    const voice = { ...cfg.voices[l.speaker], ...(cfg.lines?.[l.id] || {}) }
    const text = spoken(voice.say ?? l.text, cfg.pronunciation)
    const body = requestBody(voice, text)
    const hash = sha(JSON.stringify({ body, tempo: voice.tempo || 1 }))
    const prev = old.lines?.[l.id]
    const file = `${l.id}.wav`
    const cached = !a.force && prev && prev.hash === hash && existsSync(join(out, file))
    return { l, body, tempo: voice.tempo || 1, hash, file, prev, cached }
  })
  const fresh = todo.filter((t) => !t.cached)
  console.log(`${lines.length} lines: ${fresh.length} to synthesize, ${lines.length - fresh.length} unchanged`)
  if (a.dry) { for (const t of fresh) console.log(`  ${t.l.id} [${t.l.speaker}] ${t.body.input}`); return }

  if (fresh.length) {
    takeLock(join(out, '.tts.lock'))
    process.on('exit', () => { try { unlinkSync(join(out, '.tts.lock')) } catch {} })
    try {
      const h = await fetch(`${url}/health`, { signal: AbortSignal.timeout(10_000) })
      if (!h.ok) throw new Error(`HTTP ${h.status}`)
    } catch (e) {
      fail(`VoiceStudio does not answer at ${url} (${e.message}). Start the service (README.md here)`)
    }
  }

  for (const t of todo) {
    const { l } = t
    if (t.cached) {
      manifest.lines[l.id] = t.prev
      console.log(`  ${l.id}: unchanged (${t.prev.seconds.toFixed(2)} s)`)
      continue
    }
    let result = null; let lastErr = null
    for (let n = 1; n <= MAX_TRIES; n++) { // one request, wait for its answer, only then the next
      const t0 = Date.now()
      try {
        result = await synth(url, t.body)
        break
      } catch (e) {
        lastErr = e
        console.error(`  ${l.id}: try ${n}/${MAX_TRIES} failed after ${((Date.now() - t0) / 1000).toFixed(0)} s: ${e.message}`)
        if (n < MAX_TRIES) await sleep(WAIT_S[n - 1] * (e.status === 429 || e.status === 503 ? 2 : 1))
      }
    }
    if (!result) {
      writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n') // keep what is done
      fail(`line "${l.id}" failed ${MAX_TRIES} times (last error: ${lastErr.message}). ` +
        'If VoiceStudio does not answer (503 "waiting on an internal lock", or 429), restart its ' +
        'service, wait 15 s and run the same command again: finished lines are kept.')
    }
    if (t.tempo !== 1) {
      if (!(t.tempo >= 0.5 && t.tempo <= 2)) fail(`voice ${l.speaker}: "tempo" must be between 0.5 and 2.0`)
      result.buf = applyTempo(result.buf, t.tempo, result.info.rate)
      result.info = wavInfo(result.buf)
    }
    const tmp = join(out, `${t.file}.part`)
    writeFileSync(tmp, result.buf)
    renameSync(tmp, join(out, t.file))
    const words = l.text.trim().split(/\s+/).length
    manifest.lines[l.id] = {
      id: l.id, speaker: l.speaker, text: l.text, spoken: t.body.input, file: t.file,
      seconds: Number(result.info.seconds.toFixed(3)), sampleRate: result.info.rate, channels: result.info.channels,
      words, tempo: t.tempo, hash: t.hash, profile: t.body.voice, model: t.body.model
    }
    writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n')
    console.log(`  ${l.id}: ${t.file} ${result.info.seconds.toFixed(2)} s, ${result.info.rate} Hz`)
  }
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n')
  console.log(`manifest: ${manifestFile}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => fail(e.stack || e.message))
}
