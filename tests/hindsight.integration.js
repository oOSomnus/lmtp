import assert from 'node:assert/strict'
import {
  mkdtempSync,
  writeFileSync,
  chmodSync,
  rmSync,
  existsSync,
  symlinkSync,
  mkdirSync,
  readdirSync,
} from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'

const root = mkdtempSync(join(tmpdir(), 'lmtp-real-'))
const previous = process.cwd()
const repo = join(root, 'repo')
mkdirSync(repo)
const git = (...args) =>
  execFileSync('git', args, {
    cwd: repo,
    env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1' },
    stdio: 'ignore',
  })
git('init', '-q', '-b', 'main')
writeFileSync(join(repo, 'test.ts'), '// The lmtp integration project uses a blue turbine.')
git('add', 'test.ts')
git('-c', 'user.name=test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'fixture')
chmodSync(repo, 0o555)
process.env.LMTP_HOME = join(root, 'private')
process.env.HINDSIGHT_API_DATABASE_URL = 'postgresql://foreign.invalid/'
const { settings, service, Bank } = await import('../dist/src/hindsight.js')
const { home, cfg } = settings()
if (process.argv[2]) symlinkSync(resolve(process.argv[2]), join(home, 'venv'))
const agent = join(root, 'private', 'agent')
mkdirSync(agent)
const models = join(agent, 'models.json')
const keys = new Set()
function configure(key) {
  writeFileSync(
    models,
    JSON.stringify({
      providers: {
        fixture: {
          baseUrl: 'http://127.0.0.1:' + mock.address().port + '/v1',
          api: 'openai-completions',
          apiKey: key,
          models: [{ id: 'mock', name: 'Mock', contextWindow: 64000, maxTokens: 8192 }],
        },
      },
    }),
  )
}
const mock = createServer(async (req, res) => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  const body = JSON.parse(raw)
  res.setHeader('Content-Type', 'application/json')
  if (req.url.endsWith('/embeddings')) {
    assert.match(req.headers.authorization, /^Bearer (first|second)-key$/)
    assert.equal(body.model, 'text-embedding-3-small')
    const items = Array.isArray(body.input) ? body.input : [body.input]
    res.end(
      JSON.stringify({
        object: 'list',
        model: body.model,
        data: items.map((_, index) => ({
          object: 'embedding',
          index,
          embedding: Array.from({ length: 1536 }, (_, i) => (i === 0 ? 1 : 0)),
        })),
        usage: { prompt_tokens: 3, total_tokens: 3 },
      }),
    )
  } else {
    keys.add(req.headers.authorization)
    assert.equal(body.model, 'mock')
    assert.equal(body.stream, true)
    res.setHeader('Content-Type', 'text/event-stream')
    function send(delta, finish_reason) {
      res.end(
        'data: ' +
          JSON.stringify({
            id: 'mock',
            model: 'mock',
            object: 'chat.completion.chunk',
            created: 1,
            choices: [{ delta: { role: 'assistant', ...delta }, index: 0, finish_reason }],
            usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
          }) +
          '\n\ndata: [DONE]\n\n',
      )
    }
    if (body.tools?.length) {
      const name =
        body.tool_choice?.function?.name ||
        (body.tools.some((t) => t.function.name === 'done') ? 'done' : 'answer_ready')
      const params =
        name === 'done'
          ? { answer: 'The project uses a blue turbine.', answer_found: true }
          : name === 'answer_ready'
            ? { answer_found: true }
            : { reason: 'Review repository history', query: 'blue turbine' }
      const tool_calls = [
        {
          id: 'call_' + body.messages.length,
          type: 'function',
          function: { name, arguments: JSON.stringify(params) },
        },
      ]
      send({ tool_calls: tool_calls.map((call, index) => ({ ...call, index })) }, 'tool_calls')
      return
    }
    const system = body.messages?.[0]?.content || ''
    const proposal = system.startsWith('Extract durable repository-wide')
    const verify = system.startsWith('Review each proposed global')
    const schema = body.response_format?.json_schema
    const args = { reason: 'review', query: 'blue turbine' }
    const done = { answer: 'The project uses a blue turbine.', answer_found: true }
    const canned = {
      search_observations: args,
      recall: args,
      search_mental_models: args,
      done,
      answer_ready: { answer_found: true },
    }
    const call = schema?.schema?.properties?.call
    const content = JSON.stringify(
      (schema?.schema?.properties?.query ? args : schema?.schema?.properties?.answer ? done : null) ||
        canned[schema?.name] ||
        (call ? { call: { name: 'answer_ready', arguments: { answer_found: true } } } : null) || {
          items: proposal
            ? [{ index: 0, text: 'The project uses a blue turbine.' }]
            : verify
              ? [{ index: 0, accept: true, score: 5, reason: 'Supported by committed file' }]
              : [],
          facts: [{ when: 'N/A', where: 'N/A', who: 'N/A', fact_type: 'world', entities: [] }],
          create: [],
          update: [],
          delete: [],
        },
    )
    send({ content }, 'stop')
  }
})
mock.listen(0, '127.0.0.1')
await once(mock, 'listening')
cfg.llm = {
  provider: 'pi',
  baseUrl: '',
  model: 'fixture/mock',
  effort: 'default',
}
configure('first-key')
cfg.embeddings = { provider: 'openai', source: 'fixture', model: 'text-embedding-3-small' }
cfg.reranker = { provider: 'rrf' }
writeFileSync(join(home, 'config.json'), JSON.stringify(cfg))
process.chdir(repo)
let api
try {
  console.log('Isolated integration root', root)
  api = await service()
  assert.equal((await service()).origin, api.origin)
  assert.equal((await fetch(api.origin + '/v1/default/banks/test')).status, 401)
  const { repo: scope } = await import('../dist/src/repository.js')
  const a = new Bank(api, scope(repo).local),
    b = new Bank(api, 'test-b')
  await a.configure(false)
  await b.configure(false)
  const patch = (updates) => api.call('/v1/default/banks/' + a.id + '/config', { updates }, 'PATCH')
  await patch({ retain_extraction_mode: 'verbatim' })
  const entry = {
    text: 'The lmtp integration project uses a blue turbine.',
    file: 'test.ts',
    branch: 'main',
    head: 'abc',
    source: 'test',
  }
  const id = await a.save(entry)
  assert.equal((await a.document(id)).original_text, entry.text)
  assert.equal((await a.document(id)).document_metadata.file, entry.file)
  assert.deepEqual(await a.ids(), [id])
  const { inventory } = await import('../dist/src/memory-manager.js')
  const view = await inventory(scope(repo), api)
  assert.deepEqual(
    view.rows.map((row) => [row.r.branch, row.count]),
    [['main', 1]],
  )
  assert.deepEqual(await b.ids(), [])
  assert.ok((await a.recall('blue turbine')).some((t) => t.text.includes('turbine')))
  assert.equal((await b.recall('blue turbine')).length, 0)
  async function waitForJob(previous) {
    let jobs
    for (let i = 0; i < 60; i++) {
      jobs = (await a.operations()).filter((x) => x.id !== previous)
      if (jobs.some((x) => x.status === 'completed')) return jobs.find((x) => x.status === 'completed').id
      await sleep(500)
    }
    throw Error('No completed consolidation: ' + JSON.stringify(jobs))
  }
  const manual = await a.consolidate()
  assert.equal(await waitForJob(), manual)
  await a.configure(true)
  assert.equal(
    (await api.call('/v1/default/banks/' + a.id + '/config')).config.enable_auto_consolidation,
    true,
  )
  await a.save({ ...entry, text: 'A second fact about the wind turbine.' })
  const automatic = await waitForJob(manual)
  assert.notEqual(automatic, manual)
  assert.ok(keys.has('Bearer first-key'))
  configure('second-key')
  const { promote, clearBranch } = await import('../dist/src/promotion.js')
  await api.call(
    '/v1/default/banks/test-b/config',
    { updates: { retain_extraction_mode: 'verbatim' } },
    'PATCH',
  )
  assert.match(await promote(scope(repo), a, b, () => true), /Shared 1/)
  assert.ok(keys.has('Bearer second-key'))
  assert.equal((await b.ids()).length, 1)
  assert.equal((await b.operations()).length, 1)
  assert.match(await promote(scope(repo), a, b, () => true), /No new/)
  assert.equal((await b.operations()).length, 1)
  assert.equal((await a.ids()).length, 2)
  await clearBranch(
    scope(repo),
    a,
    () => true,
    async () => true,
  )
  await a.configure(false)
  assert.deepEqual(await a.ids(), [])
  assert.equal((await b.ids()).length, 1)
  assert.deepEqual(readdirSync(repo).sort(), ['.git', 'test.ts'])
  assert.ok(existsSync(join(home, 'postgres', 'PG_VERSION')))
  console.log(
    'Real Hindsight retain, recall, reflect, promotion, isolation, consolidation and authentication passed',
  )
} finally {
  chmodSync(repo, 0o755)
  process.chdir(previous)
  mock.close()
  if (api) {
    await api.call('/lmtp/stop', {})
    for (let i = 0; i < 100 && existsSync(join(home, 'runtime/server.json')); i++) await sleep(200)
  }
  if (process.env.LMTP_KEEP_TEST !== '1' && !existsSync(join(home, 'runtime/server.json')))
    rmSync(root, { recursive: true, force: true })
}
