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
//   POST /__linuxlab/broadcast {page, clicks}  builds the deck (slidev build, without the speaker
//                                   notes), uploads it and puts it live for the group (backoffice
//                                   slides.go); again: a new build, for the deck's edits
//   POST /__linuxlab/slide {page, clicks}  the instructor's slide (setup/root.ts sends each change)
//   POST /__linuxlab/stop {}        the end of the broadcast
//
// Everyone who can open the deck can read the state (the slide shows it). The three POSTs are
// for the instructor: a browser on this computer (127.0.0.1), or one that opened the control
// link, which the server prints when it starts. The link is the same for all the decks of a
// folder, and a cookie is for all the ports of a host: one visit is enough for all of them.
// (The address alone does not tell: from Windows, a server in WSL sees an address of the LAN.)
// The POSTs also come from a page of this server only: another site's page can reach localhost.
//
// The group and the live broadcast are kept in node_modules/.cache, one file for each deck, so
// they stay when the server starts again. The deck's `linuxLab.group` names the one to start with.
import { spawn } from 'node:child_process'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, sep } from 'node:path'
import { parseEnv } from 'node:util'
import { gzipSync } from 'node:zlib'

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
/** The deck's broadcast of its slides (backoffice slides.go). */
export interface Broadcast {
  /** building: slidev build runs; uploading; live; failed: see error. */
  phase: 'building' | 'uploading' | 'live' | 'failed'
  error?: string
  group?: string
  /** The students of the group whose Linux Lab is open. */
  online?: number
  /** The students whose lab shows the slides. */
  watching?: number
  page: number
  clicks: number
}
export interface State {
  /** Why there is no live poll ("" when all is well). */
  error: string
  control: boolean
  groups: Group[]
  group: Group | null
  poll: Poll | null
  broadcast: Broadcast | null
}
/** A file of the deck's build. */
export interface BuiltFile { path: string; data: Buffer }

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
  /** Builds the deck for the base path, and gives its files (slidev build). */
  build?: (base: string) => Promise<BuiltFile[]>
}

const PREFIX = '/__linuxlab/'
const COOKIE = 'linuxlab_control'
const BODY_MAX = 256 * 1024
const GROUPS_MS = 4000
const OPEN_MS = 700 // an open poll is read again after this, however many windows ask
const IDLE_MS = 3000
const BROADCAST_MS = 3000 // how often the backoffice is asked about a live broadcast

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
  /** The broadcast: its backoffice id once it has one. */
  let cast: (Broadcast & { id?: string; checked?: number }) | null = null
  try {
    const saved = JSON.parse(readFileSync(o.file, 'utf8'))
    if (Number.isInteger(saved.group)) chosen = saved.group
    if (typeof saved.broadcast === 'string') cast = { id: saved.broadcast, phase: 'live', page: 1, clicks: 0, checked: 0 }
  } catch { /* none yet */ }
  const save = () => {
    try {
      mkdirSync(dirname(o.file), { recursive: true })
      writeFileSync(o.file, JSON.stringify({ group: chosen, broadcast: cast?.phase === 'live' ? cast.id : undefined }))
    } catch { /* a read-only folder: the choice stays until the server stops */ }
  }

  async function call(path: string, body?: unknown, raw?: { method: string; type: string; ms: number }): Promise<any> {
    if (!o.url || !o.token) throw new HttpError(503, 'Linux Lab is not set: LINUXLAB_URL and LINUXLAB_TOKEN')
    let r: Response
    try {
      r = await fetch(new URL(`/api/deck/${path}`, o.url), {
        method: raw?.method ?? (body === undefined ? 'GET' : 'POST'),
        headers: { 'x-deck-token': o.token, ...(body === undefined ? {} : { 'content-type': raw?.type ?? 'application/json' }) },
        body: body === undefined ? undefined : raw ? body as Buffer : JSON.stringify(body),
        redirect: 'manual', // a login page: the proxy does not let /api/deck/ through
        signal: AbortSignal.timeout(raw?.ms ?? 10_000),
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

  /** A live broadcast: asks the backoffice how many students are online, and whether it still runs. */
  async function readBroadcast(): Promise<Broadcast | null> {
    const c = cast
    if (c?.phase === 'live' && c.id && Date.now() - (c.checked ?? 0) > BROADCAST_MS) {
      c.checked = Date.now()
      try {
        const r = await call(`slides/${c.id}`)
        Object.assign(c, { online: r.online, watching: r.watching, group: r.broadcast.group, error: undefined })
      } catch (e) {
        if ((e as HttpError).status === 404 && cast === c) { // the backoffice ended it (a restart)
          cast = { phase: 'failed', error: 'The broadcast ended in Linux Lab', page: c.page, clicks: c.clicks }
          save()
        } else c.error = (e as Error).message
      }
    }
    if (!cast) return null
    const { id: _, checked: __, ...out } = cast
    return out
  }

  async function state(key: string, control: boolean): Promise<State> {
    const broadcast = await readBroadcast()
    try {
      const [list, poll] = await Promise.all([readGroups(), key ? readPoll(key) : null])
      return { error: '', control, groups: control ? list : [], group: current(list), poll, broadcast }
    } catch (e) {
      return { error: (e as Error).message, control, groups: [], group: null, poll: null, broadcast }
    }
  }

  /** The instructor's slide, sent to the backoffice: the last one wins, one call at a time. */
  let want: { page: number; clicks: number } | null = null
  let sending = false
  async function flush() {
    if (sending) return
    sending = true
    try {
      for (let c = cast; want && c?.phase === 'live' && c.id && (want.page !== c.page || want.clicks !== c.clicks); c = cast) {
        const w = want
        try {
          await call(`slides/${c.id}/goto`, w)
          c.page = w.page
          c.clicks = w.clicks
        } catch (e) {
          if ((e as HttpError).status === 404 || (e as HttpError).status === 410) {
            if (cast === c) { cast = { phase: 'failed', error: 'The broadcast ended in Linux Lab', page: w.page, clicks: w.clicks }; save() }
          } else c.error = (e as Error).message
          break
        }
      }
    } finally {
      sending = false
    }
  }

  async function broadcast(group: Group, at: { page: number; clicks: number }) {
    if (!o.build) throw new HttpError(501, 'This server cannot build the deck')
    const c: NonNullable<typeof cast> = { phase: 'building', group: group.name, ...at }
    const was = cast
    cast = c
    want = at
    let id: string | undefined
    try {
      const made = await call('slides', { deck: o.deck })
      id = made.id
      const files = await o.build(made.base)
      if (cast !== c) throw new Error('stopped')
      c.phase = 'uploading'
      const body = gzipSync(JSON.stringify({ files: files.map(f => ({ path: f.path, data: f.data.toString('base64') })) }))
      await call(`slides/${id}/files`, body, { method: 'PUT', type: 'application/gzip', ms: 300_000 })
      if (cast !== c) throw new Error('stopped')
      const started = await call(`slides/${id}/start`, { group: group.id, page: want?.page ?? c.page, clicks: want?.clicks ?? c.clicks })
      Object.assign(c, { id, phase: 'live', page: started.broadcast.page, clicks: started.broadcast.clicks, online: started.online, watching: started.watching ?? 0, checked: Date.now() })
      save()
      void flush()
    } catch (e) {
      if (id && (cast !== c || c.phase !== 'live')) void call(`slides/${id}/stop`, {}).catch(() => {})
      if (cast === c) {
        // A new build that fails leaves the one before live in the backoffice: it stays, with the error.
        cast = was?.phase === 'live' && was.id
          ? { ...was, error: `The new build failed: ${(e as Error).message}` }
          : { ...c, phase: 'failed', error: (e as Error).message }
        save()
      }
    }
  }

  async function change(what: string, body: any): Promise<unknown> {
    if (what === 'group') {
      groups = null
      if (!(await readGroups()).some(g => g.id === body.id)) throw new HttpError(404, 'This group does not exist')
      chosen = body.id
      save()
      return {}
    }
    if (what === 'slide') {
      const page = Number(body.page), clicks = Number(body.clicks ?? 0)
      if (!Number.isInteger(page) || page < 1 || !Number.isInteger(clicks) || clicks < 0) throw new HttpError(400, 'bad slide')
      want = { page, clicks }
      void flush()
      return {}
    }
    if (what === 'broadcast') {
      if (cast?.phase === 'building' || cast?.phase === 'uploading') throw new HttpError(409, 'The deck is building')
      groups = null
      const group = current(await readGroups())
      if (!group) throw new HttpError(409, 'Choose a group first')
      const page = Number(body.page) || want?.page || 1, clicks = Number(body.clicks) || 0
      void broadcast(group, { page, clicks })
      return {}
    }
    if (what === 'stop') {
      const c = cast
      cast = null
      save()
      if (c?.id) await call(`slides/${c.id}/stop`, {}).catch((e) => { if ((e as HttpError).status !== 404) throw e })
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

/** The files of a folder, with their paths from it. */
function files(dir: string): BuiltFile[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map((e) => {
    const full = join(e.parentPath, e.name)
    return { path: relative(dir, full).split(sep).join('/'), data: readFileSync(full) }
  })
}

/**
 * Builds the deck as the students get it: slidev build in its own process, without the speaker
 * notes, with the memory router (the URL stays: the deck moves by postMessage only; setup/root.ts).
 */
export function slidevBuild(entry: string, userRoot: string): (base: string) => Promise<BuiltFile[]> {
  return async (base) => {
    let cli: string
    try {
      const req = createRequire(join(userRoot, 'package.json'))
      const pkg = req.resolve('@slidev/cli/package.json')
      const bin = JSON.parse(readFileSync(pkg, 'utf8')).bin
      cli = join(dirname(pkg), typeof bin === 'string' ? bin : bin.slidev)
    } catch {
      cli = process.argv[1]! // the running slidev
    }
    const out = mkdtempSync(join(tmpdir(), 'linuxlab-deck-'))
    try {
      const tail: string[] = []
      const code = await new Promise<number | null>((done, fail) => {
        const p = spawn(process.execPath, [cli, 'build', entry, '--base', base, '--out', out, '--without-notes', '--router-mode', 'memory'], {
          cwd: userRoot, env: { ...process.env, NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'],
        })
        const keep = (b: Buffer) => { tail.push(b.toString()); if (tail.length > 40) tail.shift() }
        p.stdout.on('data', keep)
        p.stderr.on('data', keep)
        p.on('error', fail)
        p.on('close', done)
      })
      if (code !== 0) {
        const why = tail.join('').replace(/\x1b\[[0-9;]*m/g, '').trim().split('\n').slice(-3).join(' ').slice(-300)
        throw new HttpError(500, `slidev build failed: ${why}`)
      }
      return files(out)
    } finally {
      rmSync(out, { recursive: true, force: true })
    }
  }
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
        console.log(`\n  Linux Lab polls and broadcast: to control them, open this link once in the browser that presents\n  http://localhost:${a?.port}${PREFIX}control?key=${key}\n`)
      })
      server.middlewares.use(createLab({
        url: env.LINUXLAB_URL || headmatter.linuxLab?.url || '',
        token: (env.LINUXLAB_TOKEN ?? '').trim(),
        deck: String(headmatter.title || basename(entry)),
        group: headmatter.linuxLab?.group ? String(headmatter.linuxLab.group) : undefined,
        file: join(cache, `${id}.json`),
        controlKey: key,
        build: slidevBuild(entry, userRoot),
      }))
    },
  }
}
