// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Oriol Rius
// The part of the addon that runs in the Slidev server. The slides call
// /__linuxlab/ on it, and it calls the Linux Lab backoffice (/api/deck/,
// backoffice polls.go) with the decks' token, which no browser gets.
//
//   GET  /__linuxlab/state?key=KEY  the group, the poll of one slide with its totals and,
//                                   for who may control, the groups
//   POST /__linuxlab/group {id}     the group for all the polls of this deck
//   POST /__linuxlab/launch {key, question, answers, multiple, correct}
//   POST /__linuxlab/close {id}
//   GET  /__linuxlab/control?key=KEY  makes this browser the instructor's (a cookie)
//
// Everyone who can open the deck can read the state (the slide shows it). The three POSTs are
// for the instructor: a browser on this computer (127.0.0.1), or one that opened the control
// link, which the server prints when it starts. The link is the same for all the decks of a
// folder, and a cookie is for all the ports of a host: one visit is enough for all of them.
// (The address alone does not tell: from Windows, a server in WSL sees an address of the LAN.)
// The POSTs also come from a page of this server only: another site's page can reach localhost.
//
// The group is kept in node_modules/.cache, one file for each deck, so the choice stays
// when the server starts again. The deck's `linuxLab.group` names the one to start with.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { basename, dirname, join } from 'node:path'
import { parseEnv } from 'node:util'

export interface Answer { text: string; html?: string }
export interface Group { id: number; name: string; students: number; online: number }
export interface Poll {
  id: number
  question: string
  answers: Answer[]
  multiple: boolean
  correct: number[]
  group: string
  opened: string
  closed?: string
  sent: number
  answered: number
  counts: number[]
}
export interface State {
  /** Why there is no live poll ("" when all is well). */
  error: string
  control: boolean
  groups: Group[]
  group: Group | null
  poll: Poll | null
}

export interface LabOptions {
  url: string
  token: string
  deck: string
  /** The name of the group to start with. */
  group?: string
  /** Where the chosen group is kept. */
  file: string
  /** The key of the control link. */
  controlKey: string
}

const PREFIX = '/__linuxlab/'
const COOKIE = 'linuxlab_control'
const BODY_MAX = 256 * 1024
const GROUPS_MS = 4000
const OPEN_MS = 700 // an open poll is read again after this, however many windows ask
const IDLE_MS = 3000

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const local = (ip = '') => ip === '::1' || /^(::ffff:)?127\./i.test(ip)
const digest = (v: string) => createHash('sha256').update(v).digest()
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b))

export function createLab(o: LabOptions) {
  let chosen: number | null = null
  try {
    const id = JSON.parse(readFileSync(o.file, 'utf8')).group
    if (Number.isInteger(id)) chosen = id
  } catch { /* none yet */ }

  async function call(path: string, body?: unknown): Promise<any> {
    if (!o.url || !o.token) throw new HttpError(503, 'Linux Lab is not set: LINUXLAB_URL and LINUXLAB_TOKEN')
    let r: Response
    try {
      r = await fetch(new URL(`/api/deck/${path}`, o.url), {
        method: body === undefined ? 'GET' : 'POST',
        headers: { 'x-deck-token': o.token, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'manual', // a login page: the proxy does not let /api/deck/ through
        signal: AbortSignal.timeout(10_000),
      })
    } catch {
      throw new HttpError(502, 'Linux Lab does not answer')
    }
    if (r.status === 204) return null
    const json = r.headers.get('content-type')?.includes('json')
    if (r.ok && json) return r.json()
    if (r.status === 401) throw new HttpError(502, 'Linux Lab refused the token (LINUXLAB_TOKEN)')
    if (r.ok || (r.status >= 300 && r.status < 400) || r.status === 403) throw new HttpError(502, 'The Linux Lab proxy asks for a login on /api/deck/')
    const why = (await r.text()).trim()
    throw new HttpError(r.status < 500 ? r.status : 502, why.length < 200 && !why.startsWith('<') ? why : `Linux Lab answered ${r.status}`)
  }

  let groups: { at: number; list: Promise<Group[]> } | null = null
  function readGroups(): Promise<Group[]> {
    if (!groups || Date.now() - groups.at > GROUPS_MS) {
      const list = call('groups').then(a => a.groups as Group[])
      groups = { at: Date.now(), list }
    }
    return groups.list
  }
  const current = (l: Group[]): Group | null =>
    (chosen !== null ? l.find(g => g.id === chosen) : l.find(g => g.name.toLowerCase() === o.group?.toLowerCase())) ?? null

  const polls = new Map<string, { at: number; ms: number; poll: Promise<Poll | null> }>()
  const keep = (key: string, poll: Promise<Poll | null>) => {
    if (polls.size > 500) polls.clear()
    const e = { at: Date.now(), ms: OPEN_MS, poll }
    polls.set(key, e)
    poll.then((p) => { e.ms = p && !p.closed ? OPEN_MS : IDLE_MS }, () => { e.ms = IDLE_MS })
    return poll
  }
  function readPoll(key: string): Promise<Poll | null> {
    const e = polls.get(key)
    if (e && Date.now() - e.at < e.ms) return e.poll
    return keep(key, call(`polls?${new URLSearchParams({ deck: o.deck, key })}`).then(a => a.poll))
  }

  const mayControl = (req: IncomingMessage) => {
    const cookie = req.headers.cookie?.split(/;\s*/).find(c => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1)
    if (cookie && same(cookie, o.controlKey)) return true
    // A tunnel or a proxy on this computer brings other people's requests from 127.0.0.1.
    const brought = ['forwarded', 'x-forwarded-for', 'cf-connecting-ip'].some(h => h in req.headers)
    return local(req.socket.remoteAddress) && !brought
  }

  async function state(key: string, control: boolean): Promise<State> {
    try {
      const [list, poll] = await Promise.all([readGroups(), key ? readPoll(key) : null])
      return { error: '', control, groups: control ? list : [], group: current(list), poll }
    } catch (e) {
      return { error: (e as Error).message, control, groups: [], group: null, poll: null }
    }
  }

  async function change(what: string, body: any): Promise<unknown> {
    if (what === 'group') {
      groups = null
      if (!(await readGroups()).some(g => g.id === body.id)) throw new HttpError(404, 'This group does not exist')
      chosen = body.id
      try {
        mkdirSync(dirname(o.file), { recursive: true })
        writeFileSync(o.file, JSON.stringify({ group: chosen }))
      } catch { /* a read-only folder: the choice stays until the server stops */ }
      return {}
    }
    if (what === 'launch') {
      groups = null
      const group = current(await readGroups())
      if (!group) throw new HttpError(409, 'Choose a group first')
      const { key, question, answers, multiple, correct } = body
      const { poll } = await call('polls', { deck: o.deck, key, question, answers, multiple: !!multiple, correct: correct ?? [], group: group.id })
      polls.clear() // the launch closed the deck's open poll
      void keep(key, Promise.resolve(poll))
      return {}
    }
    if (what === 'close') {
      if (!Number.isInteger(body.id)) throw new HttpError(400, 'bad id')
      await call(`polls/${body.id}/close`, {})
      polls.clear()
      return {}
    }
    throw new HttpError(404, 'not found')
  }

  return async function handle(req: IncomingMessage, res: ServerResponse, next: () => void) {
    if (!req.url?.startsWith(PREFIX)) return next()
    const url = new URL(req.url, 'http://slidev')
    const what = url.pathname.slice(PREFIX.length)
    const send = (status: number, v: unknown) => {
      res.statusCode = status
      res.setHeader('content-type', 'application/json')
      res.setHeader('cache-control', 'no-store')
      res.end(JSON.stringify(v))
    }
    try {
      if (req.method === 'GET' && what === 'state') return send(200, await state(url.searchParams.get('key') ?? '', mayControl(req)))
      if (req.method === 'GET' && what === 'control') {
        if (!same(url.searchParams.get('key') ?? '', o.controlKey)) throw new HttpError(403, 'This is not the control link of this deck')
        res.statusCode = 302
        res.setHeader('set-cookie', `${COOKIE}=${o.controlKey}; Path=/__linuxlab/; HttpOnly; SameSite=Strict; Max-Age=31536000`)
        res.setHeader('referrer-policy', 'no-referrer')
        res.setHeader('location', '/')
        return res.end()
      }
      if (req.method !== 'POST') throw new HttpError(404, 'not found')
      if (!mayControl(req)) throw new HttpError(403, 'Only the instructor controls the polls: open the control link that the Slidev server prints')
      const origin = req.headers.origin
      if (!origin || new URL(origin).host !== req.headers.host || !req.headers['content-type']?.startsWith('application/json'))
        throw new HttpError(403, 'Not a page of this deck')
      let size = 0
      const parts: Buffer[] = []
      for await (const b of req) {
        if ((size += b.length) > BODY_MAX) throw new HttpError(413, 'The poll is too big')
        parts.push(b)
      }
      let body: unknown
      try { body = JSON.parse(Buffer.concat(parts).toString()) } catch { /* below */ }
      if (!body || typeof body !== 'object') throw new HttpError(400, 'bad body')
      send(200, await change(what, body))
    } catch (e) {
      send(e instanceof HttpError ? e.status : 500, { error: (e as Error).message })
    }
  }
}

/** The environment, then the deck's .env.local, then its .env. (Vite's loadEnv is out of reach of an addon in pnpm's node_modules.) */
export function settings(dir: string): Record<string, string | undefined> {
  const read = (name: string) => {
    try { return parseEnv(readFileSync(join(dir, name), 'utf8')) } catch { return {} }
  }
  return { ...read('.env'), ...read('.env.local'), ...process.env }
}

/** The key of the folder's control link: made once, then kept. */
export function controlKey(file: string): string {
  try {
    const k = readFileSync(file, 'utf8').trim()
    if (k.length >= 32) return k
  } catch { /* none yet */ }
  const k = randomBytes(24).toString('base64url')
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, k, { mode: 0o600 })
  } catch { /* a read-only folder: a new link at each start */ }
  return k
}

interface ViteServer {
  middlewares: { use: (f: ReturnType<typeof createLab>) => void }
  httpServer: { once: (e: 'listening', f: () => void) => void; address: () => unknown } | null
}
interface SlidevOptions {
  entry: string
  userRoot: string
  data: { headmatter: Record<string, any> }
}

/** The Vite plugin. LINUXLAB_* come from the environment or from the deck's .env and .env.local. */
export function linuxLab({ entry, userRoot, data: { headmatter } }: SlidevOptions) {
  return {
    name: 'slidev-addon-linux-lab',
    apply: 'serve' as const,
    configureServer(server: ViteServer) {
      const env = settings(userRoot)
      const id = createHash('sha256').update(entry).digest('hex').slice(0, 16)
      const cache = join(userRoot, 'node_modules/.cache/slidev-addon-linux-lab')
      const key = controlKey(join(cache, 'control.key'))
      server.httpServer?.once('listening', () => {
        const a = server.httpServer!.address() as { port?: number } | null
        // Slidev runs Vite with its logger at "warn".
        console.log(`\n  Linux Lab polls: to control them, open this link once in the browser that presents\n  http://localhost:${a?.port}${PREFIX}control?key=${key}\n`)
      })
      server.middlewares.use(createLab({
        url: env.LINUXLAB_URL || headmatter.linuxLab?.url || '',
        token: (env.LINUXLAB_TOKEN ?? '').trim(),
        deck: String(headmatter.title || basename(entry)),
        group: headmatter.linuxLab?.group ? String(headmatter.linuxLab.group) : undefined,
        file: join(cache, `${id}.json`),
        controlKey: key,
      }))
    },
  }
}
