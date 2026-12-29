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
