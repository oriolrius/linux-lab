// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The broadcast of the slides (node/server.ts) against a stand-in of the backoffice (slides.go).
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { createLab, type BuiltFile, type LabOptions } from '../node/server.ts'

const TOKEN = 'the-token'
const dir = mkdtempSync(join(tmpdir(), 'linuxlab-cast-'))
const servers: Server[] = []
after(() => { for (const s of servers) { s.closeAllConnections(); s.close() } rmSync(dir, { recursive: true }) })
const listen = (s: Server) => new Promise<string>((done) => {
  servers.push(s)
  s.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${(s.address() as AddressInfo).port}`))
})

const calls: string[] = []
let uploaded: any = null
let live: any = null
const backoffice = await listen(createServer(async (req, res) => {
  const parts: Buffer[] = []
  for await (const b of req) parts.push(b)
  const body = Buffer.concat(parts)
  if (req.headers['x-deck-token'] !== TOKEN) { res.statusCode = 401; return res.end() }
  const json = (v: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(v)) }
  const url = req.url!
  calls.push(`${req.method} ${url}${req.method === 'POST' && body.length ? ` ${body}` : ''}`)
  if (url === '/api/deck/groups') return json({ groups: [{ id: 0, name: 'All connected students', students: 2, online: 2 }, { id: 7, name: 'Monday', students: 3, online: 1 }] })
  if (url === '/api/deck/slides') return json({ id: 'b1', base: '/api/student/slides/b1/' })
  if (url === '/api/deck/slides/b1/files') { uploaded = JSON.parse(gunzipSync(body).toString()); res.statusCode = 204; return res.end() }
  if (url === '/api/deck/slides/b1/start') { live = { ...JSON.parse(body.toString()), id: 'b1', group: 'Monday' }; return json({ broadcast: live, online: 1 }) }
  if (url === '/api/deck/slides/b1/goto') { if (!live) { res.statusCode = 404; return res.end('no such broadcast') } Object.assign(live, JSON.parse(body.toString())); res.statusCode = 204; return res.end() }
  if (url === '/api/deck/slides/b1') return live ? json({ broadcast: live, online: 1, watching: 1 }) : (res.statusCode = 404, res.end())
  if (url === '/api/deck/slides/b1/stop') { live = null; res.statusCode = 204; return res.end() }
  res.statusCode = 404
  res.end()
}))

let built: string[] = []
const build = async (base: string): Promise<BuiltFile[]> => {
  built.push(base)
  await new Promise(r => setTimeout(r, 50))
  return [{ path: 'index.html', data: Buffer.from('<p>deck') }, { path: 'assets/a.js', data: Buffer.from('go()') }]
}
const deck = (o: Partial<LabOptions> = {}) => {
  const handle = createLab({ url: backoffice, token: TOKEN, deck: 'Deck', controlKey: 'k'.repeat(32), file: join(dir, 'deck.json'), build, ...o })
  return listen(createServer((req, res) => void handle(req, res, () => { res.statusCode = 418; res.end() })))
}
const state = async (base: string) => (await fetch(`${base}/__linuxlab/state?key=`)).json()
const post = (base: string, what: string, body: unknown) =>
  fetch(`${base}/__linuxlab/${what}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', origin: base } })
const until = async (f: () => Promise<boolean>) => { for (let i = 0; i < 100 && !(await f()); i++) await new Promise(r => setTimeout(r, 20)) }

test('the deck is built for its base, uploaded, and goes live on the slide of the instructor', async () => {
  const base = await deck()
  assert.equal((await post(base, 'broadcast', { page: 2 })).status, 409) // no group yet
  await post(base, 'group', { id: 7 })
  assert.equal((await post(base, 'slide', { page: 0 })).status, 400)
  assert.equal((await post(base, 'broadcast', { page: 2, clicks: 1 })).status, 200)
  assert.equal((await state(base)).broadcast.phase, 'building')
  assert.equal((await post(base, 'broadcast', { page: 2 })).status, 409) // one build at a time
  assert.equal((await post(base, 'slide', { page: 3, clicks: 0 })).status, 200) // during the build
  await until(async () => (await state(base)).broadcast.phase === 'live')
  assert.deepEqual(built, ['/api/student/slides/b1/'])
  assert.deepEqual(uploaded.files.map((f: any) => [f.path, Buffer.from(f.data, 'base64').toString()]), [['index.html', '<p>deck'], ['assets/a.js', 'go()']])
  assert.deepEqual([live.group, live.page, live.clicks], ['Monday', 3, 0]) // the slide of the instructor at the start
  const s = await state(base)
  assert.deepEqual([s.broadcast.group, s.broadcast.online, s.broadcast.watching, 'id' in s.broadcast], ['Monday', 1, 0, false])

  // Each change goes to Linux Lab; the same slide again does not.
  calls.length = 0
  await post(base, 'slide', { page: 4, clicks: 2 })
  await post(base, 'slide', { page: 4, clicks: 2 })
  await until(async () => live.page === 4)
  assert.deepEqual(calls.filter(c => c.includes('goto')), ['POST /api/deck/slides/b1/goto {"page":4,"clicks":2}'])

  // A restart of the Slidev server keeps the broadcast.
  const again = await deck()
  assert.equal((await state(again)).broadcast.phase, 'live')

  assert.equal((await post(base, 'stop', {})).status, 200)
  assert.equal(live, null)
  assert.equal((await state(base)).broadcast, null)
  assert.equal((await state(await deck())).broadcast, null)
})

test('a build that fails says why, and nothing stays in Linux Lab', async () => {
  calls.length = 0
  const base = await deck({ build: async () => { throw new Error('slidev build failed: a bad slide') }, file: join(dir, 'other.json'), group: 'Monday' })
  await post(base, 'broadcast', {})
  await until(async () => (await state(base)).broadcast.phase === 'failed')
  assert.match((await state(base)).broadcast.error, /a bad slide/)
  await until(async () => calls.includes('POST /api/deck/slides/b1/stop {}'))
})

test('only the instructor broadcasts', async () => {
  const base = await deck({ file: join(dir, 'third.json') })
  const r = await fetch(`${base}/__linuxlab/broadcast`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', origin: base, 'x-forwarded-for': 'a-client' } })
  assert.equal(r.status, 403)
})
