import type { Config } from '../src/home.js'
import { cacheSummary, recentRuntime, fileVersion, observeFallback } from '../src/runtime.js'
import { createHash, randomUUID } from 'node:crypto'
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent'
import { Type } from 'typebox'
import { result } from '../src/common.js'
import { isCheck, sanitize } from '../src/kanban.js'
import type { Activity } from '../src/session-data.js'
import type { Assignment } from '../src/tasks.js'
import { usingPstack } from './pstack.js'

// Keep the transcript in Pi. Only index lifecycle data and references here.
export function runtime(
  pi: ExtensionAPI,
  activity: Activity,
  policy: Config['runtime'],
  worker?: Assignment,
  owner?: ExtensionContext,
) {
  let run = ''
  let unsubscribe: (() => void) | undefined
  let lastCommand = '',
    repeated = 0
  let timer: NodeJS.Timeout | undefined
  let cost = 0,
    warned = false
  function budget(ctx: ExtensionContext, reason: string) {
    if (!run || warned) return
    warned = true
    record(ctx, reason, 'limit')
    activity.board?.progress(reason)
    if (ctx.hasUI) ctx.ui.notify(reason, 'warning')
    if (policy.hardLimit === true) ctx.abort()
  }
  function checkpoint(ctx: ExtensionContext) {
    if (!run || worker) return
    const tasks = activity
      .tasks!.db(ctx)
      .list()
      .filter((t) => !['completed', 'cancelled'].includes(t.status))
      .slice(0, 15)
      .map((t) => ({ id: t.id, status: t.status, next: sanitize(t.nextAction || '').slice(0, 160) }))
    db(ctx)
      .prepare('INSERT OR REPLACE INTO checkpoints VALUES(?,?,?)')
      .run(run, Date.now(), JSON.stringify({ tasks, pending: [...pending.values()].map((p) => p.name) }))
  }
  const pending = new Map<string, { name: string; start: number; version?: ReturnType<typeof fileVersion> }>()
  const db = (ctx: ExtensionContext) => activity.tasks!.db(owner ?? ctx).db
  function snapshot(ctx: ExtensionContext, id?: string) {
    const sql = db(ctx)
    const { runs, evidence } = recentRuntime(sql, id)
    if (id && evidence[0]) {
      const file = sql.prepare('SELECT * FROM file_versions WHERE id=?').get(id)
      if (file) {
        evidence[0].path = file.path
        evidence[0].validity =
          fileVersion(ctx.cwd, file.path)?.stamp === file.stamp
            ? 'metadata unchanged'
            : 'changed or unavailable'
      } else evidence[0].validity = 'historical only'
    }
    const last = sql.prepare('SELECT * FROM checkpoints ORDER BY rowid DESC LIMIT 1').get()
    return { runs, evidence, checkpoint: last ? { ...last, data: JSON.parse(String(last.data)) } : undefined }
  }
  function record(ctx: ExtensionContext, name: string, status: string, ms = 0) {
    if (!run) return
    const id = randomUUID()
    db(ctx)
      .prepare('INSERT INTO evidence VALUES(?,?,?,?,?,?)')
      .run(id, run, Date.now(), sanitize(name).slice(0, 160), status, ms)
    return id
  }
  function finish(ctx: ExtensionContext, status: string) {
    if (!run) return
    clearTimeout(timer)
    unsubscribe?.()
    unsubscribe = undefined
    checkpoint(ctx)
    for (const p of pending.values()) record(ctx, p.name, 'interrupted', Date.now() - p.start)
    pending.clear()
    db(ctx).prepare('UPDATE runs SET status=?,ended=? WHERE id=?').run(status, Date.now(), run)
    run = ''
    if (!worker) activity.run = undefined
  }
  pi.on('before_agent_start', (e, ctx) => {
    finish(ctx, 'interrupted')
    const sql = db(ctx)
    const previous = sql
      .prepare('SELECT status FROM runs WHERE agent IS NULL ORDER BY rowid DESC LIMIT 1')
      .get()
    run = randomUUID()
    cost = 0
    warned = false
    repeated = 0
    lastCommand = ''
    unsubscribe = observeFallback(ctx.sessionManager.getSessionId(), (kind) =>
      record(ctx, 'bili ' + kind, 'fallback'),
    )
    if (policy.maxSeconds > 0 && policy.maxSeconds <= 2147483)
      timer = setTimeout(() => budget(ctx, 'Runtime time limit'), policy.maxSeconds * 1000).unref()
    const mode = worker
      ? 'agent'
      : activity.board
        ? 'kanban'
        : activity.loop
          ? 'loop'
          : typeof ctx.sessionManager.getBranch === 'function' && usingPstack(ctx)
            ? 'poteto'
            : 'chat'
    sql
      .prepare(
        'INSERT INTO runs(id,parent,entry,job,loop,agent,task,started,pid,status,inputTokens) VALUES(?,?,?,?,?,?,?,?,?,?,0)',
      )
      .run(
        run,
        worker?.parentRun ?? null,
        mode,
        activity.job ?? null,
        worker?.loop ?? activity.loop ?? null,
        worker?.id ?? null,
        worker?.task_id ?? null,
        Date.now(),
        process.pid,
        'running',
      )
    if (!worker) {
      activity.run = run
      if (activity.recall !== undefined) {
        record(ctx, 'memory recall · ' + activity.recall, 'ok')
        delete activity.recall
      }
      let hint = (
        {
          direct: 'Prefer direct execution.',
          thorough: 'Check assumptions and validate important outcomes.',
          parallel: 'Parallelize independent work where useful.',
        } as Record<string, string>
      )[policy.strategy]
      if (previous?.status === 'interrupted')
        hint =
          'Previous run interrupted. Respect newest input. Check runtime_status and current files before repeating side effects.'
      if (typeof hint === 'string') return { systemPrompt: e.systemPrompt + '\n' + hint }
    }
  })
  pi.on('tool_execution_start', (e, ctx) => {
    const a = e.args ?? {}
    let name = e.toolName
    if (name === 'bash' && isCheck(String(a.command))) name = 'check'
    if (name === 'read' && typeof a.path === 'string' && /SKILL\.md$/.test(a.path))
      name = 'skill read · ' + a.path.split('/').slice(-2).join('/')
    if (e.toolName === 'bash' && typeof a.command === 'string') {
      const key = createHash('sha256').update(a.command).digest('hex')
      repeated = lastCommand === key ? repeated + 1 : 1
      lastCommand = key
      if (repeated === 3) record(ctx, 'Repeated command · check for progress', 'warning')
    } else if (['write', 'edit'].includes(e.toolName)) {
      lastCommand = ''
      repeated = 0
    }
    pending.set(e.toolCallId, {
      name: sanitize(name),
      start: Date.now(),
      version: e.toolName === 'read' ? fileVersion(ctx.cwd, a.path) : undefined,
    })
    if (['compress', 'write', 'edit', 'bash'].includes(e.toolName)) checkpoint(ctx)
  })
  pi.on('tool_execution_end', (e, ctx) => {
    const p = pending.get(e.toolCallId)
    pending.delete(e.toolCallId)
    const id = record(ctx, p?.name ?? e.toolName, e.isError ? 'failed' : 'ok', p ? Date.now() - p.start : 0)
    if (id && !e.isError && p?.version && fileVersion(ctx.cwd, p.version.path)?.stamp === p.version.stamp)
      db(ctx).prepare('INSERT INTO file_versions VALUES(?,?,?)').run(id, p.version.path, p.version.stamp)
    if (['compress', 'write', 'edit', 'bash', 'task_create', 'task_update'].includes(e.toolName))
      checkpoint(ctx)
  })
  pi.on('session_compact', (_, ctx) => {
    checkpoint(ctx)
    record(ctx, 'compact', 'ok')
  })
  pi.on('message_end', ({ message: m }, ctx) => {
    if (!run || m.role !== 'assistant' || !m.usage) return
    const u = m.usage
    cost += u.cost?.total ?? 0
    if (policy.maxCost > 0 && cost >= policy.maxCost) budget(ctx, 'Runtime cost limit')
    db(ctx)
      .prepare(
        'UPDATE runs SET tokens=tokens+?,cached=cached+?,inputTokens=inputTokens+?,cost=cost+? WHERE id=?',
      )
      .run(
        u.totalTokens ?? 0,
        u.cacheRead ?? 0,
        Number.isFinite(u.input + u.cacheRead + u.cacheWrite) ? u.input + u.cacheRead + u.cacheWrite : null,
        u.cost?.total ?? 0,
        run,
      )
  })
  pi.on('agent_end', (e, ctx) => {
    const m = e.messages.at(-1)
    finish(
      ctx,
      m?.role === 'assistant' && ['error', 'aborted'].includes(m.stopReason) ? m.stopReason : 'ended',
    )
  })
  pi.on('session_shutdown', (_, ctx) => finish(ctx, 'interrupted'))
  if (!worker) {
    pi.registerCommand('runtime', {
      description: 'Recent execution and evidence',
      async handler(_, ctx) {
        const s = snapshot(ctx)
        ctx.ui.notify(
          [
            ...s.runs.map((r) =>
              [
                r.entry,
                r.agent,
                r.status,
                r.tokens + ' tokens',
                r.cached + ' cached' + (cacheSummary(r) ? ' (' + cacheSummary(r) + ')' : ''),
                '$' + Number(r.cost).toFixed(4),
              ]
                .filter(Boolean)
                .join(' · '),
            ),
            ...s.evidence.map((x) => x.name + ' · ' + x.status + ' · ' + x.ms + 'ms'),
          ].join('\n') || 'No runs',
        )
      },
    })
    pi.registerTool({
      name: 'runtime_status',
      label: 'Runtime',
      description:
        'Recent runs and tool evidence metadata, optionally by evidence ID. Historical results do not prove current validity.',
      parameters: Type.Object({ id: Type.Optional(Type.String()) }),
      async execute(_, p, s, u, ctx) {
        return result(JSON.stringify(snapshot(ctx, p.id)))
      },
    })
  }
  return snapshot
}
