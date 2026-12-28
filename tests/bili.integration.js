import { createServer } from 'node:http'
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'
const home = mkdtempSync(join(tmpdir(), 'lmtp-bili-'))
const server = createServer(async (req, res) => {
  let raw = ''
  for await (const part of req) raw += part
  const body = JSON.parse(raw)
  const names = body.tools?.map((t) => t.function?.name)
  writeFileSync(join(home, 'tools'), JSON.stringify(names || []))
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const entry of [
    { delta: { role: 'assistant', content: 'ok' }, finish_reason: null },
    { delta: {}, finish_reason: 'stop' },
  ]) {
    res.write(
      'data: ' +
        JSON.stringify({
          id: 'chatcmpl-test',
          model: 'test',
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
  mkdirSync(join(home, 'agent'))
  writeFileSync(join(home, 'agent/models.json'), JSON.stringify(models))
  writeFileSync(join(home, 'config.json'), '{"compaction":"billion"}')
  const proc = spawn(process.execPath, ['dist/src/cli.js', '--model', 'mock/test', '-p', 'hello'], {
    env: { PATH: process.env.PATH, HOME: home, LMTP_HOME: home, NO_PROXY: '127.0.0.1' },
    stdio: 'inherit',
    timeout: 30000,
  })
  const [exit] = await once(proc, 'exit')
  assert.equal(exit, 0)
  assert.ok(existsSync(join(home, 'bili/sessions/index.db')))
  const tools = JSON.parse(readFileSync(join(home, 'tools'), 'utf8'))
  console.log(tools)
  assert.ok(tools.includes('spawn_agent') && !tools.includes('acp_delegate'))
} finally {
  server.close()
  rmSync(home, { recursive: true, force: true })
}
