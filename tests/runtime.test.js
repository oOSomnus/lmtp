import './isolate.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const tmp = mkdtempSync(join(tmpdir(), 'lmtp-runtime-'))
process.env.LMTP_HOME = join(tmp, 'home')
const cwd = join(tmp, 'repo')
mkdirSync(cwd)
const git = (...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
git('init', '-q')
writeFileSync(join(cwd, 'file'), 'base')
git('add', 'file')
git('-c', 'user.name=test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'base')
test.after(() => rmSync(tmp, { recursive: true, force: true }))
const { runtime } = await import('../dist/extensions/runtime.js')
const { Tasks } = await import('../dist/src/tasks.js')
const { Board } = await import('../dist/src/kanban.js')
const { defaults } = await import('../dist/src/home.js')
function fixture(id, policy = {}, worker, shared) {
  const hooks = {}
  const tasks = shared?.tasks.db() ?? new Tasks(cwd, id)
  const activity = shared ?? { tasks: { db: () => tasks } }
  let aborts = 0
  const ctx = { cwd, sessionManager: { getSessionId: () => id }, abort: () => aborts++ }
  const pi = { on: (name, fn) => (hooks[name] = fn), registerTool() {}, registerCommand() {} }
  const snapshot = runtime(pi, activity, { ...defaults.runtime, ...policy }, worker, ctx)
  return {
    activity,
    tasks,
    emit: (name, e = {}) => hooks[name](e, ctx),
    snapshot: (id) => snapshot(ctx, id),
    aborts: () => aborts,
  }
}
test('lightweight turns, parent linkage, usage, recall and private-safe evidence', () => {
  const f = fixture('root')
  f.activity.recall = 2
  assert.equal(f.emit('before_agent_start', { systemPrompt: 'base' }), undefined)
  const child = fixture(
    'child',
    {},
    { id: 'agent-1', parentRun: f.activity.run, task_id: 'task-1' },
    f.activity,
  )
  child.emit('before_agent_start')
  child.emit('tool_execution_start', {
    toolName: 'bash',
    toolCallId: 'a',
    args: { command: 'npm test --token=private-value' },
  })
  child.emit('tool_execution_end', { toolName: 'bash', toolCallId: 'a', isError: true })
  child.emit('agent_end', { messages: [] })
  f.emit('message_end', {
    message: {
      role: 'assistant',
      usage: { totalTokens: 90, input: 8, cacheWrite: 2, cacheRead: 70, cost: { total: 0.1 } },
    },
  })
  f.emit('agent_end', { messages: [] })
  const s = f.snapshot()
  assert.equal(s.runs[0].parent, s.runs[1].id)
  assert.equal(s.runs[1].cached, 70)
  assert.equal(s.runs[1].inputTokens, 80)
  assert.equal(s.evidence[0].name, 'check')
  assert.equal(s.evidence[0].status, 'failed')
  assert.match(s.evidence[1].name, /recall.*2/)
  assert.doesNotMatch(JSON.stringify(s), /private-value/)
  assert.deepEqual(f.tasks.list(), [])
  f.tasks.db.close()
})
test('recovery preserves pending effects and never replays them', () => {
  const f = fixture('restart')
  f.emit('before_agent_start')
  f.emit('tool_execution_start', { toolName: 'write', toolCallId: '1' })
  f.tasks.db.exec('UPDATE runs SET pid=2147483646')
  f.tasks.db.close()
  const g = fixture('restart')
  assert.equal(g.snapshot().runs[0].status, 'interrupted')
  assert.match(g.emit('before_agent_start', { systemPrompt: 'base' }).systemPrompt, /interrupted/)
  assert.deepEqual(g.snapshot().checkpoint.data.pending, ['write'])
  assert.equal(g.snapshot().evidence.length, 0)
  g.emit('session_shutdown')
  g.tasks.db.close()
})
test('hard budget is opt-in and fires once', () => {
  const f = fixture('limits', { maxCost: 1, hardLimit: true })
  f.emit('before_agent_start')
  for (let i = 0; i < 3; i++)
    f.emit('message_end', { message: { role: 'assistant', usage: { cost: { total: 0.6 } } } })
  assert.equal(f.aborts(), 1)
  f.emit('session_shutdown')
  f.tasks.db.close()
})
test('supplement queues once without invalidating running revision or delivering stale outcome', () => {
  const b = new Board(cwd)
  const job = b.send('first')
  const active = b.claim(job.id)
  b.reply(job.id, 'second', active.revision, true)
  assert.equal(b.get(job.id).revision, active.revision)
  assert.throws(() => b.reply(job.id, 'duplicate', active.revision, true))
  b.finish(active, 'Completed', { kind: 'Delivery', body: 'obsolete' })
  assert.equal(b.get(job.id).status, 'Queued')
  assert.equal(b.mail(job.id)[0].body, 'second')
  const next = b.claim(job.id)
  b.reply(job.id, 'interrupt', next.revision)
  assert.notEqual(b.get(job.id).revision, next.revision)
  b.finish(next, 'Completed')
  assert.equal(b.get(job.id).status, 'Queued')
  b.db.close()
})
if (process.env.LMTP_BENCHMARK)
  test('offline runtime benchmark', () => {
    const f = fixture('benchmark')
    const start = performance.now()
    for (let i = 0; i < 100; i++) {
      f.emit('before_agent_start')
      f.emit('agent_end', { messages: [] })
    }
    console.log('100 local turns (ms)', performance.now() - start)
    assert.equal(f.tasks.db.prepare('select count(*) n from runs').get().n, 100)
    f.tasks.db.close()
  })
test('worktree snapshot separates selected edits from worker changes without altering the source index', async () => {
  const { createTree, treeChanges } = await import('../dist/src/worktrees.js')
  writeFileSync(join(cwd, 'file'), 'staged')
  git('add', 'file')
  writeFileSync(join(cwd, 'file'), 'unstaged')
  writeFileSync(join(cwd, 'extra'), 'new')
  writeFileSync(join(cwd, '.env'), 'private')
  assert.throws(() => createTree(cwd, 'HEAD', ['.env']), /Unsafe/)
  const t = createTree(cwd, 'HEAD', ['file', 'extra'])
  assert.equal(readFileSync(join(t.path, 'file'), 'utf8'), 'unstaged')
  assert.equal(treeChanges(t).bytes, 0)
  writeFileSync(join(t.path, 'extra'), 'worker')
  assert.match(treeChanges(t).diff, /worker/)
  assert.throws(() => treeChanges(t, true), /manual/)
  assert.equal(git('show', ':file'), 'staged')
  assert.equal(readFileSync(join(cwd, 'extra'), 'utf8'), 'new')
})
test('read evidence detects edits and Bili diagnostics stay in the matching session', async () => {
  const { noteFallback } = await import('../dist/src/runtime.js')
  const f = fixture('evidence')
  f.emit('before_agent_start')
  f.emit('tool_execution_start', { toolName: 'read', toolCallId: 'read', args: { path: 'file' } })
  f.emit('tool_execution_end', { toolName: 'read', toolCallId: 'read' })
  const id = f.snapshot().evidence[0].id
  const get = () => f.snapshot(id).evidence[0]
  assert.equal(get().validity, 'metadata unchanged')
  writeFileSync(join(cwd, 'file'), 'changed again')
  assert.equal(get().validity, 'changed or unavailable')
  noteFallback('bili-plugin: legacy id lane bail — sid=other')
  noteFallback('bili-plugin: legacy id lane bail — sid=evidence')
  assert.equal(f.snapshot().evidence.filter((x) => x.status === 'fallback').length, 1)
  f.emit('agent_end', { messages: [] })
  f.tasks.db.close()
})

test('existing runtime rows retain their totals without inventing a cache hit rate', async () => {
  const { recentRuntime, cacheSummary } = await import('../dist/src/runtime.js')
  const legacy = new Tasks(cwd, 'old-runs')
  legacy.db.exec(`ALTER TABLE runs DROP COLUMN inputTokens;
    INSERT INTO runs(id, status, tokens, cached) VALUES('old', 'ended', 130, 80)`)
  assert.equal(cacheSummary(recentRuntime(legacy.db).runs[0]), '')
  legacy.db.close()
  const migrated = new Tasks(cwd, 'old-runs')
  try {
    const row = recentRuntime(migrated.db).runs[0]
    assert.equal(row.tokens, 130)
    assert.equal(row.cached, 80)
    assert.equal(row.inputTokens, null)
    assert.equal(cacheSummary(row), '')
    assert.equal(cacheSummary({ cached: 80, inputTokens: 100 }), 'cache 80.0%')
  } finally {
    migrated.db.close()
  }
})
