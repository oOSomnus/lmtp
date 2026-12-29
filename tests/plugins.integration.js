import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, cpSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'

const tmp = mkdtempSync(join(tmpdir(), 'lmtp-plugins-'))
const cwd = join(tmp, 'work')
mkdirSync(cwd)
const home = (process.env.LMTP_HOME = join(tmp, 'state'))
try {
  const { revision } = await import('../dist/src/resources.js')
  const { install, bundle, commands, workspace } = await import('../dist/src/pstack.js')
  const { installKit, kit, kitCommands } = await import('../dist/extensions/team-kit.js')
  if (process.argv[2]) {
    mkdirSync(join(home, 'plugins/cache'), { recursive: true })
    cpSync(process.argv[2], join(home, 'plugins/cache', revision + '.tar.gz'))
  }
  await Promise.all([install(), installKit()])
  for (const [base, index] of [
    [kit, kitCommands],
    [bundle, commands],
  ]) {
    assert.match(readFileSync(join(base, 'LICENSE'), 'utf8'), /MIT License/)
    for (const path of index.values()) assert.ok(readFileSync(join(base, path), 'utf8').trim())
  }
  const read = (p) => readFileSync(join(bundle, 'skills', p), 'utf8')
  assert.match(read('poteto-mode/playbooks/autonomous-run.md'), /loop_create/)
  assert.match(read('poteto-mode/playbooks/authoring-a-skill.md'), /save_skill/)
  assert.match(read('automate-me/SKILL.md'), /ask_user/)
  assert.match(read('swarm/SKILL.md'), /base_ref/)
  assert.match(read('arena/SKILL.md'), /list_roles/)
  assert.match(read('create-verification-skill/SKILL.md'), /\$LMTP_PSTACK\/skills/)
  assert.equal(readdirSync(join(bundle, 'skills/poteto-mode/playbooks')).length, 22)
  mkdirSync(join(home, 'agent'), { recursive: true })
  cpSync('tests/models.json', join(home, 'agent/models.json'))
  function send(input, config) {
    writeFileSync(join(home, 'config.json'), JSON.stringify({ compaction: 'pi', ...config }))
    writeFileSync(join(home, 'requests'), '')
    execFileSync(
      process.execPath,
      ['--import', resolve('tests/mock.js'), resolve('dist/src/cli.js'), '--model', 'mock/test', '-p', input],
      {
        cwd,
        env: { HOME: tmp, LMTP_HOME: home, PATH: process.env.PATH },
        timeout: 45000,
        stdio: ['ignore', 'pipe', 'inherit'],
      },
    )
    return readFileSync(join(home, 'requests'), 'utf8')
  }
  const active = send('/poteto-mode local verification', {})
  assert.match(active, /Call team_kit/)
  assert.match(active, /task_create/)
  const disabled = send('/poteto-mode unavailable', {
    askUser: false,
    loop: false,
    skillCreator: false,
    teamKit: false,
  })
  assert.match(disabled, /TeamKit unavailable/)
  assert.match(disabled, /Loop unavailable/)
  assert.match(disabled, /Skill Creator unavailable/)
  for (const name of kitCommands.keys()) {
    const log = send('/' + name + ' sample', { pstack: false })
    assert.match(log, /lmtp local execution/)
    assert.doesNotMatch(log, /lmtp adapter for pstack/)
  }
  const state = (process.env.LMTP_WORKSPACE = workspace(cwd))
  const { saveSkill } = await import('../dist/src/skills.js')
  const skill = saveSkill({
    name: 'sample-check',
    content: '---\nname: sample-check\ndescription: Local example\n---\nVerify sample locally.',
  })
  assert.ok(skill.path.startsWith(state + '/skills/'))
  assert.match(send('/skill:sample-check example', { pstack: false }), /Verify sample locally/)
  assert.deepEqual(readdirSync(cwd), [])
  console.log('Verified upstream skills, CLI expansion, switches, generated skill and empty checkout')
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
