import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { dir } from './home.js'
import { repositoryId, type Tree } from './worktrees.js'

export type Assignment = {
  optional?: boolean
  parentRun?: string
  loop?: string
  id: string
  role: string
  model: string
  effort: string
  isolation: string
  cwd: string
  prompt: string
  task_id?: string
  tree?: Tree
  file?: string
  status: string
  output: string
  started?: number
  ended?: number
  pid?: number
}
export type Task = {
  runId?: string
  goal?: string
  acceptance?: string[]
  evidenceIds?: string[]
  artifactIds?: string[]
  summary?: string
  nextAction?: string
  blockedReason?: string
  required?: boolean
  id: string
  title: string
  parent?: string
  depends: string[]
  status: string
  owner?: string
  progress?: string
  result?: string
}
export const statuses = [
  'pending',
  'running',
  'waiting_input',
  'awaiting_review',
  'blocked',
  'completed',
  'failed',
  'cancelled',
]
export class Tasks {
  db: DatabaseSync
  constructor(cwd: string, session: string) {
    this.db = new DatabaseSync(
      join(dir('tasks', repositoryId(cwd)), session.replace(/[^a-z0-9-]/gi, '_') + '.sqlite'),
    )
    this.db.exec(`PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY,parent TEXT,entry TEXT,job TEXT,loop TEXT,agent TEXT,task TEXT,started INTEGER,pid INTEGER,status TEXT,ended INTEGER,tokens INTEGER DEFAULT 0,cached INTEGER DEFAULT 0,cost REAL DEFAULT 0);
 CREATE INDEX IF NOT EXISTS run_status ON runs(status);
 CREATE TABLE IF NOT EXISTS checkpoints(run TEXT PRIMARY KEY, time INTEGER, data TEXT);
 CREATE TABLE IF NOT EXISTS file_versions(id TEXT PRIMARY KEY,path TEXT,stamp TEXT);
 CREATE TABLE IF NOT EXISTS evidence(id TEXT PRIMARY KEY,run TEXT,time INTEGER,name TEXT,status TEXT,ms INTEGER);
 CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY, data TEXT);
 CREATE TABLE IF NOT EXISTS events(id TEXT, time INTEGER, data TEXT);
 CREATE TABLE IF NOT EXISTS agents(id TEXT PRIMARY KEY, data TEXT);`)
    if (
      !this.db
        .prepare('PRAGMA table_info(runs)')
        .all()
        .some((c) => c.name === 'inputTokens')
    ) {
      this.db.exec('BEGIN IMMEDIATE')
      try {
        if (
          !this.db
            .prepare('PRAGMA table_info(runs)')
            .all()
            .some((c) => c.name === 'inputTokens')
        )
          this.db.exec('ALTER TABLE runs ADD COLUMN inputTokens INTEGER')
        this.db.exec('COMMIT')
      } catch (error) {
        this.db.exec('ROLLBACK')
        throw error
      }
    }
    for (const r of this.db.prepare("SELECT DISTINCT pid FROM runs WHERE status='running'").all()) {
      try {
        process.kill(Number(r.pid), 0)
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ESRCH')
          this.db.prepare("UPDATE runs SET status='interrupted' WHERE pid=? AND status='running'").run(r.pid)
      }
    }
    for (const a of this.agents()) {
      if (!a.pid) continue
      try {
        process.kill(a.pid, 0)
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ESRCH')
          this.record({
            ...a,
            status: ['starting', 'running'].includes(a.status) ? 'interrupted' : a.status,
            pid: undefined,
          })
      }
    }
  }
  transaction<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const value = fn()
      this.db.exec('COMMIT')
      return value
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  list(): Task[] {
    return this.db
      .prepare('SELECT data FROM items')
      .all()
      .map((r) => JSON.parse(String(r.data)))
  }
  agents(): Assignment[] {
    return this.db
      .prepare('SELECT data FROM agents')
      .all()
      .map((r) => JSON.parse(String(r.data)))
  }
  get(id: string) {
    const task = this.list().find((t) => t.id === id)
    if (!task) throw Error('Unknown task ' + id)
    return task
  }
  history(id: string) {
    return this.db
      .prepare('SELECT time,data FROM events WHERE id=? ORDER BY rowid')
      .all(id)
      .map((r) => ({ time: r.time, ...JSON.parse(String(r.data)) }))
  }
  save(t: Task) {
    const data = JSON.stringify(t)
    this.db.prepare('INSERT OR REPLACE INTO items VALUES(?,?)').run(t.id, data)
    this.db.prepare('INSERT INTO events VALUES(?,?,?)').run(t.id, Date.now(), data)
  }
  update(input: Partial<Task>) {
    return this.transaction(() => {
      const tasks = this.list()
      const old = input.id ? this.get(input.id) : undefined
      const t: Task = {
        id: 'task-' + (tasks.length + 1),
        title: '',
        status: 'pending',
        depends: [],
        ...old,
        ...input,
      }
      if (!t.title.trim() || !statuses.includes(t.status)) throw Error('Invalid title or status')
      const all = new Map(tasks.map((x) => [x.id, x]))
      all.set(t.id, t)
      const seen = new Set<string>(),
        stack = new Set<string>()
      function visit(id: string) {
        if (stack.has(id)) throw Error('Dependency cycle')
        if (seen.has(id)) return
        const node = all.get(id)
        if (!node) throw Error('Unknown dependency ' + id)
        stack.add(id)
        for (const dep of node.depends) visit(dep)
        for (const child of all.values()) if (child.parent === id) visit(child.id)
        stack.delete(id)
        seen.add(id)
      }
      if (t.parent && !all.has(t.parent)) throw Error('Unknown parent')
      for (const id of all.keys()) visit(id)
      for (const item of all.values()) {
        if (
          ['running', 'completed'].includes(item.status) &&
          item.depends.some((d) => all.get(d)?.status !== 'completed')
        )
          throw Error('Unfinished dependencies')
        if (
          item.parent &&
          all.get(item.parent)?.status === 'completed' &&
          !['completed', 'cancelled'].includes(item.status)
        )
          throw Error('Unfinished subtasks')
      }
      if (
        this.agents().some((a) => a.task_id === t.id && ['starting', 'running'].includes(a.status)) &&
        (t.owner !== old?.owner || t.status !== 'running')
      )
        throw Error('Close active worker first')
      this.save(t)
      return t
    })
  }
  record(a: Assignment, claim = false) {
    this.transaction(() => {
      if (claim && this.agents().some((old) => old.id === a.id && (old.pid || !a.file)))
        throw Error('Agent ID already in use')
      const active = ['starting', 'running'].includes(a.status)
      if (a.task_id) {
        const t = this.get(a.task_id)
        if (active) {
          if (
            ['completed', 'cancelled', 'waiting_input'].includes(t.status) ||
            t.depends.some((d) => this.get(d).status !== 'completed')
          )
            throw Error('Task not runnable')
          if (
            this.agents().some(
              (other) =>
                other.task_id === t.id && other.id !== a.id && ['starting', 'running'].includes(other.status),
            )
          )
            throw Error('Task already running')
          this.save({ ...t, owner: a.id, status: 'running', progress: a.status })
        } else if (t.owner === a.id && t.status === 'running') {
          this.save({
            ...t,
            status: a.status === 'failed' ? 'failed' : a.status === 'done' ? 'awaiting_review' : 'blocked',
            progress: a.status === 'done' ? 'Awaiting review' : a.status,
            result: a.output,
          })
        }
      }
      this.db.prepare('INSERT OR REPLACE INTO agents VALUES(?,?)').run(a.id, JSON.stringify(a))
    })
  }
}
