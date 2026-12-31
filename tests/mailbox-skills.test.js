import './isolate.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'lmtp-mailbox-skills-'))
process.once('exit', () => rmSync(root, { recursive: true, force: true }))
const lmtpHome = join(root, 'lmtp')
mkdirSync(lmtpHome, { recursive: true })
process.env.LMTP_HOME = lmtpHome

const repo = join(root, 'repo')
mkdirSync(repo, { recursive: true })
execFileSync('git', ['init', '-q'], { cwd: repo })
execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo })
execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo })
writeFileSync(join(repo, 'README.md'), 'test project\n')
execFileSync('git', ['add', '.'], { cwd: repo })
execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repo })

const pstack = await import('../dist/src/pstack.js')
const { workspace } = pstack
const {
  buildOperatorInput,
  catalogFromSkills,
  expandSkillReferences,
  loadSkillCatalog,
  validateSkillReferences,
} = await import('../dist/src/skill-references.js')
const { Boards } = await import('../dist/src/boards.js')
const { DefaultResourceLoader } = await import('@earendil-works/pi-coding-agent')

function writeSkill(directory, name, body) {
  const folder = join(directory, name)
  mkdirSync(folder, { recursive: true })
  const filePath = join(folder, 'SKILL.md')
  writeFileSync(
    filePath,
    `---\nname: ${name}\ndescription: ${name} test skill\n---\n\n${body}\n`,
  )
  return filePath
}

const globalSkills = join(lmtpHome, 'agent', 'skills')
const demoPath = writeSkill(globalSkills, 'demo-global', '# Demo instructions\n\nFollow the demo steps.')
const otherPath = writeSkill(globalSkills, 'other-global', '# Other instructions\n\nFollow the other steps.')
const wsSkills = join(workspace(repo), 'skills')
const wsPath = writeSkill(wsSkills, 'ws-skill', '# Workspace instructions\n\nUse workspace steps.')
const bundleSkillPath = writeSkill(join(pstack.bundle, 'skills'), 'bundle-skill', '# Bundle instructions\n\nUse bundle steps.')

const catalog = loadSkillCatalog(repo)

test('skill catalog loads global, workspace, pstack paths and bundled command names', () => {
  assert.equal(catalog.get('demo-global')?.filePath, demoPath)
  assert.equal(catalog.get('other-global')?.filePath, otherPath)
  assert.equal(catalog.get('ws-skill')?.filePath, wsPath)
  assert.equal(catalog.get('bundle-skill')?.filePath, bundleSkillPath)
  assert.ok(catalog.has('tdd'), 'pstack command names are recognized before bundle install')
})

test('explicit references at start and inline expand deterministically and dedupe', () => {
  const leading = expandSkillReferences('/skill:demo-global do the work', catalog)
  assert.deepEqual(leading.skills, ['demo-global'])
  assert.deepEqual(leading.missing, [])
  assert.ok(leading.text.startsWith(`<skill name="demo-global" location="${demoPath}">`))
  assert.ok(leading.text.includes(`References are relative to ${dirname(demoPath)}.`))
  assert.ok(leading.text.includes('# Demo instructions'))
  assert.ok(leading.text.includes('Follow the demo steps.'))
  assert.ok(!leading.text.includes('description: demo-global test skill'))
  assert.ok(leading.text.endsWith('\n\ndo the work'))
  assert.ok(!leading.text.includes('/skill:demo-global'))

  const inline = expandSkillReferences(
    'First /skill:demo-global then /skill:other-global and /skill:demo-global again.',
    catalog,
  )
  assert.deepEqual(inline.skills, ['demo-global', 'other-global'])
  assert.deepEqual(inline.missing, [])
  assert.equal((inline.text.match(/<skill /g) || []).length, 2)
  assert.ok(inline.text.indexOf('name="demo-global"') < inline.text.indexOf('name="other-global"'))
  assert.ok(inline.text.includes('Follow the demo steps.'))
  assert.ok(inline.text.includes('Follow the other steps.'))
  assert.ok(inline.text.endsWith('\n\nFirst then and again.'))
  assert.ok(!inline.text.includes('/skill:'))
})

test('leading bare /name expands only when it resolves to an available skill', () => {
  const known = expandSkillReferences('/demo-global run tests', catalog)
  assert.deepEqual(known.skills, ['demo-global'])
  assert.deepEqual(known.missing, [])
  assert.ok(known.text.startsWith(`<skill name="demo-global" location="${demoPath}">`))
  assert.ok(known.text.endsWith('\n\nrun tests'))
  assert.ok(!known.text.includes('/demo-global run tests'))

  const unknown = expandSkillReferences('/not-a-skill run tests', catalog)
  assert.deepEqual(unknown.skills, [])
  assert.deepEqual(unknown.missing, [])
  assert.equal(unknown.text, '/not-a-skill run tests')

  const combined = expandSkillReferences('/demo-global /skill:demo-global refine args', catalog)
  assert.deepEqual(combined.skills, ['demo-global'])
  assert.deepEqual(combined.missing, [])
  assert.equal((combined.text.match(/<skill /g) || []).length, 1)
  assert.ok(combined.text.endsWith('\n\nrefine args'))
  assert.ok(!combined.text.includes('/skill:'))
})

test('missing explicit references are reported and removed from remaining text', () => {
  const result = expandSkillReferences('Please /skill:no-such-skill and /skill:other-missing', catalog)
  assert.deepEqual(result.skills, [])
  assert.deepEqual(result.missing, ['no-such-skill', 'other-missing'])
  assert.equal(result.text, 'Please and')

  const uninstalled = expandSkillReferences('/skill:tdd go', catalog)
  assert.deepEqual(uninstalled.skills, [])
  assert.deepEqual(uninstalled.missing, ['tdd'])
  assert.equal(uninstalled.text, 'go')
})

test('validateSkillReferences rejects unknown explicit refs and ignores bare unknown names', () => {
  assert.doesNotThrow(() => validateSkillReferences('/not-a-skill hello', catalog))
  assert.doesNotThrow(() => validateSkillReferences('/skill:demo-global hello', catalog))
  assert.doesNotThrow(() => validateSkillReferences('/skill:tdd hello', catalog))
  assert.throws(() => validateSkillReferences('hello /skill:not-real', catalog), /Unknown skill: not-real/)
})

test('Boards.send validates before creating a job and keeps stored prompts raw', () => {
  const boards = new Boards(repo, () => true)
  try {
    assert.throws(() => boards.send('/skill:not-real please', repo), /Unknown skill: not-real/)
    assert.equal(boards.jobs(true).length, 0)

    const literal = boards.send('/not-real literal text', repo)
    assert.equal(literal.prompt, '/not-real literal text')

    const global = boards.send('/skill:demo-global do it', repo)
    assert.equal(global.prompt, '/skill:demo-global do it')
    assert.equal(boards.get(global.id).prompt, '/skill:demo-global do it')

    const workspaceJob = boards.send('/skill:ws-skill ship', repo)
    assert.equal(workspaceJob.prompt, '/skill:ws-skill ship')

    const bundleJob = boards.send('/skill:tdd plan', repo)
    assert.equal(bundleJob.prompt, '/skill:tdd plan')
  } finally {
    boards.close()
  }
})

test('Boards.reply validates before mutating revision or mail and stores raw body', () => {
  const boards = new Boards(repo, () => true)
  try {
    const job = boards.send('initial task', repo)
    const beforeMail = boards.mail(job.id).length
    assert.throws(
      () => boards.reply(job.id, '/skill:not-real refine', job.revision),
      /Unknown skill: not-real/,
    )
    assert.equal(boards.get(job.id).revision, 0)
    assert.equal(boards.mail(job.id).length, beforeMail)

    boards.reply(job.id, '/skill:demo-global refine this', 0)
    assert.equal(boards.get(job.id).revision, 1)
    assert.equal(boards.mail(job.id).length, beforeMail + 1)
    assert.equal(boards.mail(job.id)[0].body, '/skill:demo-global refine this')
    assert.equal(boards.mail(job.id)[0].kind, 'Reply')
  } finally {
    boards.close()
  }
})

test('operator prompt builder expands task and Reply refs while leaving other mail raw', () => {
  const input = buildOperatorInput(
    '/skill:demo-global ship it',
    [
      { kind: 'Reply', body: '/skill:other-global polish' },
      { kind: 'Delivery', body: 'keep /skill:not-real literal' },
      { kind: 'Reply', body: '/skill:demo-global again' },
    ],
    catalog,
  )
  assert.ok(input.startsWith(`Request: <skill name="demo-global" location="${demoPath}">`))
  assert.ok(input.includes('Follow the demo steps.'))
  assert.ok(input.includes('Follow the other steps.'))
  assert.ok(input.includes('ship it'))
  assert.ok(input.includes('polish'))
  assert.ok(input.includes('again'))
  assert.ok(input.includes('keep /skill:not-real literal'))
  assert.equal((input.match(/<skill /g) || []).length, 3)
  assert.ok(!input.includes('/skill:demo-global'))
  assert.ok(!input.includes('/skill:other-global'))

  assert.throws(
    () => buildOperatorInput('/skill:not-real ship', [], catalog),
    /Unknown skill: not-real/,
  )
  assert.throws(
    () => buildOperatorInput('ship', [{ kind: 'Reply', body: '/skill:not-real reply' }], catalog),
    /Unknown skill: not-real/,
  )
})

test('DefaultResourceLoader loads the same global, workspace, and pstack skill paths', async () => {
  const loader = new DefaultResourceLoader({
    cwd: repo,
    agentDir: join(lmtpHome, 'agent'),
    noExtensions: true,
    noContextFiles: true,
    noSkills: true,
    additionalSkillPaths: [
      join(lmtpHome, 'agent', 'skills'),
      join(workspace(repo), 'skills'),
      ...pstack.skillPaths(),
    ],
  })
  await loader.reload()
  const loaderCatalog = catalogFromSkills(loader.getSkills().skills)
  assert.ok(loaderCatalog.has('demo-global'))
  assert.ok(loaderCatalog.has('ws-skill'))
  assert.ok(loaderCatalog.has('bundle-skill'))
  const expanded = expandSkillReferences('/skill:bundle-skill go', loaderCatalog)
  assert.deepEqual(expanded.skills, ['bundle-skill'])
  assert.ok(expanded.text.includes('Use bundle steps.'))
})

test('mailbox references the active bundled Poteto guide without duplicating it', () => {
  const path = writeSkill(join(pstack.bundle, 'skills'), 'poteto-mode', 'Large operator manual')
  const text = buildOperatorInput('/poteto-mode 查找原因', [], loadSkillCatalog(repo))
  assert.ok(text.includes(path))
  assert.ok(text.includes('查找原因'))
  assert.doesNotMatch(text, /Large operator manual/)
})

test('workflow hints reflect the target checkout and expose only check names', async () => {
  const { repositoryProfile } = await import('../dist/src/repository-profile.js')
  const target = mkdtempSync(join(root, 'profile-'))
  mkdirSync(join(target, '.github/workflows'), { recursive: true })
  const manifest = join(target, 'package.json')
  writeFileSync(manifest, JSON.stringify({
    scripts: { 'test:web': 'secret command', deploy: 'secret', 'test:inject\ntext': 'secret' },
  }))
  const hints = repositoryProfile(target)
  assert.match(hints, /\.github\/workflows/)
  assert.match(hints, /test:web/)
  assert.doesNotMatch(hints, /secret|deploy|inject/)
  writeFileSync(manifest, '{')
  assert.match(repositoryProfile(target), /package.json/)
  assert.doesNotMatch(repositoryProfile(repo), /test:web/)
})

test('operator reminders require both silence and elapsed time and reset on visible text', async (t) => {
  const { progressDue } = await import('../dist/extensions/operator.js')
  let now = 0
  t.mock.method(Date, 'now', () => now)
  const due = progressDue()
  for (let i = 0; i < 30; i++) assert.equal(due('tool'), false)
  now = 120_000
  assert.equal(due('tool'), true)
  now += 120_000
  for (let i = 0; i < 23; i++) assert.equal(due('tool'), false)
  due('visible')
  now += 120_000
  for (let i = 0; i < 23; i++) assert.equal(due('tool'), false)
  assert.equal(due('tool'), true)
})
