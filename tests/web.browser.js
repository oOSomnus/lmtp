import { Worker } from 'node:worker_threads'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { chromium } from '../web/node_modules/playwright/index.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { createServer } from 'node:net'
const tmp = mkdtempSync(join(tmpdir(), 'lmtp-browser-'))
const project = join(tmp, 'project'),
  home = join(tmp, 'home')
mkdirSync(home)
const provider = new Worker(new URL('./web-provider.js', import.meta.url), { workerData: home })
const [modelPort] = await once(provider, 'message')
provider.unref()
const models = JSON.parse(readFileSync('tests/models.json', 'utf8'))
models.providers.mock.baseUrl = 'http://127.0.0.1:' + modelPort + '/v1'
mkdirSync(join(home, 'agent'))
writeFileSync(join(home, 'agent/models.json'), JSON.stringify(models))
execFileSync('git', ['init', '-q', '-b', 'main', project])
writeFileSync(join(home, 'config.json'), JSON.stringify({ compaction: 'pi', pstack: false }))
const socket = createServer()
await new Promise((resolve) => socket.listen(0, '127.0.0.1', resolve))
const port = socket.address().port
await new Promise((resolve) => socket.close(resolve))
const child = spawn(
  process.execPath,
  [
    resolve(process.env.LMTP_TEST_CLI || 'dist/src/cli.js'),
    'web',
    '--no-open',
    '--port',
    String(port),
    '--project',
    project,
  ],
  { env: { ...process.env, LMTP_HOME: home }, stdio: ['ignore', 'pipe', 'inherit'] },
)
let output = '',
  browser,
  page
child.stdout.on('data', (d) => (output += d))
const url = 'http://127.0.0.1:' + port
try {
  for (let n = 0; n < 150 && !output.includes('Ready') && child.exitCode === null; n++) await wait(200)
  const password = output.match(/Local password: (\S+)/)?.[1]
  assert.ok(password && output.includes('Ready'), output.replace(password, '***'))
  assert.ok(!(await fetch(url + '/api/v1/lmtp', { method: 'POST', redirect: 'manual' })).ok)
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1300, height: 800 } })
  page.setDefaultTimeout(12000)
  page.on('pageerror', (err) => console.error(err.message))
  await page.goto(url + '/?cwd=' + encodeURIComponent(project))
  await page.locator('#web-login-password').fill(password)
  await page.locator('#web-login-password').press('Enter')
  await page.waitForSelector('.lm-rail')
  await page.waitForTimeout(1800)
  const rail = page.locator('.lm-rail button')
  await rail.nth(2).click()
  const pane = page.locator('dialog.lm')
  await pane.locator('textarea').fill('Browser task')
  await pane.locator('.lm-primary').click()
  await pane.getByText(/task-1.*Browser task/).waitFor()
  await pane.locator('nav button').nth(0).click()
  await pane.locator('textarea').fill('Local board test')
  await pane.locator('.lm-primary').click()
  await pane.locator('.lm-card').first().waitFor()
  if (process.env.LMTP_SCREENSHOT) await page.screenshot({ path: '/tmp/lmtp-board.png' })
  await pane.locator('nav button').nth(5).click()
  await pane
    .locator('pre')
    .filter({ hasText: /memory|Hindsight/i })
    .waitFor()
  await page.keyboard.press('Escape')
  if (process.env.LMTP_SCREENSHOT) await page.screenshot({ path: '/tmp/lmtp-main.png' })
  await rail.nth(1).click()
  await pane.locator('select[name=role]').waitFor()
  await pane.locator('nav button').nth(4).click()
  await pane.locator('textarea').fill('1h Local check')
  await pane.locator('.lm-primary').click()
  await pane.getByText(/1h.*Local check/).waitFor()
  await pane.locator('nav button').nth(6).click()
  await pane.getByText('main', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.reload()
  await page.waitForSelector('.lm-rail')
  await page.waitForTimeout(1500)
  await page.setViewportSize({ width: 390, height: 844 })
  await rail.first().click()
  await pane.getByText('Local board test', { exact: true }).waitFor()
  await pane.locator('nav button').last().click()
  await pane.locator('input[type=checkbox]').first().waitFor()
  if (process.env.LMTP_SCREENSHOT) await page.screenshot({ path: '/tmp/lmtp-mobile.png' })
  const other = join(tmp, 'second')
  execFileSync('git', ['init', '-q', '-b', 'main', other])
  await page.goto(url + '/?cwd=' + encodeURIComponent(other))
  await page.waitForSelector('.lm-rail')
  await page.waitForTimeout(1500)
  await rail.first().click()
  await pane.locator('.lm-board').waitFor()
  assert.equal(await pane.locator('.lm-card').count(), 0)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForTimeout(200)
  if (process.env.LMTP_SCREENSHOT) await page.screenshot({ path: '/tmp/lmtp-dark.png' })
  await page.keyboard.press('Escape')
  const api = async (path, body) =>
    page.evaluate(
      async ({ path, body }) => {
        const res = await fetch(path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        if (!res.ok) throw Error(await res.text())
        return res.json()
      },
      { path, body },
    )
  const { sessionId } = await api('/api/agent/new', {
    cwd: other,
    type: 'prompt',
    message: 'ask-probe',
    provider: 'mock',
    modelId: 'test',
  })
  const extension = async (name, input = {}) =>
    (await api('/api/v1/lmtp', { session: sessionId, name, ...input })).data
  await assertEventually(async () => (await extension('questions')).length === 1, 'question delivery')
  await extension('questions', {
    action: 'answer',
    id: 'q-1',
    answers: [{ selected: ['SQLite'] }, { selected: ['A', 'B'] }, { selected: [], custom: 'Local' }],
  })
  await assertEventually(
    async () => (await extension('agents')).tasks.some((task) => task.title === 'independent work'),
    'task created by model',
  )
  await extension('agents', { action: 'spawn', role: 'reviewer', text: 'Browser reviewer' })
  await assertEventually(
    async () =>
      (await extension('agents')).agents.some((a) => a.status === 'done' && a.output === 'child done'),
    'subagent completion',
  )
  console.log('WebUI smoke test passed')
} catch (err) {
  if (page) console.error((await page.locator('body').innerText()).slice(0, 850))
  throw err
} finally {
  await provider.terminate()
  await browser?.close()
  if (child.exitCode === null) {
    child.kill()
    await Promise.race([new Promise((r) => child.once('exit', r)), wait(2500)])
  }
  rmSync(tmp, { recursive: true, force: true })
}

async function assertEventually(check, label) {
  for (let i = 0; i < 80; i++) {
    if (await check()) return
    await wait(200)
  }
  throw Error('Timed out waiting for ' + label)
}
