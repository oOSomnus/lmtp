import { DatabaseSync } from 'node:sqlite'
import { join, sep } from 'node:path'
import { dir, root } from './home.js'
import { git } from './repository.js'
import { repositoryId } from './worktrees.js'
import type { Question } from '../extensions/questions.js'

export type Status =
  | 'Queued'
  | 'Planning'
  | 'Working'
  | 'Reviewing'
  | 'Waiting reply'
  | 'Paused'
  | 'Failed'
  | 'Completed'
  | 'Cancelled'
export type Job = {
  id: string
  prompt: string
  cwd: string
  branch: string
  status: Status
  updated: number
  owner?: string
  file?: string
  run?: number
  started?: number
  archivedAt?: number
  created?: number
  sessionId?: string
  operatorId?: string
  model?: string
  effort?: import('@earendil-works/pi-agent-core').ThinkingLevel
  revision: number
  writer?: boolean
  slots?: number
  cancel?: boolean
  supplement?: boolean
}
export type Letter = {
  kind: 'Question' | 'Assistance' | 'Delivery' | 'Reply'
  body: string
  questions?: Question[]
}
export type Mail = Letter & { time?: number; id: number; job: string; unread: number }
export const branchAt = (cwd: string) => git(cwd, 'symbolic-ref', 'HEAD') || git(cwd, 'rev-parse', 'HEAD')
export const runnable = (j: Job) => !j.owner && ['Queued', 'Paused'].includes(j.status)
export class Board {
  db: DatabaseSync
  owner = process.pid + '-' + crypto.randomUUID()
  constructor(readonly cwd: string) {
    this.db = new DatabaseSync(join(dir('kanban', repositoryId(cwd)), 'kanban.sqlite'))
    this.db.exec(`PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,data TEXT);
 CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY,job TEXT,data TEXT,unread INTEGER);
 CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,job TEXT,time INTEGER,body TEXT);
 CREATE INDEX IF NOT EXISTS events_job ON events(job);
 CREATE INDEX IF NOT EXISTS messages_job ON messages(job);`)
    this.tx(() => {
      if (
        !this.db
          .prepare('PRAGMA table_info(events)')
          .all()
          .some((r) => r.name === 'meta')
      )
        this.db.exec('ALTER TABLE events ADD COLUMN meta TEXT')
    })
    this.recover()
  }
  recover() {
    this.tx(() => {
      for (const j of this.jobs()) {
        if (!j.owner) continue
        try {
          process.kill(Number(j.owner.split('-')[0]), 0)
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'ESRCH') this.release(j, 'Paused')
        }
      }
    })
  }
  tx<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const r = fn()
      this.db.exec('COMMIT')
      return r
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  jobs(): Job[] {
    return this.db
      .prepare('SELECT data FROM jobs ORDER BY rowid DESC')
      .all()
      .map((r) => JSON.parse(String(r.data)))
      .sort((a, b) => b.updated - a.updated)
  }
  archive(id: string, archived: boolean, revision: number) {
    this.tx(() => {
      const j = this.get(id)
      if (j.owner || j.revision !== revision || !['Completed', 'Failed', 'Cancelled'].includes(j.status))
        throw Error('Request changed. Reopen the thread.')
      if (Boolean(j.archivedAt) === archived) return
      if (archived) j.archivedAt = Date.now()
      else delete j.archivedAt
      j.revision++
      this.db.prepare('UPDATE jobs SET data=? WHERE id=?').run(JSON.stringify(j), id)
    })
  }
  get(id: string): Job {
    const r = this.db.prepare('SELECT data FROM jobs WHERE id=?').get(id)
    if (!r) throw Error('Unknown job')
    return JSON.parse(String(r.data))
  }
  mail(id?: string): Mail[] {
    return this.db
      .prepare(
        'SELECT * FROM messages ' +
          (id
            ? 'WHERE job=?'
            : "WHERE json_extract(data,'$.kind') != 'Reply' AND job IN (SELECT id FROM jobs WHERE json_extract(data,'$.archivedAt') IS NULL)") +
          ' ORDER BY id DESC',
      )
      .all(...(id ? [id] : []))
      .map((r) => ({ ...JSON.parse(String(r.data)), id: r.id, job: r.job, unread: r.unread }))
  }
  sentPreviews() {
    return this.db
      .prepare(
        `SELECT job, json_extract(data,'$.time') AS time, substr(json_extract(data,'$.body'),1,240) AS body
         FROM messages WHERE id IN (
           SELECT max(id) FROM messages WHERE json_extract(data,'$.kind')='Reply' GROUP BY job
         )`,
      )
      .all()
      .map((row) => ({ job: String(row.job), time: Number(row.time), body: String(row.body) }))
  }
  unread() {
    return Number(
      this.db
        .prepare(
          "SELECT count(*) AS n FROM messages WHERE unread=1 AND job IN (SELECT id FROM jobs WHERE json_extract(data,'$.archivedAt') IS NULL)",
        )
        .get()!.n,
    )
  }
  read(id: string) {
    this.db.prepare('UPDATE messages SET unread=0 WHERE job=?').run(id)
  }
  events(id: string) {
    return this.db
      .prepare('SELECT body FROM events WHERE job=? ORDER BY id DESC LIMIT 100')
      .all(id)
      .map((r) => String(r.body))
  }
  reports(id: string, before = Number.MAX_SAFE_INTEGER) {
    return this.db
      .prepare(
        `SELECT id,time,body,meta FROM events WHERE job=? AND id<? AND trim(body, char(9,10,13,32))!=''
         AND json_extract(meta,'$.kind')='assistant' AND json_extract(meta,'$.agent')='Operator'
         AND NOT coalesce(json_extract(meta,'$.failed'),0) ORDER BY id DESC LIMIT 50`,
      )
      .all(id, before)
      .reverse()
      .map((r) => ({
        id: Number(r.id),
        time: Number(r.time),
        body: sanitize(String(r.body)).trim(),
        ...JSON.parse(String(r.meta)),
      }))
      .filter((row) => row.body)
  }
  trace(id: string, after = 0, before = Number.MAX_SAFE_INTEGER, limit = 100) {
    const asc = after > 0
    const rows = this.db
      .prepare(
        `SELECT id,time,body,meta FROM events WHERE job=? AND id>? AND id<? ORDER BY id ${asc ? 'ASC' : 'DESC'} LIMIT ?`,
      )
      .all(id, after, before, Math.max(1, Math.min(500, limit)))
    const events = (asc ? rows : rows.reverse()).map((r) => ({
      id: Number(r.id),
      time: Number(r.time),
      body: sanitize(String(r.body)),
      kind: 'status',
      run: 0,
      ...JSON.parse(String(r.meta || '{}')),
    })) as RunEvent[]
    for (const event of events) {
      if (event.kind === 'file' && event.body.startsWith(join(root, 'workspaces') + sep))
        event.kind = 'result'
      if (event.kind === 'check' && event.tool === 'bash' && !isCheck(event.body.split('\n')[0]))
        event.kind = 'result'
    }
    return events
  }
  checkSummary(id: string) {
    const checks = { passed: 0, failed: 0 }
    for (const row of this.db
      .prepare(
        `SELECT substr(body,1,500) AS command,json_extract(meta,'$.failed') AS failed FROM events WHERE job=? AND json_extract(meta,'$.kind')='check'`,
      )
      .iterate(id)) {
      if (isCheck(String(row.command).split('\n')[0])) checks[row.failed ? 'failed' : 'passed']++
    }
    return checks
  }
  metrics(id: string) {
    const r = this.db
      .prepare(
        `SELECT sum(json_extract(meta,'$.tokens')) AS tokens,sum(json_extract(meta,'$.cost')) AS cost,CASE WHEN count(json_extract(meta,'$.cached'))=count(json_extract(meta,'$.tokens')) THEN sum(json_extract(meta,'$.cached')) END AS cached,
      CASE WHEN count(json_extract(meta,'$.inputTokens'))=count(*) THEN sum(json_extract(meta,'$.inputTokens')) END AS inputTokens
      FROM events WHERE job=? AND json_extract(meta,'$.kind')='assistant'`,
      )
      .get(id)!
    return {
      checks: this.checkSummary(id),
      tokens: Number(r.tokens),
      cost: Number(r.cost),
      inputTokens: r.inputTokens == null ? undefined : Number(r.inputTokens),
      cached: r.cached == null ? undefined : Number(r.cached),
    }
  }
  record(job: Job, meta: Trace, body: string) {
    this.db
      .prepare(
        "INSERT INTO events(job,time,body,meta) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM jobs WHERE id=? AND json_extract(data,'$.owner')=?)",
      )
      .run(job.id, Date.now(), sanitize(body), JSON.stringify({ ...meta, run: job.run }), job.id, job.owner!)
  }
  private save(j: Job, event?: string, letter?: Letter) {
    if (event) {
      j.updated = Date.now()
      this.db.prepare('INSERT INTO events(job,time,body,meta) VALUES(?,?,?,?)').run(
        j.id,
        j.updated,
        sanitize(event),
        JSON.stringify({
          run: j.run || 0,
          kind: letter ? 'mail' : 'status',
          failed: j.status === 'Failed',
        }),
      )
    }
    if (letter && letter.kind !== 'Reply') j.revision++
    if (letter)
      this.db
        .prepare('INSERT INTO messages(job,data,unread) VALUES(?,?,?)')
        .run(j.id, JSON.stringify({ ...letter, time: j.updated }), Number(letter.kind !== 'Reply'))
    this.db.prepare('INSERT OR REPLACE INTO jobs VALUES(?,?)').run(j.id, JSON.stringify(j))
  }
  send(
    prompt: string,
    options: Pick<Job, 'model' | 'sessionId' | 'effort'> = {},
    id: string = crypto.randomUUID(),
    cwd = this.cwd,
  ) {
    if (!prompt.trim()) throw Error('Empty request')
    const j: Job = {
      id,
      ...options,
      created: Date.now(),
      prompt: prompt.trim(),
      cwd,
      branch: branchAt(cwd),
      status: 'Queued',
      updated: 0,
      revision: 0,
    }
    this.tx(() => this.save(j, 'Queued'))
    return j
  }
  reply(id: string, body: string, revision: number, defer = false) {
    this.tx(() => {
      const j = this.get(id)
      if (j.archivedAt || !body.trim() || j.revision !== revision || j.cancel)
        throw Error('Request changed. Reopen the thread.')
      if (defer) {
        if (!j.owner || j.supplement)
          throw Error('Run ended or supplement already queued. Refresh the thread.')
        j.supplement = true
        this.save(j, 'Supplement queued', { kind: 'Reply', body })
        return
      }
      this.read(id)
      delete j.supplement
      j.revision++
      if (!j.owner) j.status = 'Queued'
      this.save(j, 'Reply', { kind: 'Reply', body })
    })
  }
  cancel(id: string) {
    this.tx(() => {
      const j = this.get(id)
      if (j.archivedAt) throw Error('Restore archived job first')
      j.revision++
      if (j.owner) j.cancel = true
      else j.status = 'Cancelled'
      this.read(id)
      this.save(j, 'Cancelled')
    })
  }
  claim(id: string, max?: number) {
    return this.tx(() => {
      const j = this.get(id)
      const running = this.jobs().filter((x) => x.owner)
      if (
        !runnable(j) ||
        repositoryId(j.cwd) !== repositoryId(this.cwd) ||
        j.branch !== branchAt(j.cwd) ||
        running.length >= 3 ||
        (max !== undefined && running.reduce((n, x) => n + Math.max(1, x.slots ?? 0), 0) >= max)
      )
        return
      j.owner = this.owner + '-' + crypto.randomUUID()
      j.status = 'Planning'
      j.started = Date.now()
      j.run = (j.run || 0) + 1
      this.save(j, j.status)
      return j
    })
  }
  update(
    id: string,
    patch: Partial<Pick<Job, 'status' | 'file' | 'slots' | 'operatorId'>>,
    event?: string,
    max?: number,
  ) {
    this.tx(() => {
      const j = this.get(id)
      if (!j.owner?.startsWith(this.owner + '-')) throw Error('Job stopped')
      if (j.cancel) return
      if (
        max !== undefined &&
        this.jobs().reduce((n, x) => n + ((x.id === id ? patch.slots : x.slots) ?? 0), 0) > max
      )
        throw Error('Agent limit reached. Wait or close unused agents.')
      this.save(Object.assign(j, patch), event)
    })
  }
  write(id: string) {
    this.tx(() => {
      const j = this.get(id)
      if (!j.owner?.startsWith(this.owner + '-') || j.cancel || j.branch !== branchAt(j.cwd))
        throw Error('Job stopped or branch changed')
      if (j.writer) return
      if (this.jobs().some((x) => x.writer && x.id !== id))
        throw Error('Workspace busy. Wait for other jobs before writing.')
      j.writer = true
      this.save(j)
    })
  }
  private release(j: Job, status: Status, letter?: Letter) {
    if (j.cancel) {
      status = 'Cancelled'
      letter = undefined
    }
    if (j.supplement && (status === 'Completed' || status === 'Waiting reply')) {
      status = 'Queued'
      letter = undefined
      j.revision++
    }
    delete j.supplement
    j.status = status
    delete j.cancel
    delete j.owner
    delete j.writer
    delete j.slots
    this.save(j, status, letter)
  }
  finish(job: Job, status: Status, letter?: Letter) {
    this.tx(() => {
      const j = this.get(job.id)
      if (!job.owner?.startsWith(this.owner + '-') || j.owner !== job.owner) return
      if (j.revision !== job.revision) this.release(j, 'Queued')
      else this.release(j, status, letter)
    })
  }
}

export type Trace = {
  kind: string
  agent?: string
  tool?: string
  call?: string
  elapsed?: number
  failed?: boolean
  tokens?: number
  inputTokens?: number
  cached?: number
  cost?: number
  context?: number
}
export type RunEvent = Trace & { run: number; id: number; time: number; body: string }
export function sanitize(text: string) {
  return text
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]|[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
    .replace(
      /(bearer\s+|(?:api[_-]?key|token|password|secret|authorization)["']?\s*[:=]\s*["']?)(?:bearer\s+)?[^\s,"']+|sk-[a-zA-Z0-9_-]{12,}/gi,
      '$1[redacted]',
    )
    .slice(0, 16000)
}

// Only count commands that launch a check. Paths like tests/core.test.js are not test runs.
export function isCheck(command: string) {
  return /(?:^|&&|[;|])\s*(?:env\s+)?(?:(?:-u\s+\w+|-i|\w+=\S+)\s+)*(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|build|check|lint|typecheck)(?=[:\s]|$)|(?:npx\s+)?(?:pytest|vitest|tsc|jest|eslint)\b|(?:go|cargo)\s+(?:test|build|check)\b|node\s+--test\b|(?:node|python3?)\s+(?:\.\/)?tests?\/)/.test(
    command,
  )
}
