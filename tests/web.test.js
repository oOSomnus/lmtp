import './isolate.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const temp = mkdtempSync(join(tmpdir(), 'lmtp-web-'))
test.after(() => rmSync(temp, { recursive: true, force: true }))
process.env.LMTP_HOME = join(temp, 'data')
mkdirSync(process.env.LMTP_HOME)
writeFileSync(join(process.env.LMTP_HOME, 'config.json'), JSON.stringify({ compaction: 'pi', pstack: false }))
const { resources, dispatch, skillPaths: webSkillPaths } = await import('../dist/src/web.js')
const { gitPanel } = await import('../dist/src/web-git.js')
const { webArgs } = await import('../dist/src/web-cli.js')
function repo(name) {
  const cwd = join(temp, name)
  execFileSync('git', ['init', '-q', '-b', 'main', cwd])
  return cwd
}
test('web resources and skill listing expose pstack skills only when enabled', async () => {
  const { bundle, workspace } = await import('../dist/src/pstack.js')
  const pstackSkills = join(bundle, 'skills')
  const bennySkills = join(bundle, 'automations', 'benny', 'skills')
  const cwd = repo('pstack-web')
  const local = join(workspace(cwd), 'skills')
  const config = join(process.env.LMTP_HOME, 'config.json')
  mkdirSync(join(pstackSkills, 'poteto-mode'), { recursive: true })
  mkdirSync(bennySkills, { recursive: true })
  writeFileSync(
    join(pstackSkills, 'poteto-mode', 'SKILL.md'),
    '---\nname: poteto-mode\ndescription: pstack web fixture\n---\nbody\n',
  )
  try {
    assert.ok(!(await resources(cwd)).skills.includes(pstackSkills))
    assert.deepEqual(await webSkillPaths(cwd), { additionalSkillPaths: [local], readOnlyRoots: [] })
    writeFileSync(config, JSON.stringify({ compaction: 'pi', pstack: true }))
    const loaded = await resources(cwd)
    assert.ok(loaded.skills.includes(pstackSkills))
    assert.ok(loaded.skills.includes(bennySkills))
    const paths = await webSkillPaths(cwd)
    assert.deepEqual(paths.additionalSkillPaths, [local, pstackSkills, bennySkills])
    assert.deepEqual(paths.readOnlyRoots, [pstackSkills, bennySkills])
    assert.deepEqual(loaded.skills, [join(process.env.LMTP_HOME, 'agent', 'skills'), ...paths.additionalSkillPaths])
    const { DefaultResourceLoader } = await import('@earendil-works/pi-coding-agent')
    const loader = new DefaultResourceLoader({
      cwd,
      agentDir: join(process.env.LMTP_HOME, 'agent'),
      noSkills: true,
      additionalSkillPaths: loaded.skills,
    })
    await loader.reload()
    assert.ok(loader.getSkills().skills.some((skill) => skill.name === 'poteto-mode'))
  } finally {
    writeFileSync(config, JSON.stringify({ compaction: 'pi', pstack: false }))
    rmSync(bundle, { recursive: true, force: true })
  }
})
test('the web launcher accepts only local port and project options', () => {
  assert.throws(() => webArgs(['--hostname', '0.0.0.0']))
  assert.throws(() => webArgs(['--port', '65536']))
  assert.throws(() => webArgs(['--port', '-1']))
  assert.equal(webArgs(['--no-open'])['no-open'], true)
})
test('web guard blocks duplicate launches even before binding and releases on crash', async () => {
  const script = `import { guardWeb } from './dist/src/web-cli.js'
    if (!guardWeb(Number(process.argv[1]))) process.exit(1)`
  const args = ['--input-type=module', '-e']
  const owner = spawn(process.execPath, [...args, script + '; console.log("locked"); setInterval(() => {}, 1000)', '30141'])
  const exited = once(owner, 'exit')
  const check = (port) => spawnSync(process.execPath, [...args, script, port], { encoding: 'utf8', timeout: 10000 })
  try {
    await Promise.race([once(owner.stdout, 'data'), exited.then(() => { throw Error('owner exited early') })])
    if (process.platform !== 'win32') owner.kill('SIGSTOP')
    const duplicate = check('30141')
    assert.equal(duplicate.status, 1)
    assert.match(duplicate.stderr, /already owns port 30141/)
    assert.equal(check('30142').status, 0)
  } finally {
    owner.kill('SIGKILL')
    await exited
  }
  assert.equal(check('30141').status, 0)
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
test('Kanban reports survive trace pagination and omit partial, failed and worker messages', async () => {
  const { Board } = await import('../dist/src/kanban.js')
  const board = new Board(repo('reports'))
  const { id } = board.send('review')
  const job = board.claim(id)
  const operator = { kind: 'assistant', agent: 'Operator' }
  board.record(job, operator, 'First stage')
  for (let i = 0; i < 101; i++) board.record(job, { kind: 'result' }, 'tool')
  board.record(job, { ...operator, kind: 'stream' }, 'partial')
  board.record(job, { ...operator, failed: true }, 'error')
  board.record(job, { ...operator, agent: 'agent-1' }, 'worker')
  board.record(job, operator, '  ')
  board.record(job, operator, 'Verified')
  assert.deepEqual(
    board.reports(id).map((row) => row.body),
    ['First stage', 'Verified'],
  )
  for (let i = 0; i < 51; i++) board.record(job, operator, 'Report ' + i)
  const recent = board.reports(id)
  assert.equal(recent.length, 50)
  assert.equal(recent[0].body, 'Report 1')
  assert.equal(recent.at(-1).body, 'Report 50')
  assert.deepEqual(board.reports(id, recent[0].id).map((row) => row.body), ['First stage', 'Verified', 'Report 0'])
  board.db.close()
})

test('Sent shows only the latest reply per thread and keeps it out of the inbox', async () => {
  const { Board } = await import('../dist/src/kanban.js')
  const board = new Board(repo('sent'))
  const { id } = board.send('Subject\n\nOriginal')
  board.reply(id, 'First', board.get(id).revision)
  board.reply(id, 'Latest', board.get(id).revision)
  assert.deepEqual(board.sentPreviews().map((row) => row.body), ['Latest'])
  assert.deepEqual(board.mail(), [])
  assert.equal(board.mail(id).length, 2)
  board.db.close()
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
