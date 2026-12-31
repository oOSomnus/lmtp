import './isolate.mjs'
import test from 'node:test'
import undici from 'undici'
import assert from 'node:assert/strict'
import {
  openSync,
  closeSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  existsSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
const tmp = mkdtempSync(join(tmpdir(), 'lmtp-test-'))
process.env.LMTP_HOME = join(tmp, 'lmtp')
const { repo, preferences, safeText } = await import('../dist/src/repository.js')
const { memory } = await import('../dist/extensions/memory.js')
const { implementationBash } = await import('../dist/extensions/operator.js')
const { serviceEnvironment, Bank } = await import('../dist/src/hindsight.js')
const { promote } = await import('../dist/src/promotion.js')
const { defaults } = await import('../dist/src/home.js')
const { searchWeb, page, runSearch } = await import('../dist/extensions/search.js')
test.after(() => rmSync(tmp, { recursive: true, force: true }))
const cwd = join(tmp, 'repo')
mkdirSync(cwd)
function git(...args) {
  return execFileSync('git', args, {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: tmp, GIT_CONFIG_NOSYSTEM: '1' },
  }).trim()
}
git('init', '-q', '-b', 'main')
writeFileSync(join(cwd, 'sample'), 'correct fact')
git('add', 'sample')
git('-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'start')
test('repository banks isolate branches, merges and worktrees', () => {
  const a = repo(cwd)
  assert.equal(preferences(a, defaults).enabled, false)
  preferences(a, defaults, { enabled: true, auto: true })
  git('switch', '-qc', 'feature/B')
  const b = repo(cwd)
  assert.equal(a.bank, b.bank)
  assert.notEqual(a.local, b.local)
  assert.deepEqual(preferences(b, defaults), { enabled: true, auto: true })
  git('-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-qm', 'B')
  git('switch', '-q', 'main')
  git('merge', '-q', 'feature/B')
  assert.equal(a.local, repo(cwd).local)
  const wt = join(tmp, 'linked')
  git('worktree', 'add', '-q', wt, 'feature/B')
  assert.equal(repo(wt).local, b.local)
  git('switch', '-q', '--detach')
  assert.equal(repo(cwd), undefined)
  git('switch', '-q', 'main')
  assert.throws(() => safeText('api_key=secret'))
  assert.throws(() => new Bank({}, a.bank, []), /scope/)
})
test('native bank controls automatic consolidation and only lmtp owns storage', async () => {
  const env = serviceEnvironment('test')
  assert.ok(!env.HINDSIGHT_API_DATABASE_URL)
  for (const k of ['HOME', 'UV_CACHE_DIR', 'TMPDIR', 'HF_HOME', 'XDG_DATA_HOME'])
    assert.ok(env[k].startsWith(process.env.LMTP_HOME + '/hindsight/'))
  const calls = []
  const bank = new Bank(
    {
      call: async (...args) => {
        calls.push(args)
        return { success: true }
      },
    },
    'test',
    ['segment:a'],
    'segment:a',
  )
  await bank.configure(true)
  await bank.save({ text: 'test' })
  assert.deepEqual(calls[1][1], { updates: { enable_auto_consolidation: true } })
  assert.equal(calls.length, 3)
  assert.equal(calls[2][0], '/v1/default/banks/test/memories')
  const tools = {},
    commands = {}
  memory(
    { registerTool: (t) => (tools[t.name] = t), registerCommand: (k, v) => (commands[k] = v), on: () => {} },
    defaults,
    true,
  )
  assert.deepEqual(Object.keys(tools), [])
  assert.deepEqual(commands, {})
})
test('promotion gates global writes, recovers partial failure and submits one dream', async () => {
  const r = repo(cwd)
  const local = {
    ids: async () => ['a', 'b', 'c'],
    reflect: async () => 'summary',
    document: async (id) => ({
      original_text: id,
      document_metadata: { file: id === 'c' ? 'absent' : 'sample' },
    }),
  }
  let dreams = 0,
    attempts = 0
  const shared = new Map()
  const global = {
    recall: async () => [],
    save: async (entry) => {
      shared.set(entry.source, entry.text)
      if (++attempts === 1) throw Error('network')
    },
    consolidate: async () => {
      dreams++
      return 'operation'
    },
  }
  const judge = async (_, input) =>
    input.rows
      ? input.rows.map(({ index }) => ({ index, text: 'proposal ' + index }))
      : input.items.map(({ index }) => ({ index, accept: index !== 1, score: 5, reason: 'checked' }))
  await assert.rejects(promote(r, local, global, () => false, judge))
  assert.equal(shared.size, 0)
  await assert.rejects(
    promote(r, local, global, () => true, judge),
    /network/,
  )
  assert.equal(dreams, 0)
  await promote(r, local, global, () => true, judge)
  await promote(r, local, global, () => true, judge)
  assert.equal(dreams, 1)
  assert.deepEqual([...shared], [['a', 'proposal 0']])
  assert.equal(git('status', '--porcelain'), '')
})
test('Windows manual proxy overrides stale shell values and preserves local bypasses', async () => {
  const { windowsProxy, applyProxy } = await import('../dist/src/network.js')
  const registry = '    ProxyEnable    REG_DWORD    0x1\r\n    ProxyServer    REG_SZ    127.0.0.1:17890\r\n'
  const env = { HTTPS_PROXY: 'http://stale:8080', http_proxy: 'http://old:80', NO_PROXY: 'example.org' }
  applyProxy(env, windowsProxy(registry))
  for (const key of ['http_proxy', 'HTTP_PROXY', 'https_proxy', 'HTTPS_PROXY'])
    assert.equal(env[key], 'http://127.0.0.1:17890')
  assert.equal(env.NO_PROXY, env.no_proxy)
  assert.match(env.NO_PROXY, /example.org,localhost,127.0.0.1,::1/)
  assert.deepEqual(windowsProxy(registry.replace('0x1', '0x0')), {})
  assert.deepEqual(windowsProxy(registry.replace('127.0.0.1:17890', 'http=one:8080;https=two:8888')), {
    http: 'http://one:8080',
    https: 'http://two:8888',
  })
  const fallback = { HTTP_PROXY: 'http://proxy:8080' }
  applyProxy(fallback, {})
  assert.equal(fallback.https_proxy, fallback.HTTP_PROXY)
  const disabled = { NODE_USE_ENV_PROXY: '0' }
  applyProxy(disabled, windowsProxy(registry))
  assert.deepEqual(disabled, { NODE_USE_ENV_PROXY: '0' })
})
test('search migrates an unset legacy fallback and preserves configured engines', async () => {
  const { configuration } = await import('../dist/src/home.js')
  const file = join(process.env.LMTP_HOME, 'config.json')
  const original = existsSync(file) && readFileSync(file)
  try {
    mkdirSync(process.env.LMTP_HOME, { recursive: true })
    const load = (search) => {
      writeFileSync(file, JSON.stringify({ search }))
      return configuration().search
    }
    assert.equal(load({ engine: 'brave', apiKey: '' }).engine, 'searxng')
    assert.equal(load({ engine: 'brave', apiKey: 'key' }).engine, 'brave')
    assert.equal(
      load({ engine: 'searxng', searxngUrl: 'https://example.com' }).searxngUrl,
      'https://example.com',
    )
  } finally {
    if (original) writeFileSync(file, original)
    else rmSync(file, { force: true })
  }
})
test('built-in SearXNG handles fallback, reuses a healthy service and restarts on failure', async () => {
  const bin = mkdtempSync(join(tmp, 'bin-'))
  const path = process.env.PATH
  const script = join(bin, 'python3')
  writeFileSync(
    script,
    `#!${process.execPath}
    const fs = require('node:fs')
    fs.appendFileSync('starts', 'x')
    const token = 'a'.repeat(64)
    const server = require('node:http').createServer((req, res) => {
      if (req.headers.authorization !== 'Bearer ' + token) return res.writeHead(403).end()
      const url = new URL(req.url, 'http://localhost')
      if (url.pathname === '/healthz') return res.end('ok')
      if (!fs.existsSync('retry')) {
        fs.writeFileSync('retry', '')
        return req.socket.destroy()
      }
      res.end(JSON.stringify({results:[{url:'https://example.org', title:url.searchParams.get('q')}]}))
    })
    server.listen(0,'127.0.0.1',()=>console.log(JSON.stringify({token,port:server.address().port})))
  `,
    { mode: 0o700 },
  )
  process.env.PATH = bin + ':' + path
  try {
    const cfg = { ...defaults.search, model: 'mock/test' }
    const run = () => searchWeb(cfg, 'a & b', 1, AbortSignal.timeout(5000), async () => 'no URLs')
    assert.equal(JSON.parse(await run())[0].title, 'a & b')
    await Promise.all([run(), run()])
    assert.equal(readFileSync(join(process.env.LMTP_HOME, 'searxng', 'starts'), 'utf8'), 'xx')
  } finally {
    process.env.PATH = path
  }
})
test('search retries temporary failures once, sends effort and reports auth failure before fallback', async (t) => {
  let attempts = 0
  let dispatcher
  let body
  const wrapped = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('chat fetch wrapper')
  })
  t.mock.method(undici, 'fetch', async (_, init) => {
    dispatcher = init.dispatcher
    body = JSON.parse(init.body)
    if (++attempts === 1) return Response.json({ error: { message: 'Unavailable' } }, { status: 503 })
    return Response.json({ error: { message: 'Unauthorized' } }, { status: 401 })
  })
  const { ModelRegistry, ModelRuntime } = await import('@earendil-works/pi-coding-agent')
  const runtime = await ModelRuntime.create({
    authPath: join(tmp, 'test-search-auth.json'),
    modelsPath: null,
  })
  t.after(() => runtime.dispose())
  await runtime.setRuntimeApiKey('openai', 'dummy')
  const modelRegistry = new ModelRegistry(runtime)
  let failure
  await assert.rejects(
    runSearch(
      { modelRegistry },
      { ...defaults.search, engine: 'brave', model: 'openai/gpt-5.4', effort: 'high' },
      'query',
      2,
      new AbortController().signal,
      (reason) => {
        failure = reason
      },
    ),
    /Configure Brave/,
  )
  assert.equal(attempts, 2)
  assert.equal(wrapped.mock.callCount(), 0)
  assert.equal(typeof dispatcher?.dispatch, 'function')
  assert.equal(body.reasoning.effort, 'high')
  assert.deepEqual(body.tools, [{ type: 'web_search' }])
  assert.match(failure, /credentials/)
})
test('search distinguishes connection timeouts from cancellation without exposing request details', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ results: [] }))
  for (const [message, expected] of [
    ['UND_ERR_CONNECT_TIMEOUT private', 'Connection timed out'],
    ['aborted', 'Request cancelled'],
  ]) {
    let diagnostic
    await searchWeb(
      { model: 'mock/test', engine: 'brave', apiKey: 'key' },
      'query',
      1,
      new AbortController().signal,
      async () => {
        throw Error(message)
      },
      (reason) => {
        diagnostic = reason
      },
    )
    assert.ok(diagnostic.startsWith(expected))
    assert.doesNotMatch(diagnostic, /private/)
  }
})
test('search uses model first and falls back on failure, missing citations or unset model', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ results: [{ url: 'https://example.com', title: 'engine' }] }),
  )
  const cfg = { model: 'mock/test', engine: 'searxng', searxngUrl: 'http://localhost:8888/' }
  const run = (fn) => searchWeb(cfg, 'query', 3, new AbortController().signal, fn)
  assert.match(await run(async () => 'model https://example.org'), /model/)
  assert.equal(mock.mock.callCount(), 0)
  for (const fn of [
    async () => {
      throw Error()
    },
    async () => 'no web',
  ])
    assert.match(await run(fn), /engine/)
  cfg.model = ''
  assert.match(await run(async () => 'model https://example.org'), /engine/)
  assert.equal(mock.mock.callCount(), 3)
  await assert.rejects(page(new URL('http://127.0.0.1'), new AbortController().signal), /public/)
})
test('pstack uses global repository storage, verifies downloads and can be disabled', async (t) => {
  const { commands, workspace, install, bundle, skillPaths } = await import('../dist/src/pstack.js')
  const { plugins } = await import('../dist/src/plugins.js')
  assert.equal(commands.size, 65)
  assert.equal(commands.get('poteto-mode'), 'skills/poteto-mode/SKILL.md')
  assert.equal(commands.get('setup-benny'), 'automations/benny/skills/setup-benny/SKILL.md')
  assert.equal(commands.get('comment-sicko'), 'agents/comment-sicko.md')
  assert.ok(workspace(cwd).startsWith(join(process.env.LMTP_HOME, 'workspaces')))
  assert.notEqual(workspace(cwd), workspace(tmp))
  assert.ok(
    !(await plugins({ ...defaults, compaction: 'pi', pstack: false })).some((e) => e.name === 'pstack'),
  )
  t.mock.method(globalThis, 'fetch', async () => new Response('bad archive'))
  await assert.rejects(install(), /checksum mismatch/)
  assert.equal(existsSync(bundle), false)
  assert.deepEqual(skillPaths(), [])
  mkdirSync(join(bundle, 'skills'), { recursive: true })
  mkdirSync(join(bundle, 'automations', 'benny', 'skills'), { recursive: true })
  mkdirSync(join(bundle, 'agents'), { recursive: true })
  assert.deepEqual(skillPaths(), [
    join(bundle, 'skills'),
    join(bundle, 'automations', 'benny', 'skills'),
  ])
  rmSync(bundle, { recursive: true, force: true })
  assert.deepEqual(skillPaths(), [])
})

test('pstack guards generated skill paths for both parent and worker', async () => {
  const { pstack } = await import('../dist/extensions/pstack.js')
  const { workspace } = await import('../dist/src/pstack.js')
  const state = workspace(cwd)
  const ctx = { cwd, sessionManager: { getBranch: () => [{ type: 'custom', customType: 'lmtp-pstack' }] } }
  const old = process.env.LMTP_PSTACK
  process.env.LMTP_PSTACK = state
  try {
    for (const sessions of [undefined, 'worker']) {
      const hooks = {}
      pstack({ on: (k, v) => (hooks[k] = v), registerCommand() {} }, sessions)
      const write = (path) => hooks.tool_call({ toolName: 'write', input: { path } }, ctx)
      assert.equal(write('.cursor/skills/verify/SKILL.md').block, true)
      assert.equal(write('skills/verify/SKILL.md').block, true)
      assert.equal(write(join(state, 'skills/verify/SKILL.md')), undefined)
      assert.equal(write('src/main.ts'), undefined)
    }
  } finally {
    if (old === undefined) delete process.env.LMTP_PSTACK
    else process.env.LMTP_PSTACK = old
  }
})

for (const prompt of ['delegate', 'parallel', 'lookup', 'pstack', 'capacity-probe'])
  test('offline pi CLI ' + prompt, async () => {
    const home = join(tmp, prompt)
    mkdirSync(join(home, 'agent'), { recursive: true })
    writeFileSync(join(home, 'agent/models.json'), readFileSync('tests/models.json'))
    writeFileSync(join(cwd, 'CLAUDE.md'), 'foreign-prompt')
    writeFileSync(join(cwd, 'AGENTS.md'), 'foreign-prompt')
    mkdirSync(join(cwd, '.pi'), { recursive: true })
    writeFileSync(join(cwd, '.pi/settings.json'), '{"defaultModel":"foreign"}')
    writeFileSync(
      join(home, 'config.json'),
      JSON.stringify({ compaction: 'pi', search: { model: 'mock/test' } }),
    )
    if (prompt === 'pstack') {
      const { bundle, workspace } = await import('../dist/src/pstack.js')
      const cached = join(home, 'pstack', bundle.split('/').at(-1), 'skills', 'poteto-mode')
      mkdirSync(cached, { recursive: true })
      writeFileSync(
        join(cached, 'SKILL.md'),
        '---\nname: poteto-mode\ndescription: pstack mode fixture\n---\nmode fixture',
      )
      const generated = join(
        home,
        'pstack',
        'workspaces',
        workspace(cwd).split('/').at(-1),
        'skills',
        'verify-demo',
      )
      mkdirSync(generated, { recursive: true })
      writeFileSync(
        join(generated, 'SKILL.md'),
        '---\nname: verify-demo\ndescription: global verification fixture\n---\nverify',
      )
    }
    if (prompt === 'lookup' || prompt === 'capacity-probe') {
      const branch = repo(cwd)
      const project = join(home, 'repositories', branch.id)
      mkdirSync(project, { recursive: true })
      writeFileSync(join(project, 'memory.enabled'), '1')
    }
    execFileSync(
      process.execPath,
      [
        '--import',
        resolve('tests/mock.js'),
        resolve('dist/src/cli.js'),
        '--model',
        'mock/test',
        '-p',
        prompt === 'pstack' ? '/poteto-mode delegate this' : prompt,
      ],
      {
        cwd,
        stdio: ['ignore', 'pipe', 'inherit'],
        timeout: 30000,
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          HOME: tmp,
          LMTP_HOME: home,
          PI_CODING_AGENT_DIR: join(tmp, 'foreign'),
          BILI_SESSIONS_DIR: join(tmp, 'foreign'),
        },
      },
    )
    assert.ok(existsSync(join(home, 'agent', 'sessions')))
    const raw = readFileSync(join(home, 'requests'), 'utf8')
    assert.doesNotMatch(raw, /foreign-prompt/)
    assert.ok(!existsSync(join(tmp, 'foreign')))
    const requests = raw
      .trim()
      .split('\n')
      .map((x) => JSON.parse(x))
    assert.ok(requests[0].names.includes('web_search'))
    assert.equal(
      requests[0].names.includes('memory_save'),
      prompt === 'lookup' || prompt === 'capacity-probe',
    )
    if (prompt === 'capacity-probe') {
      assert.match(raw, /Agent limit reached/)
      assert.match(raw, /agent-9/)
      const children = requests.filter(
        (r) => r.names.includes('send_message') && !r.names.includes('spawn_agent'),
      )
      assert.ok(children.length >= 8)
      for (const child of children) assert.ok(!child.names.some((name) => name.startsWith('memory_')))
      return
    }
    if (prompt === 'lookup') {
      const tool = requests.at(-1).messages.find((m) => m.role === 'tool')
      assert.match(tool.content, /source https:\/\/example.com/)
    } else if (prompt === 'pstack') {
      assert.match(raw, /mode fixture/)
      assert.match(raw, /pstack mode fixture/)
      assert.match(raw, /delegate this/)
      assert.match(raw, /global verification fixture/)
      const child = requests.find((r) => r.names.includes('send_message') && !r.names.includes('spawn_agent'))
      assert.match(JSON.stringify(child.messages), /lmtp adapter for pstack/)
      assert.ok(!existsSync(join(cwd, '.cursor')))
    } else if (prompt === 'delegate') {
      assert.doesNotMatch(raw, /lmtp adapter for pstack/)
      assert.match(raw, /agent-1: child done/)
      assert.match(raw, /progress/)
      assert.ok(requests.some((r) => r.names.includes('send_message') && !r.names.includes('spawn_agent')))
    } else {
      const tools = requests.at(-1).messages.filter((m) => m.role === 'tool')
      assert.equal(tools.length, 2)
      assert.match(tools[0].content, /concurrent1/)
      assert.match(tools[1].content, /concurrent2/)
    }
  })
test('lmtp refuses project-local state before any files are created', () => {
  const inside = join(cwd, 'state')
  assert.throws(() =>
    execFileSync(process.execPath, [resolve('dist/src/cli.js'), '--version'], {
      cwd,
      env: { PATH: process.env.PATH, HOME: tmp, LMTP_HOME: inside },
      stdio: 'ignore',
    }),
  )
  assert.ok(!existsSync(inside))
})

test('clear requires a stable branch, unchanged documents and explicit consent', async () => {
  const { clearBranch } = await import('../dist/src/promotion.js')
  const r = repo(cwd)
  const file = join(r.path, r.local + '.promotion.json')
  writeFileSync(file, JSON.stringify({ done: ['1'] }))
  const ids = ['1', '2']
  let removed = false
  const bank = {
    id: r.bank,
    owner: r.local,
    ids: async () => [...ids],
    remove: async () => {
      removed = true
    },
  }
  const valid = () => repo(cwd).local === r.local
  const run = (confirm) => clearBranch(r, bank, valid, confirm)
  assert.equal(
    await run(async (title) => {
      assert.match(title, /Not yet processed  1/)
      assert.ok(title.includes(r.branch))
      return false
    }),
    'Cancelled',
  )
  await assert.rejects(
    run(async () => {
      ids.push('3')
      return true
    }),
    /changed/,
  )
  await assert.rejects(
    run(async () => {
      git('switch', '-qc', 'temp-clear')
      return true
    }),
    /changed/,
  )
  git('switch', '-q', r.branch)
  await assert.rejects(
    clearBranch(r, { ...bank, id: 'foreign' }, valid, async () => true),
    /Invalid branch/,
  )
  await assert.rejects(new Bank({}, r.bank, ['global']).remove(), /Only branch/)
  assert.equal(removed, false)
  assert.equal(existsSync(file), true)
  await run(async () => true)
  assert.equal(removed, true)
  assert.equal(existsSync(file), false)
  const cmd = memory({ registerTool() {}, registerCommand() {}, on() {} }, defaults)
  preferences(r, defaults, { enabled: true })
  await assert.rejects(cmd({ cwd, mode: 'rpc', hasUI: true }, 'memory', 'clear'), /interactive/)
})

test('settings toggles persist under lmtp, keep tool scopes and apply immediately', async () => {
  const { settingsExtension } = await import('../dist/extensions/settings.js')
  const { configuration } = await import('../dist/src/home.js')
  const cfg = configuration()
  let active = ['bash', 'memory_save', 'web_search', 'web_fetch', 'spawn_agent', 'gortex']
  const events = {},
    commands = {}
  settingsExtension(
    {
      on: (k, v) => (events[k] = v),
      registerCommand: (k, v) => (commands[k] = v),
      getActiveTools: () => active,
      setActiveTools: (v) => (active = v),
    },
    cfg,
    async () => {},
  )
  const choices = [
    'Web Search',
    'Enabled',
    null,
    'Subagents',
    'Enabled',
    null,
    'Gortex',
    'Enabled',
    null,
    'pstack',
    'Enabled',
    null,
    'Context Compression',
    'Bili',
    null,
    null,
  ]
  const ctx = {
    cwd,
    mode: 'tui',
    hasUI: true,
    ui: {
      select: async (_, rows) => {
        const next = choices.shift()
        if (next) return rows.find((x) => x.startsWith(next))
      },
      notify: (msg) => assert.match(msg, /Restart lmtp to apply the pstack setting/),
    },
  }
  events.session_start({}, ctx)
  await commands['lmtp-settings'].handler('', ctx)
  events.session_shutdown()
  assert.deepEqual(active, ['bash', 'memory_save'])
  const saved = configuration()
  assert.equal(saved.search.enabled, false)
  assert.equal(saved.pstack, false)
  assert.equal(saved.gortex, false)
  assert.equal(saved.subagents.enabled, false)
  assert.equal(saved.compaction, 'pi')
  assert.deepEqual(saved.compression.default, { type: 'percent', value: 30 })
  assert.equal(existsSync(join(cwd, '.lmtp')), false)
})

test('secret input masks every render and validates endpoint and number fields', async () => {
  const { field, endpoint, numberIn } = await import('../dist/src/settings-ui.js')
  assert.throws(() => endpoint('https://user:key@example.org'))
  assert.throws(() => numberIn('1.5', 1, 90))
  const ui = {
    custom: (fn) =>
      new Promise((done) => {
        const component = fn({ requestRender() {} }, { fg: (_, s) => s }, {}, done)
        for (const c of 'dummy-key') component.handleInput(c)
        const output = component.render(80).join('')
        assert.doesNotMatch(output, /dummy/)
        assert.match(output, /••••/)
        component.handleInput('\r')
      }),
  }
  assert.equal(await field(ui, 'Key', '', true), 'dummy-key')
})

test('Hindsight uses the Pi picker and saves only a model reference and effort', async () => {
  const { configureMemory } = await import('../dist/src/memory-settings.js')
  const { settings, configuredLLM } = await import('../dist/src/hindsight.js')
  const { home, cfg } = settings()
  const legacy = { provider: 'openai', baseUrl: 'https://example.org/v1', model: 'legacy' }
  cfg.llm = legacy
  writeFileSync(join(home, 'config.json'), JSON.stringify(cfg))
  writeFileSync(join(home, 'credentials.json'), JSON.stringify({ apiKey: 'legacy-key' }))
  const choices = [0, -1]
  const model = { provider: 'mock', id: 'test', reasoning: true }
  const ctx = {
    ui: {
      select: async (title, rows) =>
        title === 'Effort' ? rows.find((r) => r === 'low') : rows[choices.shift()],
      custom: async () => 'mock/test',
      notify: (message, type) => {
        if (type === 'error') assert.fail(message)
      },
    },
    modelRegistry: {
      getAvailable: () => [model],
      find: (p, id) => (p === model.provider && id === model.id ? model : undefined),
    },
  }
  assert.ok(configuredLLM(legacy))
  assert.equal(await configureMemory(ctx), false)
  assert.equal(settings().apiKey, 'legacy-key')
  assert.deepEqual(settings().cfg.llm, legacy)
  choices.push(0, 1, 5)
  assert.equal(await configureMemory(ctx), true)
  assert.equal(settings().apiKey, '')
  assert.deepEqual(settings().cfg.llm, { provider: 'pi', baseUrl: '', model: 'mock/test', effort: 'low' })
  assert.ok(configuredLLM(settings().cfg.llm))
})

test('Pi memory model translates Responses tool calls and JSON schemas across turns', async (t) => {
  const { memoryCompletion } = await import('../dist/src/memory-model.js')
  const agent = mkdtempSync(join(tmp, 'agent-'))
  writeFileSync(
    join(agent, 'models.json'),
    JSON.stringify({
      providers: {
        fixture: {
          api: 'openai-responses',
          baseUrl: 'https://mock.invalid/v1',
          apiKey: 'dummy',
          models: [{ id: 'test', name: 'test', reasoning: true, contextWindow: 64000, maxTokens: 8192 }],
        },
      },
    }),
  )
  const requests = []
  t.mock.method(undici, 'fetch', async (_, init) => {
    requests.push(JSON.parse(init.body))
    const item =
      requests.length === 1
        ? { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'lookup', arguments: '{}' }
        : {
            type: 'message',
            id: 'msg_1',
            role: 'assistant',
            content: [{ type: 'output_text', text: '{"value":"blue"}' }],
          }
    const events = [
      { type: 'response.output_item.done', output_index: 0, item },
      { type: 'response.completed', response: { id: 'resp_1', status: 'completed' } },
    ]
    return new Response(events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join(''), {
      headers: { 'Content-Type': 'text/event-stream' },
    })
  })
  const messages = [{ role: 'user', content: 'look up' }]
  const tools = [
    { type: 'function', function: { name: 'lookup', parameters: { type: 'object', properties: {} } } },
  ]
  const run = (extra) => memoryCompletion(agent, 'fixture/test', 'low', { messages, tools, ...extra })
  const first = (await run({ tool_choice: { type: 'function', function: { name: 'lookup' } } })).choices[0]
    .message
  assert.equal(first.tool_calls[0].function.name, 'lookup')
  assert.equal(requests[0].reasoning.effort, 'low')
  assert.equal(requests[0].tool_choice.name, 'lookup')
  messages.push(first, { role: 'tool', tool_call_id: first.tool_calls[0].id, content: 'blue' })
  const schema = { name: 'Result', schema: { type: 'object', properties: { value: { type: 'string' } } } }
  const next = await run({ response_format: { type: 'json_schema', json_schema: schema } })
  assert.equal(requests[1].input.find((v) => v.type === 'function_call_output').call_id, 'call_1')
  assert.equal(requests[1].text.format.name, 'Result')
  assert.equal(JSON.parse(next.choices[0].message.content).value, 'blue')
})

test('native settings adapter preserves upstream rows and opens the selected group once', async () => {
  const { SettingsSelectorComponent } = await import('@earendil-works/pi-coding-agent')
  const { SettingsList } = await import('@earendil-works/pi-tui')
  const { attachSettings, groups } = await import('../dist/src/settings-ui.js')
  const calls = []
  const detach = attachSettings(async (group) => {
    calls.push(group)
  })
  try {
    const original = { id: 'theme', label: 'Theme', currentValue: 'dark' }
    const selector = Object.create(SettingsSelectorComponent.prototype)
    selector.settingsList = new SettingsList(
      [original],
      10,
      {},
      () => {},
      () => calls.push('cancel'),
    )
    const list = selector.getSettingsList()
    assert.equal(list, selector.getSettingsList())
    assert.equal(list.items.length, groups.length + 1)
    assert.equal(list.items.at(-1), original)
    list.items[3].submenu('', () => calls.push('close'))
    await Promise.resolve()
    assert.deepEqual(calls, ['close', 'cancel', 'Memory'])
  } finally {
    detach()
  }
})

test('named built-ins show once on interactive startup and respect quiet mode', async () => {
  const { plugins } = await import('../dist/src/plugins.js')
  for (const show of [true, false]) {
    const extensions = await plugins(structuredClone({ ...defaults, compaction: 'pi' }), show)
    const messages = []
    const headers = []
    const ctx = {
      mode: 'tui',
      hasUI: true,
      ui: { setHeader: (h) => headers.push(h), notify: (m) => messages.push(m) },
    }
    const starts = []
    for (const entry of extensions) {
      assert.ok(entry.name && entry.hidden)
      await entry.factory({
        registerCommand() {},
        registerTool() {},
        on(event, handler) {
          if (entry.name === 'Settings' && event === 'session_start') starts.push(handler)
        },
      })
    }
    const announce = starts.at(-1)
    await announce({ reason: 'startup' }, { ...ctx, mode: 'rpc' })
    await announce({ reason: 'reload' }, ctx)
    await announce({ reason: 'startup' }, ctx)
    assert.equal(headers.length, show ? 2 : 0)
    if (show) {
      const header = headers[0](null, { fg: (_, s) => s, getColorMode: () => 'truecolor' })
      assert.match(header.render(32)[0], /LMTP/)
      assert.ok(header.render(100)[0].includes('v' + JSON.parse(readFileSync('package.json')).version))
    }
    assert.deepEqual(
      messages,
      show
        ? [
            '[Extensions]\n WebSearch, AskUser, Loop, Settings, Memory, Subagents, Kanban, Gortex, TeamKit, Skill Creator, pstack, Context',
          ]
        : [],
    )
  }
})
test('update routes pi separately from package and catalog updates', async () => {
  const { updateTarget } = await import('../dist/src/update.js')
  for (const args of [[], ['pi'], ['self'], ['--self']])
    assert.deepEqual(updateTarget(['update', ...args]), { force: false, all: false, check: false })
  assert.equal(updateTarget(['update', '--check']).check, true)
  assert.equal(updateTarget(['update', '--all', '--force']).all, true)
  for (const args of [['--help'], ['--extension', 'pi'], ['--extensions'], ['--models'], ['npm:test']])
    assert.equal(updateTarget(['update', ...args]), undefined)
  assert.throws(() => updateTarget(['update', '--unknown']))
})

test('failed install rolls back, successful install preserves local sources', async () => {
  const { installCandidate } = await import('../dist/src/update.js')
  const base = mkdtempSync(join(tmp, 'app-'))
  const stage = join(base, 'build')
  mkdirSync(stage)
  writeFileSync(join(base, 'local'), 'mine')
  const names = ['node_modules', 'dist', 'package-lock.json', 'package.json']
  for (const name of names) {
    writeFileSync(join(base, name), 'previous')
    if (name !== 'package-lock.json') writeFileSync(join(stage, name), 'next')
  }
  assert.throws(() => installCandidate(base, stage))
  for (const name of names) assert.equal(readFileSync(join(base, name), 'utf8'), 'previous')
  writeFileSync(join(stage, 'package-lock.json'), 'next')
  installCandidate(base, stage)
  for (const name of names) assert.equal(readFileSync(join(base, name), 'utf8'), 'next')
  assert.equal(readFileSync(join(base, 'local'), 'utf8'), 'mine')
})

test('lmtp reports the installed pi version from an unrelated working tree', () => {
  const before = git('status', '--porcelain')
  const home = join(tmp, 'version')
  const output = join(tmp, 'version.txt')
  const fd = openSync(output, 'w')
  try {
    execFileSync(process.execPath, [resolve('dist/src/cli.js'), '--version'], {
      cwd,
      stdio: ['inherit', fd, 'inherit'],
      env: { PATH: process.env.PATH, HOME: tmp, LMTP_HOME: home },
    })
  } finally {
    closeSync(fd)
  }
  const result = readFileSync(output, 'utf8')
  const manifest = JSON.parse(
    readFileSync('node_modules/@earendil-works/pi-coding-agent/package.json', 'utf8'),
  )
  assert.equal(result.trim(), manifest.version)
  assert.equal(git('status', '--porcelain'), before)
})

test('WSL avoids color queries in both pi screens and preserves ordinary input', async () => {
  const { TuiAltScreen, TuiMainScreen, ProcessTerminal, StdinBuffer } = await import('@earendil-works/pi-tui')
  const { useWslTerminalColors } = await import('../dist/src/terminal.js')
  const screens = [TuiAltScreen, TuiMainScreen]
  const start = ProcessTerminal.prototype.start
  const processInput = StdinBuffer.prototype.process
  const originals = screens.map((screen) =>
    Object.getOwnPropertyDescriptor(screen.prototype, 'queryTerminalColors'),
  )
  try {
    useWslTerminalColors()
    assert.equal(ProcessTerminal.prototype.start, start)
    assert.equal(StdinBuffer.prototype.process, processInput)
    for (const Screen of screens) {
      const writes = []
      const screen = new Screen({ write: (data) => writes.push(data), columns: 100, rows: 40 })
      assert.deepEqual(await screen.queryTerminalColors({ timeoutMs: 10 }), {})
      assert.deepEqual(writes, [])
    }
    const received = []
    const buffer = new StdinBuffer()
    buffer.on('data', (key) => received.push(key))
    buffer.on('paste', (text) => received.push(text))
    buffer.process('34')
    buffer.process('2f2f')
    buffer.process('\x1b[200~342f2f\x1b[201~')
    assert.equal(received.join(''), '342f2f342f2f')
  } finally {
    screens.forEach((screen, i) => {
      if (originals[i]) Object.defineProperty(screen.prototype, 'queryTerminalColors', originals[i])
      else delete screen.prototype.queryTerminalColors
    })
  }
})

test('task dependencies, approval, crash recovery and concurrent owners', async () => {
  const { Tasks } = await import('../dist/src/tasks.js')
  const store = new Tasks(cwd, 'task-suite')
  const first = store.update({ title: 'design' })
  const next = store.update({ title: 'build', depends: [first.id] })
  assert.throws(() => store.update({ id: first.id, depends: [next.id] }), /cycle/)
  assert.throws(() => store.update({ id: next.id, status: 'running' }), /dependencies/)
  const a = { id: 'agent-1', status: 'running', task_id: next.id, pid: 2147483646 }
  assert.throws(() => store.record(a), /not runnable/)
  store.update({ id: first.id, status: 'completed' })
  store.record(a)
  assert.throws(() => store.record({ ...a, id: 'agent-2' }), /already running/)
  store.db.close()
  const resumed = new Tasks(cwd, 'task-suite')
  assert.equal(resumed.get(next.id).status, 'blocked')
  assert.equal(resumed.agents()[0].status, 'interrupted')
  resumed.record(a)
  resumed.record({ ...a, output: 'ok', status: 'done', pid: undefined })
  assert.equal(resumed.get(next.id).status, 'awaiting_review')
  assert.equal(resumed.get(next.id).progress, 'Awaiting review')
  resumed.update({ id: next.id, status: 'completed' })
  assert.equal(resumed.history(next.id).at(-1).status, 'completed')
  resumed.db.close()
})

test('detached candidates exclude local changes and apply only on a clean target', async () => {
  const { createTree, removeTree, treeChanges, treeCwd } = await import('../dist/src/worktrees.js')
  const root = mkdtempSync(join(tmp, 'trees-'))
  const run = (...args) => execFileSync('git', args, { cwd: root, stdio: 'ignore' })
  run('init', '-q')
  mkdirSync(join(root, 'src'))
  const file = join(root, 'src/example')
  writeFileSync(file, 'base')
  run('add', '.')
  run('-c', 'user.name=test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'base')
  writeFileSync(file, 'local')
  const a = createTree(root),
    b = createTree(root)
  assert.equal(a.excluded, true)
  assert.equal(treeCwd(a, join(root, 'src')), join(a.path, 'src'))
  assert.equal(readFileSync(join(a.path, 'src/example'), 'utf8'), 'base')
  writeFileSync(join(a.path, 'src/example'), 'A')
  writeFileSync(join(b.path, 'src/example'), 'B')
  writeFileSync(join(a.path, 'new'), 'new')
  assert.match(treeChanges(a).diff, /\+A/)
  assert.match(treeChanges(b).diff, /\+B/)
  assert.throws(() => treeChanges(a, true), /Clean/)
  assert.equal(readFileSync(file, 'utf8'), 'local')
  run('restore', 'src/example')
  treeChanges(a, true)
  assert.equal(readFileSync(file, 'utf8'), 'A')
  assert.equal(readFileSync(join(root, 'new'), 'utf8'), 'new')
  assert.equal(removeTree(a), false)
  writeFileSync(join(b.path, 'src/example'), 'base')
  run('config', 'status.showUntrackedFiles', 'no')
  writeFileSync(join(b.path, 'hidden'), 'local')
  assert.equal(removeTree(b), false)
  rmSync(join(b.path, 'hidden'))
  assert.ok(removeTree(b))
  assert.ok(!existsSync(b.path))
  assert.throws(() => createTree(tmp), /requires a Git/)
})

test('readonly reviewer gets only inspection tools and resumes from disk', () => {
  const home = join(tmp, 'roles')
  mkdirSync(join(home, 'agent'), { recursive: true })
  writeFileSync(join(home, 'agent/models.json'), readFileSync('tests/models.json'))
  writeFileSync(
    join(home, 'config.json'),
    JSON.stringify({
      compaction: 'pi',
      pstack: false,
      subagents: { roles: { reviewer: { model: 'mock/test', prompt: 'review fixture' } } },
    }),
  )
  const run = (...args) =>
    execFileSync(
      process.execPath,
      [
        '--import',
        resolve('tests/mock.js'),
        resolve('dist/src/cli.js'),
        '--model',
        'mock/test',
        '-p',
        ...args,
      ],
      {
        cwd,
        env: { PATH: process.env.PATH, HOME: tmp, LMTP_HOME: home },
        timeout: 25000,
        stdio: ['ignore', 'pipe', 'inherit'],
      },
    )
  run('role-probe')
  const children = () =>
    readFileSync(join(home, 'requests'), 'utf8')
      .trim()
      .split('\n')
      .map((x) => JSON.parse(x))
      .filter((r) => !r.names.includes('spawn_agent'))
  assert.ok(children().length)
  assert.deepEqual(children()[0].names.sort(), ['find', 'grep', 'ls', 'read', 'send_message'])
  assert.match(JSON.stringify(children()[0]), /review fixture/)
  run('--continue', 'resume-probe')
  assert.match(JSON.stringify(children().at(-1)), /original review/)
  assert.match(JSON.stringify(children().at(-1)), /second review/)
})

for (const skill of ['arena', 'swarm', 'interrogate'])
  test('pstack panel ' + skill, async () => {
    const home = join(tmp, 'panel-' + skill)
    const { bundle } = await import('../dist/src/pstack.js')
    const fixture = join(home, 'pstack', bundle.split('/').at(-1), 'skills', skill)
    mkdirSync(fixture, { recursive: true })
    writeFileSync(join(fixture, 'SKILL.md'), 'panel fixture')
    mkdirSync(join(home, 'agent'), { recursive: true })
    const models = JSON.parse(readFileSync('tests/models.json', 'utf8'))
    models.providers.mock.models.push({ ...models.providers.mock.models[0], id: 'second' })
    writeFileSync(join(home, 'config.json'), JSON.stringify({ compaction: 'pi' }))
    writeFileSync(join(home, 'agent/models.json'), JSON.stringify(models))
    execFileSync(
      process.execPath,
      [
        '--import',
        resolve('tests/mock.js'),
        resolve('dist/src/cli.js'),
        '--model',
        'mock/test',
        '-p',
        '/' + skill + ' compare',
      ],
      {
        cwd,
        env: { PATH: process.env.PATH, HOME: tmp, LMTP_HOME: home },
        timeout: 25000,
        stdio: ['ignore', 'pipe', 'inherit'],
      },
    )
    const children = readFileSync(join(home, 'requests'), 'utf8')
      .trim()
      .split('\n')
      .map((x) => JSON.parse(x))
      .filter((r) => !r.names.includes('spawn_agent'))
    assert.deepEqual([...new Set(children.map((r) => r.model))].sort(), ['second', 'test'])
    for (const child of children) {
      assert.match(JSON.stringify(child), /lmtp adapter for pstack/)
      if (skill === 'interrogate') assert.ok(!child.names.includes('bash'))
      else assert.match(JSON.stringify(child), /worktrees\/[^/]+\/agent-/)
    }
  })

test('task progress survives prompt rebuilds and hides after approval', async () => {
  const { taskTools } = await import('../dist/extensions/tasks.js')
  const hooks = {},
    tools = {}
  let widget
  const ctx = {
    mode: 'tui',
    cwd,
    sessionManager: { getSessionId: () => 'widget' },
    ui: { setWidget: (_, v) => (widget = v) },
  }
  const suite = taskTools(
    { on: (k, v) => (hooks[k] = v), registerTool: (t) => (tools[t.name] = t), registerCommand() {} },
    defaults,
  )
  const call = (name, p) => tools[name].execute('', p, undefined, undefined, ctx)
  await call('task_create', { title: 'stage one' })
  assert.match(widget.join(' '), /stage one/)
  assert.match(hooks.before_agent_start({ systemPrompt: 'base' }, ctx).systemPrompt, /stage one/)
  await call('task_update', { id: 'task-1', status: 'completed' })
  assert.equal(widget, undefined)
  suite.dispose()
})

function pluginHarness(session) {
  const events = {},
    tools = {},
    commands = {},
    messages = []
  let component
  const ctx = {
    cwd,
    mode: 'tui',
    hasUI: true,
    isIdle: () => true,
    hasPendingMessages: () => false,
    sessionManager: { getSessionId: () => session },
    ui: {
      setStatus() {},
      notify() {},
      custom: (factory) =>
        new Promise((resolve) => {
          component = factory({ requestRender() {} }, null, null, resolve)
        }),
    },
  }
  const pi = {
    on: (event, f) => (events[event] = f),
    registerTool: (t) => (tools[t.name] = t),
    registerCommand: (name, c) => (commands[name] = c),
    sendMessage: (m) => messages.push(m),
  }
  const call = (tool, p) =>
    tools[tool].execute('', p, undefined, undefined, ctx).then((r) => r.content[0].text)
  const key = (...keys) => keys.forEach((k) => component.handleInput(k))
  return { ctx, pi, events, call, key, messages, commands, render: () => component.render(22) }
}

test('AskUser keeps working, hides, restores and delivers once to a waiter or followup', async () => {
  const { questions } = await import('../dist/extensions/questions.js')
  const h = pluginHarness('ask')
  questions(h.pi, { waiting: new Set() })
  const { ctx, events, call, key } = h
  ctx.mode = 'print'
  assert.match(await call('ask_user', { questions: [{ question: 'text', type: 'text' }] }), /unavailable/)
  ctx.mode = 'tui'
  events.session_start({}, ctx)
  const p = {
    questions: [
      { question: '选择数据库', type: 'multiple', options: [{ label: 'A' }, { label: 'B' }] },
      { question: '备注', type: 'text' },
    ],
  }
  const id = await call('ask_user', p)
  assert.equal(await call('ask_user', p), id)
  assert.match(h.render().join(' '), /选择/)
  key('\x1b')
  await Promise.resolve()
  events.session_shutdown()
  events.session_start({}, ctx)
  await h.commands.questions.handler('', ctx)
  const waiting = call('wait_for_answer', { id })
  key(' ', '\x1b[B', ' ', '\r', 'y', '\r', '\r')
  assert.deepEqual(JSON.parse(await waiting).answers, [
    { selected: ['A', 'B'] },
    { selected: [], custom: 'y' },
  ])
  assert.equal(h.messages.length, 0)
  await call('ask_user', { questions: [{ question: 'confirm?', type: 'confirm' }] })
  key('\x1b[B', '\r', '\r')
  await Promise.resolve()
  assert.deepEqual(JSON.parse(h.messages[0].content).answers, [{ selected: ['No'] }])
  assert.equal(h.messages.length, 1)
  events.session_shutdown()
})

test('local loops coalesce busy ticks, respect waiting, pause on restart and stop on errors', async (t) => {
  const { loop, period } = await import('../dist/extensions/loop.js')
  assert.throws(() => period('9s'))
  assert.equal(period('2h'), 7200000)
  const { pi, events, ctx, call, messages } = pluginHarness('loops')
  const activity = { waiting: new Set() }
  loop(pi, activity)
  events.session_start({}, ctx)
  let now = 10000,
    tick
  t.mock.method(Date, 'now', () => now)
  t.mock.method(globalThis, 'setInterval', (cb) => {
    tick = cb
    return {
      unref() {
        return this
      },
    }
  })
  t.mock.method(globalThis, 'clearInterval', () => {})
  const create = async (p) =>
    JSON.parse(await call('loop_create', { prompt: 'probe', interval: '10s', ...p }))
  const list = async () => JSON.parse(await call('loop_list', {}))
  const a = await create({ max_runs: 2 })
  ctx.isIdle = () => false
  now += 50000
  tick()
  assert.equal(messages.length, 0)
  ctx.isIdle = () => true
  tick()
  tick()
  assert.equal(messages.length, 1)
  activity.waiting.add(a.id)
  events.agent_end({ messages: [] })
  now += 10000
  tick()
  assert.equal(messages.length, 1)
  activity.waiting.clear()
  tick()
  events.agent_end({ messages: [] })
  assert.equal((await list())[0].status, 'completed')
  const b = await create()
  events.session_shutdown()
  events.session_start({}, ctx)
  assert.equal((await list())[1].status, 'paused')
  await call('loop_resume', { id: b.id })
  for (let i = 0; i < 3; i++) {
    now += 10000
    tick()
    events.agent_end({ messages: [{ role: 'assistant', stopReason: 'error' }] })
  }
  assert.equal((await list())[1].status, 'paused')
  await call('loop_cancel', { id: b.id })
  assert.equal((await list())[1].status, 'cancelled')
  events.session_shutdown()
})

test('skill authoring validates references, preserves edits and invokes new names immediately', async () => {
  const { workspace } = await import('../dist/src/pstack.js')
  const { saveSkill, checkSkill } = await import('../dist/src/skills.js')
  const { skillCreator } = await import('../dist/extensions/skill-creator.js')
  const old = process.env.LMTP_WORKSPACE
  process.env.LMTP_WORKSPACE = workspace(cwd)
  try {
    const p = {
      name: 'verify-forms',
      content: '---\nname: verify-forms\ndescription: Verify forms\n---\nRead [guide](references/help.md)',
    }
    assert.throws(() => saveSkill(p), /reference/)
    assert.throws(() => saveSkill({ ...p, name: '../bad' }), /Invalid/)
    assert.throws(
      () => saveSkill({ ...p, files: [{ path: 'scripts/../../escape', content: 'test' }] }),
      /Unsafe/,
    )
    const hooks = [],
      tools = {}
    skillCreator({
      on: (event, f) => {
        if (event === 'input') hooks.push(f)
      },
      registerTool: (t) => (tools[t.name] = t),
      registerCommand() {},
    })
    const out = await tools.save_skill.execute('', {
      ...p,
      files: [{ path: 'references/help.md', content: 'fixture' }],
    })
    const saved = JSON.parse(out.content[0].text)
    assert.deepEqual(checkSkill(p.name), saved)
    const expanded = hooks.map((f) => f({ text: '/skill:verify-forms test' })).at(-1)
    assert.match(expanded.text, /Read \[guide\]/)
    assert.match(expanded.text, /test$/)
    assert.throws(() => saveSkill({ ...p, global: true }), /Duplicate/)
    writeFileSync(join(saved.path, 'references/help.md'), 'customized')
    assert.throws(() => saveSkill({ ...p, revision: saved.revision }), /changed/)
    const update = saveSkill({
      ...p,
      revision: checkSkill(p.name).revision,
      content: p.content + '\nSecond step',
    })
    assert.equal(readFileSync(join(update.path, 'references/help.md'), 'utf8'), 'customized')
    assert.equal(readFileSync(join(update.backup, 'SKILL.md'), 'utf8'), p.content)
    assert.ok(!existsSync(join(cwd, 'skills')))
  } finally {
    if (old === undefined) delete process.env.LMTP_WORKSPACE
    else process.env.LMTP_WORKSPACE = old
  }
})

test('task input state and worker answer routing do not wake the parent twice', async () => {
  const { questions } = await import('../dist/extensions/questions.js')
  const { taskTools } = await import('../dist/extensions/tasks.js')
  const { pi, ctx, events, call, key, messages } = pluginHarness('ask-worker')
  ctx.ui.setWidget = () => {}
  const tasks = taskTools(pi, defaults)
  const task = tasks.db(ctx).update({ title: 'choose' })
  const routed = []
  questions(pi, {
    waiting: new Set(),
    tasks,
    deliver: async (id, text) => routed.push([id, JSON.parse(text)]),
  })
  events.session_start({}, ctx)
  await call('ask_user', {
    task_id: task.id,
    agent_id: 'agent-1',
    questions: [{ question: 'Pick', type: 'single', options: [{ label: 'left' }] }],
  })
  assert.equal(tasks.db(ctx).get(task.id).status, 'waiting_input')
  key('\r', '\r')
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(tasks.db(ctx).get(task.id).status, 'pending')
  assert.equal(messages.length, 0)
  assert.equal(routed[0][0], 'agent-1')
  assert.deepEqual(routed[0][1].answers, [{ selected: ['left'] }])
  events.session_shutdown()
  tasks.dispose()
})

test('plugins toggle independently and workspace migration keeps conflicting copies', async () => {
  const { plugins } = await import('../dist/src/plugins.js')
  const keys = {
    askUser: 'AskUser',
    loop: 'Loop',
    teamKit: 'TeamKit',
    skillCreator: 'Skill Creator',
    pstack: 'pstack',
  }
  for (const key of Object.keys(keys)) {
    const names = (await plugins({ ...defaults, compaction: 'pi', [key]: false })).map((x) => x.name)
    for (const [other, name] of Object.entries(keys)) assert.equal(names.includes(name), other !== key)
  }
  const { workspace } = await import('../dist/src/pstack.js')
  const project = mkdtempSync(join(tmp, 'migration-'))
  const state = workspace(project)
  const old = join(process.env.LMTP_HOME, 'pstack', 'workspaces', state.split('/').at(-1), 'skills')
  for (const place of [old, join(state, 'skills')]) {
    mkdirSync(join(place, 'same'), { recursive: true })
    writeFileSync(join(place, 'same', 'SKILL.md'), place)
  }
  mkdirSync(join(old, 'migrate'))
  workspace(project)
  assert.ok(existsSync(join(state, 'skills', 'migrate')))
  for (const place of [old, join(state, 'skills')])
    assert.equal(readFileSync(join(place, 'same', 'SKILL.md'), 'utf8'), place)
})

test('compression defaults, legacy values, model overrides and agent limits', async () => {
  const { configuration } = await import('../dist/src/home.js')
  const { status, limits } = await import('../dist/extensions/context.js')
  const file = join(process.env.LMTP_HOME, 'config.json')
  const previous = existsSync(file) && readFileSync(file)
  try {
    writeFileSync(file, '{}')
    const cfg = configuration()
    assert.equal(cfg.subagents.max, 8)
    assert.equal(cfg.compaction, 'billion')
    assert.match(status(cfg, 'a/test'), /30% · default/)
    writeFileSync(file, JSON.stringify({ compaction: 'pi', compressionPercent: 45, subagents: { max: 4 } }))
    const old = configuration()
    assert.equal(old.compaction, 'pi')
    assert.equal(old.subagents.max, 4)
    assert.equal(old.compression.default.value, 45)
    const rule = { type: 'tokens', value: 200000 }
    writeFileSync(
      file,
      JSON.stringify({
        compression: { models: { 'a/test': rule, 'b/test': { type: 'percent', value: 110 } } },
      }),
    )
    const next = configuration()
    assert.match(status(next, 'a/test'), /200,000 tokens · model override/)
    assert.match(status(next, 'b/test'), /30% · default/)
    for (const size of [100000, 272000, 1000000]) {
      const c = limits(rule, size)
      assert.equal(Math.round(c.modelContextLimit * c.maxContextLimit), 200000)
      assert.ok(c.maxContextLimit <= 0.9)
    }
  } finally {
    if (previous) writeFileSync(file, previous)
    else rmSync(file, { force: true })
  }
})

test('repository manager isolates deleted branches, batches dreams and skips a changed deletion', async () => {
  const { branchRepo } = await import('../dist/src/repository.js')
  const { inventory, manageMemory } = await import('../dist/src/memory-manager.js')
  const root = repo(cwd)
  const a = branchRepo(cwd, root.id, 'historical/a')
  const b = branchRepo(cwd, root.id, 'historical/b')
  const { indexFor } = await import('../dist/src/lineage.js')
  const tag = async (r) => (await indexFor(r)).branches.find((x) => x.name === r.branch).active
  const t1 = await tag(a),
    t2 = await tag(b)
  const docs = [
    { id: 'one', tags: [t1] },
    { id: 'two', tags: [t2] },
    { id: 'shared', tags: ['global'] },
  ]
  const dreams = []
  const api = {
    async call(path, body, method) {
      assert.equal(path.split('/')[4], root.bank)
      if (method === 'DELETE') {
        docs.splice(
          docs.findIndex((d) => d.id === path.split('/').at(-1)),
          1,
        )
        return { success: true }
      }
      if (path.includes('/documents?')) return { items: docs }
      if (path.includes('/operations?')) return { operations: [] }
      if (path.endsWith('/consolidate')) {
        dreams.push(body.observation_scopes)
        return { operation_id: 'dream' }
      }
      throw Error(path)
    },
  }
  const view = await inventory(root, api)
  assert.deepEqual(view.shared, ['shared'])
  assert.deepEqual(
    view.rows.map((row) => [row.r.branch, row.deleted]),
    [
      [a.branch, true],
      [b.branch, true],
    ],
  )
  const keys = ['ad', 'ax', '\x1b']
  const reports = []
  const ui = {
    custom: async (build) => {
      let result
      const component = build(
        { requestRender() {}, terminal: { rows: 30 } },
        { fg: (_, text) => text, bg: (_, text) => text, bold: (text) => text },
        null,
        (x) => (result = x),
      )
      assert.match(component.render(120).join('\n'), /deleted/)
      for (const key of keys.shift()) component.handleInput(key)
      return result
    },
    onTerminalInput: () => () => {},
    setStatus() {},
    async select(title, options) {
      if (options.length === 1) reports.push(title)
      if (options[1] === 'delete 2 branches') docs.push({ id: 'new', tags: [t1] })
      return options.at(-1)
    },
  }
  await manageMemory(
    ui,
    root,
    () => inventory(root, api),
    { enabled: true, auto: false },
    () => {},
  )
  assert.deepEqual(dreams, [[[t1]], [[t2]]])
  assert.match(reports.at(-1), /changed/)
  assert.deepEqual(
    docs.map((d) => d.id),
    ['one', 'shared', 'new'],
  )
})

test('promotion verifies a different branch without switching the worktree', async () => {
  const { branchRepo } = await import('../dist/src/repository.js')
  const root = repo(cwd)
  const target = branchRepo(cwd, root.id, 'other-evidence')
  const head = git('rev-parse', 'HEAD^')
  git('branch', target.branch, head)
  try {
    const source = {
      ids: async () => ['document'],
      reflect: async () => 'summary',
      document: async () => ({ original_text: 'note', document_metadata: { file: 'sample' } }),
    }
    const entries = []
    const shared = {
      recall: async () => [],
      save: async (entry) => entries.push(entry),
      consolidate: async () => 'ok',
    }
    await promote(
      target,
      source,
      shared,
      () => true,
      async (_, input) => {
        if (input.rows) return [{ index: 0, text: 'useful note' }]
        assert.equal(input.items[0].evidence, 'correct fact')
        return [{ index: 0, score: 5, accept: true, reason: 'ok' }]
      },
    )
    assert.equal(entries[0].head, head)
    assert.equal(entries[0].branch, target.branch)
    assert.equal(repo(cwd).local, root.local)
  } finally {
    git('branch', '-D', target.branch)
  }
})

test('native Pi sessions route all OpenCode Go and OpenAI chat models through memory', async (t) => {
  const { ModelRegistry, ModelRuntime } = await import('@earendil-works/pi-coding-agent')
  const { memoryCompletion } = await import('../dist/src/memory-model.js')
  const agent = mkdtempSync(join(tmp, 'catalog-'))
  const authPath = join(agent, 'auth.json')
  const credential = { type: 'api_key', key: 'dummy' }
  writeFileSync(authPath, JSON.stringify({ 'opencode-go': credential, openai: credential }))
  const runtime = await ModelRuntime.create({ authPath, modelsPath: null })
  t.after(() => runtime.dispose())
  const ctx = {
    modelRegistry: new ModelRegistry(runtime),
    sessionManager: { getSessionId: () => 'test-session' },
  }
  const text = '{"items":[]}'
  const events = {
    'openai-completions': [
      {
        id: 'test',
        choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: 'stop' }],
      },
    ],
    'openai-responses': [
      {
        type: 'response.output_item.done',
        output_index: 0,
        item: { type: 'message', id: 'msg_1', role: 'assistant', content: [{ type: 'output_text', text }] },
      },
      { type: 'response.completed', response: { id: 'resp_1', status: 'completed' } },
    ],
    'anthropic-messages': [
      {
        type: 'message_start',
        message: { id: 'msg_test', role: 'assistant', usage: { input_tokens: 1, output_tokens: 0 } },
      },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
      { type: 'message_stop' },
    ],
    'google-generative-ai': [
      { candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }] },
    ],
  }
  let api, session
  const mock = async (input, init) => {
    session = new Headers(init?.headers ?? input.headers).get('x-opencode-session')
    return new Response(
      events[api]
        .map(
          (e) =>
            (api === 'anthropic-messages' ? 'event: ' + e.type + '\n' : '') +
            'data: ' +
            JSON.stringify(e) +
            '\n\n',
        )
        .join(''),
      { headers: { 'content-type': 'text/event-stream' } },
    )
  }
  t.mock.method(undici, 'fetch', mock)
  t.mock.method(globalThis, 'fetch', mock)
  const body = {
    messages: [{ role: 'user', content: 'Return JSON.' }],
    response_format: { type: 'json_object' },
  }
  const models = [...runtime.getModels('opencode-go'), ...runtime.getModels('openai')]
  assert.ok(models.length)
  for (const m of models) {
    api = m.api
    session = undefined
    const key = m.provider + '/' + m.id
    const reply = await memoryCompletion(ctx, key, 'low', body)
    assert.equal(reply.choices[0].message.content, text, key)
    assert.equal(session, m.provider === 'opencode-go' ? 'test-session' : null, key)
  }
  api = 'openai-completions'
  await memoryCompletion(agent, 'opencode-go/deepseek-v4.1-flash', 'low', body)
  assert.match(session, /^[0-9a-f-]{36}$/)
})

test('memory panel adapts to narrow terminals, selection, long names and empty filters', async () => {
  const { manageMemory } = await import('../dist/src/memory-manager.js')
  const { visibleWidth } = await import('@earendil-works/pi-tui')
  const root = repo(cwd)
  const theme = { fg: (_, s) => s, bg: (_, s) => s, bold: (s) => s }
  const row = {
    r: { branch: '开发分支'.repeat(20) },
    ids: ['a'],
    count: 2,
    updated: '2026-12-29',
    busy: true,
  }
  for (const rows of [[], [row]]) {
    let step = 0
    const ui = {
      custom(factory) {
        if (step++ === 1) return 'absent'
        let result
        const panel = factory(
          { terminal: { rows: 32 }, requestRender() {} },
          theme,
          null,
          (value) => (result = value),
        )
        if (rows.length && step === 1) panel.handleInput(' ')
        for (const width of [32, 48, 64, 80, 120]) {
          const lines = panel.render(width)
          assert.ok(lines.every((line) => visibleWidth(line) <= width))
          const text = lines.join('\n')
          for (const hint of ['Space Select', 'a All visible', 'x Delete', 'Esc Back'])
            assert.ok(text.includes(hint))
          if (!rows.length) assert.match(text, /No branch memories yet/)
          else {
            assert.match(text, /1 selected/)
            if (step > 1) assert.match(text, /No matching branch memories/)
            else if (width >= 64) assert.match(text, /开发.*busy.*2.*12-29/)
          }
        }
        panel.handleInput(step === 1 && rows.length ? '/' : '\x1b')
        return result
      },
    }
    await manageMemory(
      ui,
      root,
      async () => ({ rows, shared: [] }),
      { enabled: true, auto: false },
      () => {},
    )
  }
})

test('logo gallery previews, wraps, cancels and saves independent style choices', async () => {
  const { chooseLogo } = await import('../dist/src/header.js')
  const { visibleWidth } = await import('@earendil-works/pi-tui')
  const theme = { fg: (_, s) => s, getColorMode: () => 'truecolor' }
  const current = { font: 'Cipher', palette: 'Matrix' }
  for (const cancel of [true, false]) {
    const ui = {
      custom(factory) {
        let result = 'pending'
        const tui = { terminal: { rows: 35 }, requestRender() {} }
        const panel = factory(tui, theme, null, (v) => (result = v))
        const gallery = panel.render(80).join('\n')
        for (const name of ['Cipher', 'Circuit', 'Grid', 'Shell', 'Pixel']) assert.ok(gallery.includes(name))
        panel.handleInput('\x1b[A')
        const display = panel.render(80).join('\n')
        for (const name of ['Drift 3D', 'Slant', 'Vault 3D']) assert.ok(display.includes(name))
        assert.match(display, /▓/)
        assert.match(display, /▒/)
        panel.handleInput('\x1b[A')
        panel.handleInput('\x1b[A')
        tui.terminal.rows = 16
        const drift = panel.render(35)
        assert.ok(drift.every((line) => visibleWidth(line) <= 35))
        assert.match(drift.join('\n'), /Drift 3D/)
        assert.match(panel.render(28).join('\n'), /LMTP/)
        panel.handleInput('\x1b[A')
        panel.handleInput('\x1b[D')
        tui.terminal.rows = 16
        const preview = panel.render(28)
        assert.ok(preview.every((line) => visibleWidth(line) <= 28))
        assert.match(preview.join('\n'), /Pixel/)
        assert.match(preview.join('\n'), /Aurora/)
        panel.handleInput(cancel ? '\x1b' : '\r')
        return result
      },
    }
    assert.deepEqual(await chooseLogo(ui, current), cancel ? undefined : { font: 'Pixel', palette: 'Aurora' })
    assert.deepEqual(current, { font: 'Cipher', palette: 'Matrix' })
  }
})

test('memory segments fork atomically, isolate writes, merge once and survive branch cleanup', async () => {
  const { lineage, scopes } = await import('../dist/src/lineage.js')
  const start = repo(cwd)
  const docs = []
  let resume, started
  const waiting = new Promise((resolve) => (started = resolve))
  const block = new Promise((resolve) => (resume = resolve))
  const api = {
    async call(path, body, method) {
      assert.equal(path.split('/')[4], start.bank)
      if (method === 'DELETE') {
        docs.splice(
          docs.findIndex((d) => d.id === path.split('/').at(-1)),
          1,
        )
        return { success: true }
      }
      if (path.includes('/documents?')) return { items: docs }
      if (path.endsWith('/memories')) {
        const item = body.items[0]
        if (item.content === 'base') {
          started()
          await block
        }
        docs.push({ id: item.document_id, tags: item.tags })
        return { success: true }
      }
      if (path.endsWith('/reflect') || path.endsWith('/recall')) {
        assert.equal(body.tags_match, 'any_strict')
        assert.ok(body.tags.length)
        return { text: 'ok', results: [{ tags: ['other'], text: 'secret' }, { text: 'untagged' }] }
      }
      throw Error(path)
    },
  }
  const base = await scopes(api, start)
  const saving = base.local.save({ text: 'base' })
  await waiting
  const forking = lineage(start, 'fork', 'test-memory-fork')
  resume()
  const id = await saving
  await forking
  const child = repo(cwd)
  assert.equal(child.branch, 'test-memory-fork')
  const view = await scopes(api, child)
  assert.deepEqual(await view.local.ids(), [id])
  const own = await view.local.save({ text: 'base' })
  assert.notEqual(id, own)
  assert.deepEqual(await view.search().recall('secret'), [])
  assert.equal(await view.search().reflect('test'), 'ok')
  git('switch', '-q', start.branch)
  await assert.rejects(base.local.save({ text: 'stale' }), /changed/)
  const parent = await scopes(api, start)
  const later = await parent.local.save({ text: 'later' })
  assert.deepEqual(await parent.local.ids(), [id, later])
  assert.deepEqual(await view.local.ids(), [id, own])
  await lineage(start, 'merge', child.branch)
  const merged = await scopes(api, start)
  await lineage(start, 'merge', child.branch)
  assert.deepEqual((await scopes(api, start)).local.tags, merged.local.tags)
  assert.deepEqual(await merged.local.ids(), [id, own, later])
  git('switch', '-q', child.branch)
  const next = await scopes(api, child)
  const extra = await next.local.save({ text: 'extra' })
  assert.ok(!(await merged.local.ids()).includes(extra))
  await next.local.remove()
  assert.deepEqual(await merged.local.ids(), [id, own, later])
  assert.deepEqual(await (await scopes(api, child)).local.ids(), [])
  git('switch', '-q', start.branch)
  git('branch', '-D', child.branch)
})

test('one memory command, agent-driven fork, snapshot inheritance, switch and worktree isolation', async () => {
  const handlers = {},
    tools = {},
    commands = {}
  memory(
    {
      on: (k, f) => (handlers[k] = f),
      registerTool: (t) => (tools[t.name] = t),
      registerCommand: (k, v) => (commands[k] = v),
    },
    defaults,
  )
  assert.deepEqual(Object.keys(commands), ['memory'])
  const ctx = { cwd, ui: { notify() {} } }
  const current = repo(cwd)
  preferences(current, defaults, { enabled: true })
  rmSync(join(process.env.LMTP_HOME, 'hindsight', 'config.json'), { force: true })
  await handlers.before_agent_start({ messageType: 'user', prompt: 'test' }, ctx)
  const act = (action, branch, snapshot) =>
    tools.memory_branch.execute('', { action, branch, snapshot }, null, null, ctx)
  const { scopes, lineage } = await import('../dist/src/lineage.js')
  const { createTree, removeTree } = await import('../dist/src/worktrees.js')
  const first = (await scopes({}, current)).local
  await act('fork', 'memory-child')
  const child = repo(cwd)
  const inherited = (await scopes({}, child)).local
  assert.ok(inherited.tags.includes(first.writeTag))
  await act('fork', 'memory-grandchild')
  const grand = (await scopes({}, repo(cwd))).local
  assert.ok(grand.tags.includes(first.writeTag))
  assert.ok(grand.tags.includes(inherited.writeTag))
  await act('switch', current.branch)
  const snapshot = await lineage(current, 'snapshot', current.branch)
  git('branch', 'external-memory')
  await act('switch', 'external-memory')
  const ext = repo(cwd)
  assert.equal((await scopes({}, ext)).local.tags.length, 1)
  await act('inherit', current.branch, snapshot)
  const external = (await scopes({}, ext)).local
  assert.ok(external.tags.includes(snapshot))
  assert.ok(!external.tags.includes((await scopes({}, current)).local.writeTag))
  await act('switch', current.branch)
  const tree = createTree(cwd)
  try {
    await lineage(current, 'tree', ':worktree/test', undefined, tree.path)
    const task = repo(tree.path)
    assert.equal(task.branch, ':worktree/test')
    const isolated = await scopes({}, task)
    assert.ok(isolated.local.tags.includes(first.writeTag))
    assert.ok(!(await scopes({}, current)).local.tags.includes(isolated.local.writeTag))
  } finally {
    removeTree(tree)
  }
  git('branch', '-D', 'memory-child', 'memory-grandchild', 'external-memory')
  await act('list')
  await act('fork', 'memory-child')
  assert.equal((await scopes({}, repo(cwd))).local.tags.includes(inherited.writeTag), false)
  await act('switch', current.branch)
  git('branch', '-D', 'memory-child')
})

test('Git events inherit automatically, merge only new segments and ignore failed or unrelated changes', async () => {
  const { scopes, beforeGit, afterGit } = await import('../dist/src/lineage.js')
  const api = { call: async () => ({ success: true }) }
  const main = repo(cwd)
  const local = async () => (await scopes(api, repo(cwd))).local
  const base = await local()
  await base.save({ text: 'first' })
  const run = async (...args) => {
    const before = beforeGit(repo(cwd))
    git(...args)
    return afterGit(repo(cwd), before)
  }
  await run('switch', '-qc', 'auto-fast')
  const fork = await local()
  assert.ok(fork.tags.includes(base.writeTag))
  await fork.save({ text: 'second' })
  const commit = () =>
    git('-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-qm', 'test')
  commit()
  await run('switch', '-q', main.branch)
  assert.ok(!(await local()).tags.includes(fork.writeTag))
  const fast = await run('merge', '--ff-only', 'auto-fast')
  assert.deepEqual(fast.added, [fork.writeTag])
  assert.equal(await run('merge', 'auto-fast'), undefined)
  await run('checkout', '-qb', 'auto-merge')
  const other = await local()
  await other.save({ text: 'third' })
  commit()
  await run('switch', '-q', main.branch)
  const before = beforeGit(main)
  git(
    '-c',
    'user.name=test',
    '-c',
    'user.email=test@example.com',
    'merge',
    '--no-ff',
    '-qm',
    'merge test',
    'auto-merge',
  )
  git('branch', '-d', 'auto-merge')
  const merged = await afterGit(main, before)
  assert.deepEqual(merged.added, [other.writeTag])
  assert.ok((await local()).tags.includes(other.writeTag))
  const failed = beforeGit(main)
  assert.throws(() => git('merge', 'missing-test-ref'))
  assert.equal(await afterGit(main, failed), undefined)
  git('branch', '-d', 'auto-fast')
})

test('Kanban claims, limits, stale answers and persistent threads', async () => {
  const { Board } = await import('../dist/src/kanban.js')
  const folder = mkdtempSync(join(tmp, 'board-'))
  const a = new Board(folder),
    b = new Board(folder)
  try {
    assert.throws(() => a.send('  '))
    const jobs = ['one', 'two', 'three', 'four'].map((s) => a.send(s))
    const [one, two, three, four] = jobs.map((j) => j.id)
    const job = a.claim(one)
    assert.ok(job)
    assert.equal(b.claim(one), undefined)
    const second = b.claim(two)
    a.claim(three)
    assert.equal(b.claim(four), undefined)
    a.write(one)
    assert.throws(() => b.write(two), /busy/)
    a.update(one, { slots: 2 }, undefined, 2)
    assert.throws(() => b.update(two, { slots: 1 }, undefined, 2), /limit/)
    a.finish(job, 'Waiting reply', { kind: 'Question', body: 'Choose' })
    a.finish(job, 'Waiting reply', { kind: 'Question', body: 'Duplicate' })
    assert.equal(b.unread(), 1)
    b.write(two)
    const revision = b.get(one).revision
    b.reply(one, 'answer', revision)
    assert.throws(() => a.reply(one, 'again', revision), /changed/)
    assert.equal(a.unread(), 0)
    const resumed = a.claim(one)
    a.finish(job, 'Completed', { kind: 'Delivery', body: 'old run' })
    assert.equal(a.get(one).owner, resumed.owner)
    b.reply(one, 'supplement', resumed.revision)
    a.finish(resumed, 'Completed', { kind: 'Delivery', body: 'stale' })
    assert.equal(a.get(one).status, 'Queued')
    const next = b.claim(one)
    b.finish(next, 'Completed', { kind: 'Delivery', body: 'final' })
    assert.deepEqual(
      a.mail(one).map((m) => m.body),
      ['final', 'supplement', 'answer', 'Choose'],
    )
    assert.equal(a.mail().length, 2)
    a.cancel(two)
    b.finish(second, 'Completed', { kind: 'Delivery', body: 'cancelled' })
    assert.equal(a.get(two).status, 'Cancelled')
    assert.equal(a.unread(), 1)
  } finally {
    a.db.close()
    b.db.close()
  }
})
test('Kanban resumes only on the original branch after pause or dead owner', async () => {
  const { Board } = await import('../dist/src/kanban.js')
  const folder = mkdtempSync(join(tmp, 'branches-'))
  const run = (...args) => execFileSync('git', args, { cwd: folder, stdio: 'ignore' })
  run('init', '-q', '-b', 'main')
  const a = new Board(folder)
  const id = a.send('recover').id
  a.finish(a.claim(id), 'Paused')
  run('symbolic-ref', 'HEAD', 'refs/heads/other')
  assert.equal(a.claim(id), undefined)
  run('symbolic-ref', 'HEAD', 'refs/heads/main')
  a.owner = '2147483647-dead'
  a.claim(id)
  a.write(id)
  a.db.close()
  const b = new Board(folder)
  try {
    assert.equal(b.get(id).status, 'Paused')
    assert.equal(b.get(id).writer, undefined)
    assert.ok(b.claim(id))
    run('symbolic-ref', 'HEAD', 'refs/heads/other')
    assert.throws(() => b.write(id), /branch/)
  } finally {
    b.db.close()
  }
})

test('Bili fallback diagnostics stay out of the terminal editor', async () => {
  const { routeBiliDiagnostics } = await import('../dist/src/terminal.js')
  const file = join(tmp, 'diagnostics.log')
  const output = []
  const report = routeBiliDiagnostics(file, (...args) => output.push(args))
  const legacy = 'bili-plugin: legacy id lane bail — sid=test — anthropic lane walker bail'
  const envelope = 'bili-plugin: envelope bail — branch/wire pairing not provable'
  report(legacy)
  report(envelope)
  report('bili-plugin: failed', 42)
  assert.equal(readFileSync(file, 'utf8'), legacy + '\n' + envelope + '\n')
  assert.deepEqual(output, [['bili-plugin: failed', 42]])
})

test('Global Kanban targets projects, persists one public conversation and pages private-safe events', async () => {
  const { Boards } = await import('../dist/src/boards.js')
  const { SessionManager } = await import('@earendil-works/pi-coding-agent')
  const a = mkdtempSync(join(tmp, 'origin-')),
    b = mkdtempSync(join(tmp, 'target-'))
  const agent = join(tmp, 'agent')
  const env = ['PI_CODING_AGENT_DIR', 'LMTP_CODING_AGENT_DIR']
  const old = env.map((k) => process.env[k])
  for (const key of env) process.env[key] = agent
  const { ProjectTrustStore } = await import('@earendil-works/pi-coding-agent')
  const trust = new ProjectTrustStore(join(process.env.LMTP_HOME, 'agent'))
  trust.set(a, true)
  trust.set(b, true)
  const origin = new Boards(a)
  try {
    const first = origin.send('first', a),
      second = origin.send('second', b, 'mock/test')
    assert.throws(() => origin.send('stale', b, undefined, 'other'), /Branch changed/)
    assert.notEqual(first.sessionId, second.sessionId)
    assert.equal(origin.get(second.id).cwd, b)
    const other = new Boards(b)
    try {
      assert.ok(other.jobs().some((j) => j.id === first.id))
      const board = origin.board(second.id),
        run = board.claim(second.id)
      assert.equal(other.board(second.id).claim(second.id), undefined)
      assert.equal(run.run, 1)
      for (let i = 0; i < 105; i++)
        board.record(run, { kind: 'check', agent: 'worker' }, 'test ' + i + ' token=example')
      const rows = other.board(second.id).trace(second.id)
      assert.equal(rows.length, 100)
      assert.ok(rows.every((r) => !r.body.includes('example') && r.agent === 'worker'))
      const earlier = board.trace(second.id, 0, rows[0].id)
      assert.equal(earlier.length, 7)
      assert.equal(board.trace(second.id, earlier.at(-1).id)[0].id, rows[0].id)
      board.finish(run, 'Waiting reply', { kind: 'Question', body: 'ready?' })
      other.reply(second.id, 'yes', other.get(second.id).revision)
      assert.equal(origin.detail(second.id).thread[0].body, 'yes')
      assert.equal(origin.link(second.id).sessionId, second.sessionId)
      assert.equal(board.claim(second.id).run, 2)
      board.record(run, { kind: 'assistant' }, 'stale')
      assert.ok(!board.events(second.id).includes('stale'))
      const sessions = await SessionManager.list(b)
      assert.equal(
        sessions.filter((s) => s.id === second.sessionId && s.name === '[Kanban] second').length,
        1,
      )
    } finally {
      other.close()
    }
  } finally {
    origin.close()
    env.forEach((k, i) => {
      if (old[i] === undefined) delete process.env[k]
      else process.env[k] = old[i]
    })
  }
})

test('Kanban archives only finished jobs and restores history without requeueing', async () => {
  const { Board } = await import('../dist/src/kanban.js')
  const folder = mkdtempSync(join(tmp, 'archive-'))
  const board = new Board(folder)
  try {
    for (const status of ['Completed', 'Failed', 'Cancelled']) {
      const { id, created } = board.send('archive test')
      assert.throws(() => board.archive(id, true, 0))
      const run = board.claim(id)
      assert.throws(() => board.archive(id, true, run.revision))
      board.record(run, { kind: 'assistant', tokens: 120, cached: 80, inputTokens: 100 }, 'usage')
      board.finish(run, status, { kind: 'Delivery', body: 'done' })
      const revision = board.get(id).revision
      board.archive(id, true, revision)
      const archived = board.get(id)
      assert.ok(archived.archivedAt)
      board.archive(id, true, archived.revision)
      assert.deepEqual(board.get(id), archived)
      assert.equal(board.mail().length, 0)
      assert.equal(board.unread(), 0)
      assert.equal(board.mail(id)[0].body, 'done')
      assert.throws(() => board.reply(id, 'retry', board.get(id).revision))
      assert.throws(() => board.archive(id, false, revision))
      board.archive(id, false, board.get(id).revision)
      const restored = board.get(id)
      board.archive(id, false, restored.revision)
      assert.deepEqual(board.get(id), restored)
      assert.equal(board.get(id).created, created)
      assert.equal(board.get(id).status, status)
      assert.equal(board.unread(), 1)
      assert.equal(board.metrics(id).inputTokens, 100)
      board.archive(id, true, board.get(id).revision)
    }
  } finally {
    board.db.close()
  }
})

test('Poteto operator gates implementation shell commands until tasks exist', () => {
  for (const command of [
    'npm test --workspace web',
    'npm run build',
    'git commit -am change',
    'rm -rf dist',
    'echo hi > out.txt',
    'sed -i s/a/b/ file.ts',
    'node scripts/build.mjs',
  ])
    assert.equal(implementationBash(command), true, command)
  for (const command of [
    'git status --short',
    'git diff -- README.md',
    'ls -la',
    'cat README.md',
    'grep -R "needle" src',
  ])
    assert.equal(implementationBash(command), false, command)
})
