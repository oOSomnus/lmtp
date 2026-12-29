import { createServer } from 'node:http'
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'
const home = mkdtempSync(join(tmpdir(), 'lmtp-bili-'))
const requests = []
const server = createServer(async (req, res) => {
  let raw = ''
  for await (const part of req) raw += part
  const body = JSON.parse(raw)
  const names = body.tools?.map((t) => t.function?.name)
  requests.push({ model: body.model, names })
  const n = body.messages.filter((m) => m.role === 'tool').length
  const call = (index, name, args) => ({
    index,
    id: 'call_' + index,
    type: 'function',
    function: { name, arguments: JSON.stringify(args) },
  })
  const calls =
    body.model !== 'test'
      ? []
      : n === 0
        ? [
            call(0, 'spawn_agent', { prompt: 'child', model: 'mock/large' }),
            call(1, 'spawn_agent', { prompt: 'inspect', model: 'mock/small', role: 'reviewer' }),
          ]
        : n === 2
          ? [call(0, 'wait_agent', { timeout: 3000 })]
          : []
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const entry of [
    {
      delta: { role: 'assistant', ...(calls.length ? { tool_calls: calls } : { content: 'ok' }) },
      finish_reason: null,
    },
    { delta: {}, finish_reason: calls.length ? 'tool_calls' : 'stop' },
  ]) {
    res.write(
      'data: ' +
        JSON.stringify({
          id: 'chatcmpl-test',
          model: body.model,
          object: 'chat.completion.chunk',
          created: 1,
          choices: [{ index: 0, ...entry }],
        }) +
        '\n\n',
    )
  }
  res.end('data: [DONE]\n\n')
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  const models = JSON.parse(readFileSync('tests/models.json', 'utf8'))
  models.providers.mock.baseUrl = 'http://127.0.0.1:' + server.address().port + '/v1'
  const [model] = models.providers.mock.models
  models.providers.mock.models.push(
    { ...model, id: 'large', contextWindow: 1000000 },
    { ...model, id: 'small', contextWindow: 272000 },
  )
  mkdirSync(join(home, 'agent'))
  writeFileSync(join(home, 'agent/models.json'), JSON.stringify(models))
  writeFileSync(
    join(home, 'config.json'),
    '{"compression":{"default":{"type":"tokens","value":200000},"models":{"mock/test":{"type":"percent","value":40}}}}',
  )
  const proc = spawn(process.execPath, ['dist/src/cli.js', '--model', 'mock/test', '-p', 'hello'], {
    env: { PATH: process.env.PATH, HOME: home, LMTP_HOME: home, NO_PROXY: '127.0.0.1' },
    stdio: 'inherit',
    timeout: 30000,
  })
  const [exit] = await once(proc, 'exit')
  assert.equal(exit, 0)
  assert.ok(existsSync(join(home, 'bili/sessions/index.db')))
  const tools = requests[0].names
  for (const { names } of requests) assert.ok(names.includes('compress'))
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(join(home, 'bili/sessions/index.db'), { readOnly: true })
  const thresholds = {}
  for (const row of db.prepare('select metadata_json from sessions').all()) {
    const metadata = JSON.parse(row.metadata_json)
    const c = metadata.effectiveConfig
    if (c)
      thresholds[metadata.lastModel] = Math.round(
        (c.bandBaseLimit ?? c.modelContextLimit) * c.nudge.maxContextLimitPct,
      )
  }
  db.close()
  assert.deepEqual(thresholds, { test: 40000, large: 200000, small: 200000 })
  for (const { names } of requests) assert.ok(!names.some((n) => n.startsWith('memory_')))
  assert.ok(tools.includes('spawn_agent') && !tools.includes('acp_delegate'))
} finally {
  server.close()
  rmSync(home, { recursive: true, force: true })
}
