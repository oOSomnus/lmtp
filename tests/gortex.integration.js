import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
const home = mkdtempSync(join(tmpdir(), 'lmtp-gx-'))
const cwd = process.cwd()
process.env.LMTP_HOME = home
const { isolate } = await import('../dist/src/home.js')
isolate()
const { connect, graphInfo } = await import('../dist/extensions/gortex.js')
const path = join(home, 'fixture')
mkdirSync(path)
const bin = join(home, 'bin', 'gortex-v0.64.14')
if (process.argv[2]) {
  mkdirSync(join(home, 'bin'))
  copyFileSync(resolve(process.argv[2]), bin)
}
process.chdir(path)
const git = (...args) => execFileSync('git', args, { stdio: 'ignore' })
git('init', '-q')
writeFileSync('example.ts', 'export function testLookup() {return 42}')
git('add', 'example.ts')
git('-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'test')
try {
  const first = await connect(path)
  await first.close()
  assert.match(await graphInfo(path, true), /fixture/)
  const client = await connect(path)
  try {
    const out = await client.callTool({ name: 'search_symbols', arguments: { query: 'testLookup' } })
    assert.match(JSON.stringify(out.content), /example\.ts::testLookup/)
    assert.deepEqual(readdirSync(path).sort(), ['.git', 'example.ts'])
  } finally {
    await client.close()
  }
} finally {
  process.chdir(cwd)
  const gx = join(home, 'gortex')
  execFileSync(bin, ['daemon', 'stop'], {
    cwd: gx,
    env: {
      PATH: process.env.PATH,
      HOME: gx,
      XDG_RUNTIME_DIR: join(home, 'runtime'),
      XDG_CACHE_HOME: join(gx, 'cache'),
      XDG_CONFIG_HOME: join(gx, 'config'),
      XDG_DATA_HOME: join(gx, 'data'),
    },
    stdio: 'inherit',
  })
  rmSync(home, { recursive: true, force: true })
}
