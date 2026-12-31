import { Worker } from 'node:worker_threads'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { chromium } from '../web/node_modules/playwright/index.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn, spawnSync, execFileSync } from 'node:child_process'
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
models.providers.mock.models[0].reasoning = true
models.providers.mock.baseUrl = 'http://127.0.0.1:' + modelPort + '/v1'
mkdirSync(join(home, 'agent'))
writeFileSync(join(home, 'agent/models.json'), JSON.stringify(models))
execFileSync('git', ['init', '-q', '-b', 'main', project])
writeFileSync(join(home, 'config.json'), JSON.stringify({ compaction: 'pi', pstack: false }))
process.env.LMTP_HOME = home
const { workspace } = await import('../dist/src/pstack.js')
function addSkill(name) {
  const folder = join(workspace(project), 'skills', name)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'SKILL.md'), `---\nname: ${name}\ndescription: Browser fixture\n---\nCheck this.`)
}
addSkill('project-check')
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
  const duplicate = () => spawnSync(process.execPath, [
    resolve(process.env.LMTP_TEST_CLI || 'dist/src/cli.js'),
    'web', '--no-open', '--port', '0' + port, '--project', project,
  ], { env: { ...process.env, LMTP_HOME: home }, encoding: 'utf8', timeout: 10000 })
  const second = duplicate()
  assert.equal(second.status, 1)
  assert.match(second.stderr, /already owns port/)
  assert.doesNotMatch(second.stdout, /Local password/)
  if (process.platform === 'linux') {
    child.kill('SIGSTOP')
    try {
      assert.match(duplicate().stderr, /suspended.*jobs -l/)
    } finally {
      child.kill('SIGCONT')
    }
  }
  assert.ok(!(await fetch(url + '/api/v1/lmtp', { method: 'POST', redirect: 'manual' })).ok)
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1300, height: 800 } })
  page.setDefaultTimeout(12000)
  page.on('pageerror', (err) => console.error(err.message))
  await page.goto(url + '/?cwd=' + encodeURIComponent(project))
  await page.locator('#web-login-password').fill(password)
  await page.locator('#web-login-password').press('Enter')
  await page.waitForSelector('.lm-rail', { state: 'attached' })
  await page.waitForTimeout(1800)
  const effort = page.getByRole('button', { name: '更改推理级别' })
  await effort.click()
  await page.getByRole('option', { name: /^high/ }).click()
  await assertEventually(async () => (await effort.innerText()).includes('high'), 'change effort')
  await page.setViewportSize({ width: 320, height: 540 })
  await wait(350)
  await effort.click()
  const menu = page.getByRole('option', { name: /^high/ }).locator('xpath=ancestor::*[contains(@class,"motion-open-up")][1]')
  await menu.waitFor()
  await assertEventually(async () => menu.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight
  }), 'reasoning menu fits mobile viewport')
  await effort.click()
  await page.setViewportSize({ width: 1300, height: 800 })
  await wait(350)
  const lightPalettes = await page.evaluate(() => {
    const root = document.documentElement
    const original = root.dataset.theme
    try {
      return ['light', 'mist', 'lilac', 'sand', 'rose', 'contrast-light'].map((theme) => {
        root.dataset.theme = theme
        return getComputedStyle(document.querySelector('#session-sidebar')).backgroundColor
      })
    } finally {
      root.dataset.theme = original
    }
  })
  assert.equal(
    new Set(lightPalettes).size,
    lightPalettes.length,
    'Light themes must render distinct sidebar colours',
  )
  const navigate = async (destination) => {
    if (!(await page.locator('#session-sidebar').evaluate((el) => el.classList.contains('sidebar-open')))) {
      if (await page.locator('dialog.lm[open]').count())
        await page.locator('dialog.lm header button').first().click()
      else await page.locator('[data-toggle-sidebar]').click()
    }
    const nav = page.locator('.lm-rail')
    if (destination === 'board' || destination === 'chat') {
      await nav.locator('[data-workspace="' + destination + '"]').click()
    } else {
      await nav.locator('summary').click()
      await nav.locator('[data-tool="' + destination + '"]').click()
    }
  }
  await navigate('tasks')
  const pane = page.locator('dialog.lm')
  await pane.locator('textarea').fill('Browser task')
  await pane.locator('.lm-primary').click()
  await pane.getByText(/task-1.*Browser task/).waitFor()
  await navigate('board')
  await page.locator('.lm-new-job').click()
  assert.equal(await pane.locator('[name=title]').count(), 0)
  const picker = pane.getByLabel('Skill reference')
  await picker.selectOption('project-check')
  assert.equal(await pane.locator('textarea').inputValue(), '/skill:project-check ')
  const original = 'Local board test\n\nOriginal message'
  await pane.locator('textarea').fill(original)
  assert.equal(await pane.locator('.lm-mailbox').count(), 0)
  if (process.env.LMTP_SCREENSHOT) await page.screenshot({ path: '/tmp/lmtp-compose.png' })
  await pane.locator('.lm-primary').click()
  await pane.locator('.lm-run').waitFor()
  await page.setViewportSize({ width: 1705, height: 902 })
  await pane.locator('.lm-split aside').waitFor()
  await pane.locator('.lm-letter').filter({ hasText: 'Assistance' }).waitFor()
  assert.equal(await pane.locator('.lm-run h2').innerText(), 'Local board test')
  assert.equal(await pane.locator('.lm-letter .lm-prose').first().textContent(), original)
  const layout = await pane.evaluate((panel) => {
    const box = (selector) => panel.querySelector(selector).getBoundingClientRect()
    return {
      modal: panel.matches(':modal'),
      right: panel.getBoundingClientRect().right,
      left: panel.getBoundingClientRect().left,
      feed: box('.lm-feed').height,
      bottom: box('.lm-run .lm-reply').bottom,
      sidebar: box('.lm-split aside').bottom,
    }
  })
  assert.ok(
    !layout.modal &&
      Math.abs(layout.left - (await page.locator('#session-sidebar').evaluate((el) => el.offsetWidth))) <
        10 &&
      layout.right === 1705,
    JSON.stringify(layout),
  )
  assert.ok(layout.feed > 300 && Math.abs(layout.bottom - layout.sidebar) < 4, JSON.stringify(layout))
  await assertEventually(
    async () =>
      await page
        .locator('[data-folder=inbox]')
        .innerText()
        .then((s) => s.endsWith('0')),
    'open thread read receipt',
  )
  if (process.env.LMTP_SCREENSHOT) await page.screenshot({ path: '/tmp/lmtp-board.png' })
  addSkill('reply-check')
  await pane.locator('.lm-reply').click()
  await picker.selectOption('reply-check')
  assert.equal(await pane.locator('.lm-run textarea').inputValue(), '/skill:reply-check ')
  await pane.locator('.lm-write-title button').click()
  await navigate('memory')
  await pane.locator('.lm-memory').waitFor()
  await pane.getByText(/Hindsight/).first().waitFor()
  await page.keyboard.press('Escape')
  if (process.env.LMTP_SCREENSHOT) await page.screenshot({ path: '/tmp/lmtp-main.png' })
  await navigate('agents')
  await pane.locator('select[name=role]').waitFor()
  await navigate('loops')
  await pane.locator('textarea').fill('1h Local check')
  await pane.locator('.lm-primary').click()
  await pane.getByText(/1h.*Local check/).waitFor()
  await navigate('git')
  await pane.getByText('main', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.reload()
  await page.waitForSelector('.lm-rail', { state: 'attached' })
  await page.waitForTimeout(1500)
  await page.setViewportSize({ width: 900, height: 900 })
  await navigate('board')
  await pane.locator('.lm-board-shell > .lm-mailbox').waitFor()
  if (process.env.LMTP_SCREENSHOT) await page.screenshot({ path: '/tmp/lmtp-tablet.png' })
  await navigate('chat')
  await pane.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 390, height: 844 })
  await navigate('board')
  await pane.getByText('Local board test', { exact: true }).waitFor()
  await navigate('settings')
  await pane.locator('input[type=checkbox]').first().waitFor()
  if (process.env.LMTP_SCREENSHOT) await page.screenshot({ path: '/tmp/lmtp-mobile.png' })
  await page.keyboard.press('Escape')
  await navigate('chat')
  await effort.click()
  await page.getByRole('option', { name: /^low/ }).click()
  await assertEventually(async () => (await effort.innerText()).includes('low'), 'change mobile effort')
  assert.ok(
    await effort.evaluate((el) => {
      const controls = el.closest('.chat-input-controls')
      return controls.scrollWidth <= controls.clientWidth && controls.clientHeight < 65
    }),
  )
  const composer = page.locator('.chat-input-textarea').first()
  await composer.fill('/memory')
  await page.locator('.chat-input-shell button[aria-label="发送"]').click()
  await page.locator('dialog.lm .lm-memory').waitFor()
  await page.keyboard.press('Escape')
  const other = join(tmp, 'second')
  execFileSync('git', ['init', '-q', '-b', 'main', other])
  await page.goto(url + '/?cwd=' + encodeURIComponent(other))
  await page.waitForSelector('.lm-rail', { state: 'attached' })
  await page.waitForTimeout(1500)
  await navigate('board')
  await pane.locator('.lm-board-shell > .lm-mailbox').waitFor()
  assert.equal(await pane.locator('.lm-card').count(), 1)
  await page.locator('[data-folder=sent]').click()
  await pane.locator('.lm-thread .lm-preview').filter({ hasText: 'Original message' }).waitFor()
  await page.locator('.lm-new-job').click()
  await pane.locator('.lm-target').waitFor()
  const targetRequest = '**/api/v1/lmtp'
  const rejectTarget = async (route) => {
    const req = route.request()
    if (req.method() === 'POST' && req.postDataJSON()?.action === 'projects')
      return route.fulfill({ status: 400, json: { error: 'Project unavailable' } })
    await route.continue()
  }
  await page.route(targetRequest, rejectTarget)
  await pane.locator('textarea').fill('Keep pending draft')
  await pane.getByLabel('项目', { exact: true }).selectOption(project)
  await pane
    .getByText(/Project unavailable/)
    .first()
    .waitFor()
  assert.ok(await pane.locator('.lm-primary').isDisabled())
  assert.equal(await pane.locator('textarea').inputValue(), 'Keep pending draft')
  await page.unroute(targetRequest, rejectTarget)
  await pane.locator('[role=alert] button').click()
  await pane.locator('.lm-target').waitFor()
  await pane.locator('select[name=effort]').selectOption('high')
  await pane.locator('textarea').fill('Cross project')
  await pane.locator('.lm-primary').click()
  await pane.locator('.lm-run h2').filter({ hasText: 'Cross project' }).waitFor()
  assert.equal(await pane.locator('.lm-run span[title="' + project + '"]').innerText(), 'project')
  await pane.locator('.lm-letter').filter({ hasText: 'Assistance' }).waitFor()
  await pane.locator('.lm-reply').click()
  await pane.locator('.lm-run textarea').fill('Extra instruction')
  await pane.locator('.lm-run .lm-primary').click()
  await pane.locator('.lm-letter').filter({ hasText: 'Extra instruction' }).waitFor()
  await pane.locator('.lm-back').click()
  await pane.locator('.lm-preview').filter({ hasText: 'Extra instruction' }).waitFor()
  await pane.locator('.lm-board-shell > .lm-mailbox').waitFor()
  assert.equal(await pane.locator('.lm-card').count(), 2)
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
  const runtime = (await extension('agents')).runtime
  assert.ok(runtime.runs.some((run) => run.entry === 'chat'))
  assert.ok(runtime.runs.some((run) => run.entry === 'agent' && run.status === 'ended'))
  assert.ok(runtime.evidence.some((event) => event.name === 'task_create' && event.status === 'ok'))
  const board = await extension('board')
  const cross = board.jobs.find((j) => j.prompt === 'Cross project')
  assert.equal(cross.cwd, project)
  assert.equal(cross.effort, 'high')
  await assert.rejects(
    extension('board', { action: 'send', model: 'mock/test', text: 'invalid', effort: 'unknown' }),
    /Unsupported thinking level/,
  )
  assert.equal(board.jobs.length, 2)
  const { ProjectTrustStore } = await import('@earendil-works/pi-coding-agent')
  const trust = new ProjectTrustStore(join(home, 'agent'))
  trust.set(other, false)
  await assert.rejects(extension('board', { action: 'send', text: 'missing cwd' }), /project trust/)
  trust.set(other, true)
  trust.set(project, false)
  for (const action of ['reply', 'retry', 'supplement']) {
    await assert.rejects(
      extension('board', { action, cwd: other, id: cross.id, text: 'invalid', revision: cross.revision }),
      /project trust/,
    )
  }
  trust.set(project, true)
  await page.goto(url + '/?session=' + cross.sessionId)
  await pane.locator('.lm-run h2').filter({ hasText: 'Cross project' }).waitFor()
  await pane.locator('.lm-letter').filter({ hasText: 'Extra instruction' }).waitFor()
  await pane.locator('.lm-run').getByText('Failed', { exact: true }).first().waitFor()
  await page.setViewportSize({ width: 1705, height: 902 })
  await pane
    .locator('.workspace-job-list .lm-card-wrap')
    .filter({ hasText: 'Cross project' })
    .locator('.lm-card-action')
    .click()
  await pane.locator('.lm-board-shell > .lm-mailbox').waitFor()
  assert.equal(await pane.locator('.lm-card').count(), 1)
  assert.equal((await extension('board')).jobs.length, 1)
  assert.equal((await extension('board', { includeArchived: true })).jobs.length, 2)
  await page.locator('[data-folder=archive]').filter({ hasText: '1' }).click()
  const today = pane.locator('.lm-day button[aria-expanded]').first()
  await today.click()
  assert.equal(await pane.locator('.lm-card').count(), 0)
  await page.locator('[data-folder=inbox]').click()
  await pane.locator('.lm-board-shell > .lm-mailbox').waitFor()
  await page.locator('[data-folder=archive]').filter({ hasText: '1' }).click()
  assert.equal(await today.getAttribute('aria-expanded'), 'false')
  await today.click()
  await pane.locator('.lm-card').filter({ hasText: 'Cross project' }).click()
  await pane
    .locator('fieldset > .lm-row')
    .getByRole('button', { name: /^(恢复|Restore)$/ })
    .click()
  await page.locator('[data-folder=archive]').filter({ hasText: '0' }).waitFor()
  await page.locator('[data-folder=inbox]').click()
  await pane.locator('.lm-board-shell > .lm-mailbox').waitFor()
  assert.equal(await pane.locator('.lm-card').count(), 2)
  await page.locator('[data-folder=board]').click()
  await pane.locator('.lm-board').waitFor()
  const groups = await pane.locator('.lm-board section').evaluateAll((rows) =>
    rows.map((row) => row.getBoundingClientRect().toJSON()))
  assert.equal(groups.length, 5)
  assert.ok(groups.every((rect, i) => !i || rect.top >= groups[i - 1].bottom))
  if (process.env.LMTP_SCREENSHOT) await page.screenshot({ path: '/tmp/lmtp-stacked.png' })
  await pane
    .locator('.lm-board .lm-card-wrap')
    .filter({ hasText: 'Cross project' })
    .locator('.lm-card-action')
    .click()
  await page.locator('[data-folder=archive]').filter({ hasText: '1' }).waitFor()
  assert.equal(await pane.locator('.lm-board .lm-card').count(), 1)
  // Replay a long delivery, early report and crowded activity sidebar.
  await page.route(targetRequest, async (route) => {
    const req = route.request()
    if (req.method() !== 'POST' || req.postDataJSON()?.name !== 'board') return route.continue()
    const response = await route.fetch()
    const json = await response.json()
    const data = json.data
    if (req.postDataJSON().action === 'reports' && req.postDataJSON().before === 900001)
      json.data = [{ id: 900000, time: 1, kind: 'assistant', agent: 'Operator', body: 'Previous page' }]
    if (data?.mail?.length) {
      data.mail[0].body = '## Long delivery\n\n1. **Review** `code`\n\n' + 'evidence\n\n'.repeat(80) + 'End of mail'
      if (data.thread?.length) data.thread[0].body = data.mail[0].body
      data.mail.push({ ...data.mail[0], id: 900003, body: 'Older delivery', time: 1 })
      data.reports = Array.from({ length: 50 }, (_, i) => ({
        id: 900001 + i, time: 1, kind: 'assistant', agent: 'Operator', body: i ? 'Update ' + i : 'Early report',
      }))
      data.trace.push({ id: 900102, time: 2, kind: 'result', tool: 'read', body: 'Tool detail' })
      data.agents = Array.from({ length: 14 }, (_, i) => ({
        id: 'agent-' + i,
        role: 'researcher',
        status: 'running',
        started: Date.now() - 38000,
      }))
    }
    await route.fulfill({ response, json })
  })
  await page.locator('[data-folder=inbox]').click()
  const preview = pane.locator('.lm-preview').filter({ hasText: 'Long delivery' })
  await preview.waitFor()
  assert.ok(await preview.evaluate((el) => el.clientHeight < 30 && el.scrollWidth > el.clientWidth))
  assert.equal(await pane.locator('.lm-thread').count(), 1)
  await preview.click()
  await pane.locator('.lm-feed').getByText('Early report').waitFor()
  assert.equal(await pane.locator('.lm-feed details').count(), 0)
  await assertEventually(async () => pane.locator('.lm-feed').evaluate((el) =>
    Math.abs(el.lastElementChild.getBoundingClientRect().top - el.getBoundingClientRect().top) < 2,
  ), 'open long mail at its header')
  const feed = pane.locator('.lm-feed')
  const letter = feed.locator('.lm-letter').last()
  await letter.locator('h2').filter({ hasText: 'Long delivery' }).waitFor()
  await letter.locator('ol strong').filter({ hasText: 'Review' }).waitFor()
  await letter.locator('code').filter({ hasText: 'code' }).waitFor()
  await feed.evaluate((el) => { el.scrollTop = el.scrollHeight })
  await wait(3800)
  assert.ok(await feed.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 2), 'stay at end after poll')
  await feed.locator(':scope > button').click()
  await feed.getByText('Previous page').waitFor()
  assert.equal(await feed.locator(':scope > button').count(), 0)
  const agents = pane.locator('.lm-agent-row')
  await agents.first().waitFor()
  assert.ok(
    await agents.evaluateAll((rows) =>
      rows.every(
        (row) =>
          row.querySelector('.lm-track').getBoundingClientRect().bottom <= row.getBoundingClientRect().bottom,
      ),
    ),
  )
  await pane.locator('.lm-run .lm-tabs button').nth(1).click()
  await pane.locator('.lm-feed summary').filter({ hasText: 'Tool detail' }).waitFor()
  await page.locator('[data-folder=inbox]').click()
  await pane.locator('.lm-board-shell > .lm-mailbox').waitFor()
  await preview.click()
  await pane.locator('.lm-feed summary').filter({ hasText: 'Tool detail' }).waitFor()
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
