// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The addon's part in the Slidev server against a stand-in of the backoffice.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { controlKey, createLab, settings, type LabOptions } from '../node/server.ts'

const TOKEN = 'the-token'
const KEY = 'the-key-of-the-control-link'
const dir = mkdtempSync(join(tmpdir(), 'linuxlab-'))
const servers: Server[] = []
after(() => { for (const s of servers) { s.closeAllConnections(); s.close() } rmSync(dir, { recursive: true }) })
const listen = (s: Server) => new Promise<string>((done) => {
  servers.push(s)
  s.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${(s.address() as AddressInfo).port}`))
})

const calls: { method: string; url: string; body: any }[] = []
let poll: any = null
const backoffice = await listen(createServer(async (req, res) => {
  let body = ''
  for await (const b of req) body += b
  if (req.headers['x-deck-token'] !== TOKEN) { res.statusCode = 401; return res.end('bad deck token') }
  calls.push({ method: req.method!, url: req.url!, body: body && JSON.parse(body) })
  const json = (v: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(v)) }
  if (req.url === '/api/deck/groups') return json({ groups: [{ id: 0, name: 'All connected students', students: 2, online: 2 }, { id: 7, name: 'Monday', students: 3, online: 1 }] })
  if (req.url!.endsWith('/close')) { poll = { ...poll, closed: 'now' }; res.statusCode = 204; return res.end() }
  if (req.method === 'POST') return json({ poll: poll = { id: 1, ...JSON.parse(body), counts: [0, 0], sent: 0, answered: 0 } })
  return json({ poll })
}))

let n = 0
const deck = (o: Partial<LabOptions> = {}) => {
  const handle = createLab({ url: backoffice, token: TOKEN, deck: 'Deck', controlKey: KEY, file: join(dir, `${o.file ?? n++}.json`), ...o, ...(o.file ? { file: join(dir, o.file) } : {}) })
  return listen(createServer((req, res) => void handle(req, res, () => { res.statusCode = 418; res.end() })))
}
const state = async (base: string, key = 'k') => (await fetch(`${base}/__linuxlab/state?key=${key}`)).json()
const post = (base: string, what: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}/__linuxlab/${what}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'origin': base, ...headers } })
const launch = { key: 'k', question: 'q', answers: [{ text: 'a' }, { text: 'b' }] }

test('the group is chosen once, for all the polls, and stays after a restart', async () => {
  const base = await deck({ file: 'same' })
  assert.equal((await state(base)).group, null)
  assert.equal((await post(base, 'launch', launch)).status, 409)
  assert.equal((await post(base, 'group', { id: 99 })).status, 404)
  assert.equal((await post(base, 'group', { id: 7 })).status, 200)
  for (const key of ['k', 'other']) {
    assert.equal((await post(base, 'launch', { ...launch, key })).status, 200)
    const c = calls.findLast(x => x.method === 'POST')!
    assert.deepEqual([c.url, c.body.deck, c.body.key, c.body.group], ['/api/deck/polls', 'Deck', key, 7])
  }
  assert.equal((await state(await deck({ file: 'same' }))).group.id, 7)
})

test('the deck names its first group; "all" is a choice, not a default', async () => {
  assert.equal((await state(await deck({ group: 'monday' }))).group.id, 7)
  assert.equal((await state(await deck({ group: 'gone' }))).group, null)
  const base = await deck({ group: 'Monday' })
  await post(base, 'group', { id: 0 })
  assert.equal((await state(base)).group.id, 0)
})

test('launch, read and close; many windows make few calls', async () => {
  const base = await deck({ group: 'Monday' })
  await post(base, 'launch', launch)
  const before = calls.length
  const all = await Promise.all(Array.from({ length: 20 }, () => state(base)))
  assert.ok(all.every(s => s.poll.id === 1 && s.control))
  assert.ok(calls.length - before <= 2, `${calls.length - before} calls`)
  assert.equal((await post(base, 'close', { id: 1 })).status, 200)
  assert.equal((await state(base)).poll.closed, 'now')
})

test('only the instructor controls', async () => {
  const base = await deck({ group: 'Monday' })
  // Another site's page, a form, no origin.
  assert.equal((await post(base, 'launch', launch, { origin: 'http://evil.example' })).status, 403)
  assert.equal((await post(base, 'launch', launch, { 'content-type': 'text/plain' })).status, 403)
  assert.equal((await fetch(`${base}/__linuxlab/launch`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })).status, 403)

  // Through a tunnel on this computer.
  assert.equal((await post(base, 'launch', launch, { 'x-forwarded-for': '192.0.2.5' })).status, 403)

  // Another computer: without the cookie of the control link, then with it.
  const handle = createLab({ url: backoffice, token: TOKEN, deck: 'Deck', group: 'Monday', file: join(dir, `${n++}.json`), controlKey: KEY })
  const far = await listen(createServer((req, res) => {
    Object.defineProperty(req.socket, 'remoteAddress', { value: '192.0.2.5' })
    void handle(req, res, () => {})
  }))
  const seen = await state(far)
  assert.deepEqual([seen.control, seen.groups.length, (await post(far, 'launch', launch)).status], [false, 0, 403])
  const link = (key: string) => fetch(`${far}/__linuxlab/control?key=${key}`, { redirect: 'manual' })
  assert.equal((await link('wrong')).status, 403)
  assert.equal((await link('')).status, 403)
  const r = await link(KEY)
  assert.equal(r.headers.get('location'), '/')
  const cookie = r.headers.get('set-cookie')!.split(';')[0]!
  assert.equal((await post(far, 'launch', launch, { cookie })).status, 200)
  assert.equal((await post(far, 'launch', launch, { cookie: 'linuxlab_control=wrong' })).status, 403)
  assert.equal((await post(far, 'launch', launch, { cookie, origin: 'http://evil.example' })).status, 403)
})

test('errors say what to do, and never hold the token', async () => {
  assert.match((await state(await deck({ token: '' }))).error, /LINUXLAB_TOKEN/)
  assert.match((await state(await deck({ token: 'wrong' }))).error, /refused the token/)
  assert.match((await state(await deck({ url: 'http://127.0.0.1:1' }))).error, /does not answer/)
  const login = await listen(createServer((_, res) => { res.statusCode = 302; res.setHeader('location', '/login'); res.end() }))
  assert.match((await state(await deck({ url: login }))).error, /asks for a login/)
})

test('other paths go on to Slidev', async () => {
  const base = await deck()
  const status = await new Promise(done => request(`${base}/1`, r => { r.resume(); done(r.statusCode) }).end())
  assert.equal(status, 418)
})

test('the settings: the environment, then .env.local, then .env', () => {
  writeFileSync(join(dir, '.env'), 'LINUXLAB_URL=https://one.example\nLINUXLAB_A=1\nLINUXLAB_B=1\n')
  writeFileSync(join(dir, '.env.local'), 'LINUXLAB_A="2"\nLINUXLAB_B=2\n')
  process.env.LINUXLAB_B = '3'
  const s = settings(dir)
  delete process.env.LINUXLAB_B
  assert.deepEqual([s.LINUXLAB_URL, s.LINUXLAB_A, s.LINUXLAB_B], ['https://one.example', '2', '3'])
})

test('the control key is made once', () => {
  const file = join(dir, 'cache/control.key')
  const k = controlKey(file)
  assert.ok(k.length >= 32)
  assert.equal(controlKey(file), k)
})
