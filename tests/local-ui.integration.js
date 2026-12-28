import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const root = mkdtempSync(join(tmpdir(), 'lmtp-browser-'))
const server = createServer((req, res) =>
  res.end('<!doctype html><title>Local Browser</title><button>Verify fixture</button>'),
)
try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      resolve(process.argv[3] || 'scripts/control-ui.mjs'),
      'http://127.0.0.1:' + server.address().port,
      process.argv[2] || 'chromium',
    ],
    { cwd: root, env: { ...process.env, LMTP_WORKSPACE: root }, timeout: 40000 },
  )
  const output = stdout.trim()
  assert.ok(output.startsWith(join(root, 'artifacts', 'ui') + '/'))
  assert.match(readFileSync(join(output, 'snapshot.json'), 'utf8'), /Verify fixture/)
  assert.equal(readFileSync(join(output, 'page.png')).readUInt32BE(), 0x89504e47)
  assert.ok(!existsSync(join(output, 'profile')))
  console.log('Verified local page, accessibility tree, PNG and profile cleanup')
} finally {
  server.close()
  rmSync(root, { recursive: true, force: true })
}
