import { recentRuntime } from './runtime.js'
import type { Assignment, Task } from './tasks.js'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import {
  SessionManager,
  ProjectTrustStore,
  hasTrustRequiringProjectResources,
} from '@earendil-works/pi-coding-agent'
import { Board, branchAt, type Job, sanitize } from './kanban.js'
import { dir } from './home.js'
import { git } from './repository.js'
import { repositoryId } from './worktrees.js'
import { loadSkillCatalog, validateSkillReferences } from './skill-references.js'

export function project(path: string) {
  if (!isAbsolute(path) || !statSync(path).isDirectory()) throw Error('Select an existing project directory')
  return realpathSync(path)
}
// Check the canonical target, including inherited denials for otherwise empty projects.
function defaultTrust(cwd: string) {
  const decision = new ProjectTrustStore(dir('agent')).get(cwd)
  return decision ?? !hasTrustRequiringProjectResources(cwd)
}
function reader(file: string) {
  const db = new DatabaseSync(file, { readOnly: true })
  db.exec('PRAGMA busy_timeout=3000')
  return db
}
export function targets(path: string) {
  const cwd = project(path)
  return [
    ...new Set([
      cwd,
      ...git(cwd, 'worktree', 'list', '--porcelain', '-z')
        .split('\0')
        .filter((l) => l.startsWith('worktree '))
        .map((l) => l.slice(9))
        .filter((p) => existsSync(p)),
    ]),
  ]
}
export class Boards {
  private index = new DatabaseSync(join(dir('kanban'), 'projects.sqlite'))
  private boards = new Map<string, Board>()
  private last = 0
  trustedProject(path: string) {
    const cwd = project(path)
    if (!this.trusted(cwd)) throw Error('Review project trust before starting this task: ' + cwd)
    return cwd
  }
  constructor(
    readonly cwd: string,
    private readonly trusted: (target: string) => boolean = defaultTrust,
  ) {
    this.index.exec(
      'PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS projects(path TEXT PRIMARY KEY, repo TEXT)',
    )
    this.add(cwd)
    this.refresh()
  }
  private refresh() {
    if (Date.now() - this.last < 2000) return
    this.last = Date.now()
    for (const name of readdirSync(dir('kanban'))) {
      const file = join(dir('kanban'), name, 'kanban.sqlite')
      if (!existsSync(file) || this.boards.has(name)) continue
      const db = reader(file)
      try {
        if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='jobs'").get()) continue
        for (const r of db.prepare("SELECT DISTINCT json_extract(data,'$.cwd') AS cwd FROM jobs").all()) {
          const path = String(r.cwd)
          if (existsSync(path) && repositoryId(path) === name) this.add(path)
        }
      } finally {
        db.close()
      }
    }
    for (const r of this.index.prepare('SELECT * FROM projects').all()) {
      const path = String(r.path)
      if (!this.boards.has(String(r.repo)) && existsSync(path) && repositoryId(path) === r.repo)
        this.add(path)
    }
  }
  add(path: string) {
    const cwd = project(path),
      repo = repositoryId(cwd)
    this.index.prepare('INSERT OR REPLACE INTO projects VALUES(?,?)').run(cwd, repo)
    if (!this.boards.has(repo)) this.boards.set(repo, new Board(cwd))
    return this.boards.get(repo)!
  }
  projects() {
    return [
      ...new Set([
        ...this.index
          .prepare('SELECT path FROM projects ORDER BY rowid DESC')
          .all()
          .map((r) => String(r.path)),
        ...this.jobs(true).map((j) => j.cwd),
      ]),
    ]
  }
  jobs(includeArchived = false) {
    this.refresh()
    return [...this.boards.values()]
      .flatMap((b) => b.jobs())
      .filter((j) => includeArchived || !j.archivedAt)
      .sort((a, b) => b.updated - a.updated)
  }
  board(id: string) {
    this.refresh()
    for (const b of this.boards.values()) if (b.db.prepare('SELECT 1 FROM jobs WHERE id=?').get(id)) return b
    throw Error('Unknown job')
  }
  get(id: string) {
    return this.board(id).get(id)
  }
  read(id: string) {
    this.board(id).read(id)
  }
  reply(id: string, text: string, revision: number, defer = false) {
    const board = this.board(id)
    const cwd = this.trustedProject(board.get(id).cwd)
    if (text.includes('/skill:')) validateSkillReferences(text, loadSkillCatalog(cwd))
    board.reply(id, text, revision, defer)
  }
  cancel(id: string) {
    this.board(id).cancel(id)
  }
  mail(id?: string) {
    return id
      ? this.board(id).mail(id)
      : [...this.boards.values()].flatMap((b) => b.mail()).sort((a, b) => (b.time || 0) - (a.time || 0))
  }
  sentPreviews() {
    return [...this.boards.values()].flatMap((board) => board.sentPreviews())
  }
  unread() {
    return [...this.boards.values()].reduce((n, b) => n + b.unread(), 0)
  }
  recover() {
    for (const b of this.boards.values()) b.recover()
  }
  close() {
    for (const b of this.boards.values()) b.db.close()
    this.index.close()
  }
  private entry(id: string, cwd: string, prompt: string) {
    const session = SessionManager.create(cwd)
    session.appendCustomEntry('lmtp-kanban', { id })
    session.appendSessionInfo('[Kanban] ' + prompt.replace(/\s+/g, ' ').slice(0, 80))
    session.appendMessage({ role: 'user', content: prompt, timestamp: Date.now() })
    return session.getSessionId()
  }
  link(id: string) {
    const b = this.board(id)
    return b.tx(() => {
      const job = b.get(id)
      if (!job.sessionId) {
        if (job.file && existsSync(job.file)) {
          const manager = SessionManager.open(job.file, dir('kanban', 'operators', job.id), job.cwd)
          job.operatorId = manager.getSessionId()
          const append = b.db.prepare('INSERT INTO events(job,time,body,meta) VALUES(?,?,?,?)')
          for (const entry of manager.getEntries()) {
            if (entry.type !== 'message' || entry.message.role !== 'assistant') continue
            const m = entry.message
            const body = m.content
              .filter((c) => c.type === 'text')
              .map((c) => c.text)
              .join('\n')
            if (body)
              append.run(
                id,
                m.timestamp,
                sanitize(body),
                JSON.stringify({ kind: 'assistant', agent: 'Operator', run: 0 }),
              )
          }
        }
        job.sessionId = this.entry(id, job.cwd, job.prompt)
        b.db.prepare('UPDATE jobs SET data=? WHERE id=?').run(JSON.stringify(job), id)
      }
      return job
    })
  }
  send(text: string, path = this.cwd, model?: string, expected?: string, effort?: Job['effort']) {
    if (!text.trim()) throw Error('Empty request')
    const cwd = this.trustedProject(path)
    if (text.includes('/skill:')) validateSkillReferences(text, loadSkillCatalog(cwd))
    const b = this.add(cwd),
      id = crypto.randomUUID()
    if (expected !== undefined && expected !== branchAt(cwd))
      throw Error('Branch changed. Refresh the project.')
    return b.send(text, { model, effort, sessionId: this.entry(id, cwd, text.trim()) }, id, cwd)
  }
  detail(id: string) {
    const existing = this.get(id)
    const j = existing.sessionId ? existing : this.link(id)
    const file =
      j.operatorId && existsSync(j.cwd)
        ? join(dir('tasks', repositoryId(j.cwd)), j.operatorId + '.sqlite')
        : undefined
    const agents: Assignment[] = [],
      tasks: Task[] = []
    let runtime: ReturnType<typeof recentRuntime> | undefined
    if (file && existsSync(file)) {
      const db = reader(file)
      try {
        if (
          db
            .prepare(
              "SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('runs','evidence')",
            )
            .get()?.n === 2
        )
          runtime = recentRuntime(db)
        for (const table of ['agents', 'items']) {
          if (!db.prepare('SELECT 1 FROM sqlite_master WHERE name=?').get(table)) continue
          for (const r of db.prepare('SELECT data FROM ' + table).all()) {
            const { file, pid, tree, ...item } = JSON.parse(String(r.data))
            if (item.output) item.output = sanitize(item.output)
            ;(table === 'agents' ? agents : tasks).push(item)
          }
        }
      } finally {
        db.close()
      }
    }
    return { agents, tasks, runtime, thread: this.mail(id), metrics: this.board(id).metrics(id) }
  }
}
