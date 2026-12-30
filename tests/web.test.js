import './isolate.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const temp = mkdtempSync(join(tmpdir(), 'lmtp-web-'))
test.after(() => rmSync(temp, { recursive: true, force: true }))
process.env.LMTP_HOME = join(temp, 'data')
mkdirSync(process.env.LMTP_HOME)
writeFileSync(join(process.env.LMTP_HOME, 'config.json'), JSON.stringify({ compaction: 'pi', pstack: false }))
const { resources, dispatch } = await import('../dist/src/web.js')
const { gitPanel } = await import('../dist/src/web-git.js')
const { webArgs } = await import('../dist/src/web-cli.js')
function repo(name) {
  const cwd = join(temp, name)
  execFileSync('git', ['init', '-q', '-b', 'main', cwd])
  return cwd
}
test('the web launcher accepts only local port and project options', () => {
  assert.throws(() => webArgs(['--hostname', '0.0.0.0']))
  assert.throws(() => webArgs(['--port', '65536']))
  assert.throws(() => webArgs(['--port', '-1']))
  assert.equal(webArgs(['--no-open'])['no-open'], true)
})
test('Git stages literal paths and refuses a stale staged snapshot', async () => {
  const cwd = repo('git')
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' })
  git('config', 'user.name', 'Tester')
  git('config', 'user.email', 'test@example.com')
  const file = '[x].txt'
  writeFileSync(join(cwd, file), 'first')
  writeFileSync(join(cwd, 'x.txt'), 'second')
  const state = await gitPanel(cwd, { action: 'stage', id: file })
  assert.equal(git('diff', '--cached', '--name-only').trim(), file)
  assert.match((await gitPanel(cwd, { action: 'cached', id: file })).preview.patch, /\+first/)
  await gitPanel(cwd, { action: 'stage', id: 'x.txt' })
  await assert.rejects(gitPanel(cwd, { action: 'commit', id: state.tree, text: 'Stale' }), /Review staged/)
  await gitPanel(cwd, { action: 'unstage', id: file })
  await assert.rejects(gitPanel(cwd, { action: 'stage', id: '../file' }))
  const { tree } = await gitPanel(cwd, { action: 'stage', id: file })
  await gitPanel(cwd, { action: 'commit', id: tree, text: 'Initial' })
  assert.equal((await gitPanel(cwd, { action: 'branch', text: 'next' })).branch, 'next')
  assert.equal((await gitPanel(cwd, { action: 'switch', text: 'main' })).branch, 'main')
})
test('web sessions isolate projects, persist questions and resume pending loops paused', async () => {
  const a = repo('a'),
    b = repo('b')
  const r = await resources(a)
  assert.notEqual(r.state, (await resources(b)).state)
  async function open(id) {
    const handlers = {},
      tools = {},
      messages = []
    const pi = {
      on: (name, fn) => (handlers[name] ??= []).push(fn),
      registerCommand() {},
      registerTool(tool) {
        tools[tool.name] = tool
      },
      sendMessage(message) {
        messages.push(message)
      },
    }
    const ctx = {
      mode: 'tui',
      cwd: a,
      hasUI: true,
      sessionManager: { getSessionId: () => id },
      ui: { setStatus() {}, notify() {} },
    }
    for (const f of r.factories.filter((f) => ['AskUser', 'Loop'].includes(f.name))) await f.factory(pi)
    for (const fn of handlers.session_start) await fn({}, ctx)
    return {
      messages,
      ask: () =>
        tools.ask_user.execute('test', { questions: [{ type: 'text', question: 'What?' }] }, null, null, ctx),
      close: async () => {
        for (const fn of handlers.session_shutdown) await fn({}, ctx)
      },
    }
  }
  const key = Symbol.for('@agegr/pi-web/session-liveness/v1')
  const providers = new Set()
  globalThis[key] = {
    register(p) {
      providers.add(p)
      return () => providers.delete(p)
    },
  }
  test.after(() => {
    delete globalThis[key]
  })
  const s = await open('first')
  assert.equal(
    [...providers].some((p) => p.isActive()),
    false,
  )
  await s.ask()
  await dispatch('first', 'loops', { action: 'create', text: '1h Check status' })
  assert.equal([...providers].filter((p) => p.isActive()).length, 2)
  await s.close()
  assert.equal(providers.size, 0)
  await assert.rejects(dispatch('first', 'loops', {}))
  const second = await open('second')
  assert.deepEqual(await dispatch('second', 'questions', {}), [])
  await second.close()
  const restored = await open('first')
  assert.equal((await dispatch('first', 'loops', {}))[0].status, 'paused')
  const [q] = await dispatch('first', 'questions', {})
  const reply = { action: 'answer', id: q.id, answers: [{ selected: [], custom: 'OK' }] }
  await dispatch('first', 'questions', reply)
  await assert.rejects(dispatch('first', 'questions', reply), /expired/)
  assert.equal(restored.messages.length, 1)
  await restored.close()
})

test('Kanban uses the resolved target for trust and releases the runtime on every switch', async () => {
  const { ProjectTrustStore } = await import('@earendil-works/pi-coding-agent')
  const { Board } = await import('../dist/src/kanban.js')
  const source = repo('trusted-origin'),
    target = repo('other-target')
  const store = new ProjectTrustStore(join(process.env.LMTP_HOME, 'agent'))
  const db = new Board(target),
    j = db.send('protected', { sessionId: 'fixture' })
  db.cancel(j.id)
  const revision = db.get(j.id).revision
  db.db.close()
  store.set(target, false)
  const factory = (await resources(source)).factories.find((f) => f.name === 'Kanban')
  for (const reason of ['new', 'resume', 'fork']) {
    const events = {},
      id = 'test-' + reason
    const pi = {
      on(name, fn) {
        ;(events[name] ??= []).push(fn)
      },
      registerCommand() {},
    }
    await factory.factory(pi)
    const ctx = {
      cwd: source,
      mode: 'rpc',
      sessionManager: { getSessionId: () => id, getEntries: () => [] },
      model: { provider: 'mock', id: 'current', reasoning: true },
      modelRegistry: { getAvailable: () => [] },
      ui: { setStatus() {}, notify() {} },
    }
    for (const fn of events.session_start) await fn({}, ctx)
    const call = (args) => dispatch(id, 'board', args)
    const snapshot = await call({})
    assert.ok(snapshot.models.includes('mock/current'))
    assert.ok(snapshot.efforts['mock/current'].includes('high'))
    store.set(source, false)
    await assert.rejects(
      call({ action: 'send', model: 'mock/current', effort: 'high', text: 'current' }),
      /project trust/,
    )
    await assert.rejects(call({ action: 'send', model: 'mock/unknown', text: 'unknown' }), /Unknown model/)
    await assert.rejects(call({ action: 'send', text: 'implicit' }), /project trust/)
    store.set(source, true)
    await assert.rejects(call({ action: 'send', text: 'explicit', cwd: target }), /project trust/)
    for (const action of ['reply', 'retry'])
      await assert.rejects(call({ action, id: j.id, cwd: source, text: 'resume', revision }), /project trust/)
    const result = await call({ id: j.id })
    assert.equal(result.jobs.find((job) => job.id === j.id).revision, revision)
    for (const fn of events.session_shutdown) await fn({ reason }, ctx)
    await assert.rejects(call({}), /active LMTP/)
  }
})
test('Kanban separates test commands from references to test files', async () => {
  const { isCheck } = await import('../dist/src/kanban.js')
  for (const cmd of [
    'cd repo && npm run test:web',
    'env -i PATH="$PATH" HOME="$HOME" npm run test:terminal',
    'npm test && npm run build:web',
    'npx tsc --noEmit',
  ])
    assert.ok(isCheck(cmd), cmd)
  for (const cmd of [
    'git diff -- tests/core.test.js',
    'sed -n 1,30p tests/web.test.js',
    'rg "test|build" src',
  ])
    assert.ok(!isCheck(cmd), cmd)
})

test('Kanban read-only connections tolerate a short exclusive writer lock', async () => {
  const { Worker } = await import('node:worker_threads')
  const { once } = await import('node:events')
  const { Boards } = await import('../dist/src/boards.js')
  const { Board } = await import('../dist/src/kanban.js')
  const { Tasks } = await import('../dist/src/tasks.js')
  const { repositoryId } = await import('../dist/src/worktrees.js')
  const origin = repo('lock-origin'),
    target = repo('lock-target')
  const board = new Board(target)
  const id = board.send('lock', { sessionId: 'lock-test' }).id
  const job = board.claim(id)
  board.update(id, { operatorId: 'fixture' })
  board.finish(job, 'Completed')
  board.db.close()
  const tasks = new Tasks(target, 'fixture')
  tasks.update({ title: 'locked' })
  tasks.db.close()
  const repoId = repositoryId(target)
  async function hold(file) {
    const worker = new Worker(
      `
      const {workerData,parentPort}=require('node:worker_threads')
      const db=new (require('node:sqlite').DatabaseSync)(workerData)
      db.exec('BEGIN EXCLUSIVE')
      parentPort.postMessage('locked')
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,300)
      db.exec('COMMIT')
      db.close()
    `,
      { eval: true, workerData: file },
    )
    await once(worker, 'message')
  }
  await hold(join(process.env.LMTP_HOME, 'kanban', repoId, 'kanban.sqlite'))
  const boards = new Boards(origin)
  try {
    assert.ok(boards.jobs().some((j) => j.id === id))
    await hold(join(process.env.LMTP_HOME, 'tasks', repoId, 'fixture.sqlite'))
    assert.equal(boards.detail(id).tasks[0].title, 'locked')
  } finally {
    boards.close()
  }
})

test('Linux memory handles missing swap counters and zero available bytes', async () => {
  const { linuxMemory } = await import('../dist/src/system-usage.js')
  const info = 'MemAvailable: 0 kB\nSwapTotal: 10 kB\n'
  assert.deepEqual(linuxMemory(info), { available: 0, swap: undefined })
  assert.equal(linuxMemory(info + 'SwapFree: 8 kB').swap, 2048)
  assert.equal(linuxMemory(info + 'SwapFree: invalid').swap, undefined)
  assert.equal(linuxMemory(info + 'SwapFree: 12 kB').swap, undefined)
})
