import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { dir } from './home.js'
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
  revision: number
  writer?: boolean
  slots?: number
  cancel?: boolean
}
export type Letter = {
  kind: 'Question' | 'Assistance' | 'Delivery' | 'Reply'
  body: string
  questions?: Question[]
}
export type Mail = Letter & { id: number; job: string; unread: number }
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
  get(id: string): Job {
    const r = this.db.prepare('SELECT data FROM jobs WHERE id=?').get(id)
    if (!r) throw Error('Unknown job')
    return JSON.parse(String(r.data))
  }
  mail(id?: string): Mail[] {
    return this.db
      .prepare(
        'SELECT * FROM messages ' +
          (id ? 'WHERE job=?' : "WHERE json_extract(data,'$.kind') != 'Reply'") +
          ' ORDER BY id DESC',
      )
      .all(...(id ? [id] : []))
      .map((r) => ({ ...JSON.parse(String(r.data)), id: r.id, job: r.job, unread: r.unread }))
  }
  unread() {
    return Number(this.db.prepare('SELECT count(*) AS n FROM messages WHERE unread=1').get()!.n)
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
  private save(j: Job, event?: string, letter?: Letter) {
    if (event) {
      j.updated = Date.now()
      this.db.prepare('INSERT INTO events(job,time,body) VALUES(?,?,?)').run(j.id, j.updated, event)
    }
    if (letter && letter.kind !== 'Reply') j.revision++
    if (letter)
      this.db
        .prepare('INSERT INTO messages(job,data,unread) VALUES(?,?,?)')
        .run(j.id, JSON.stringify(letter), Number(letter.kind !== 'Reply'))
    this.db.prepare('INSERT OR REPLACE INTO jobs VALUES(?,?)').run(j.id, JSON.stringify(j))
  }
  send(prompt: string) {
    if (!prompt.trim()) throw Error('Empty request')
    const j: Job = {
      id: crypto.randomUUID(),
      prompt: prompt.trim(),
      cwd: this.cwd,
      branch: branchAt(this.cwd),
      status: 'Queued',
      updated: 0,
      revision: 0,
    }
    this.tx(() => this.save(j, 'Queued'))
    return j
  }
  reply(id: string, body: string, revision: number) {
    this.tx(() => {
      const j = this.get(id)
      if (!body.trim() || j.revision !== revision || j.cancel)
        throw Error('Request changed. Reopen the thread.')
      this.read(id)
      j.revision++
      if (!j.owner) j.status = 'Queued'
      this.save(j, 'Reply', { kind: 'Reply', body })
    })
  }
  cancel(id: string) {
    this.tx(() => {
      const j = this.get(id)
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
        j.cwd !== this.cwd ||
        j.branch !== branchAt(this.cwd) ||
        running.length >= 3 ||
        (max !== undefined && running.reduce((n, x) => n + Math.max(1, x.slots ?? 0), 0) >= max)
      )
        return
      j.owner = this.owner + '-' + crypto.randomUUID()
      j.status = 'Planning'
      this.save(j, j.status)
      return j
    })
  }
  update(id: string, patch: Partial<Pick<Job, 'status' | 'file' | 'slots'>>, event?: string, max?: number) {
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
