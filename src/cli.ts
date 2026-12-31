#!/usr/bin/env node
import { isolate, dir, configuration } from './home.js'
import { existsSync, symlinkSync, writeFileSync, readFileSync } from 'node:fs'
import { join, relative, dirname } from 'node:path'
import { release } from 'node:os'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

import { configureNetwork } from './network.js'

isolate()
configureNetwork()
const cfg = configuration()
let args = process.argv.slice(2)
const webCli = args[0] === 'web' ? await import('./web-cli.js') : undefined
const web = webCli?.webArgs(args.slice(1))
if (webCli && web && !webCli.guardWeb(Number(web.port))) process.exit(1)
if (args[0] === 'update' || args[0] === 'self-update') {
  const { updatePi, updateTarget } = await import('./update.js')
  try {
    const target = updateTarget(args)
    if (target) {
      updatePi(process.env.PI_PACKAGE_DIR!, target)
      if (!target.all) process.exit(0)
      args = ['update', '--extensions', ...args.slice(1).filter((x) => !['--all', '--force'].includes(x))]
    }
    if (args.includes('--help') || args.includes('-h'))
      console.log('lmtp update --check    Check upstream pi without installing')
  } catch (e) {
    console.error('lmtp update failed. ' + (e instanceof Error ? e.message : String(e)))
    process.exit(1)
  }
}
for (const [i, arg] of args.entries()) {
  if (['--session', '--fork'].includes(arg) && /[/\\]|\.jsonl$/.test(args[i + 1] || ''))
    throw Error('Use an lmtp session ID instead of an external file')
}
if (args.some((a) => /^--(agent-dir|session-dir|api-key)(=|$)/.test(a)))
  throw Error('Use LMTP_HOME and lmtp authentication instead')
// Supply pi with its own assets but resolve its project discovery under LMTP_HOME.
const dist = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')))
const id = createHash('sha256')
  .update(process.cwd() + dist)
  .digest('hex')
const runtime = dir('runtime', id)
const projectId = createHash('sha256').update(process.cwd()).digest('hex')
const manifest = JSON.parse(readFileSync(join(dist, '..', 'package.json'), 'utf8'))
const pkg = join(runtime, 'package.json')
const data = JSON.stringify({
  name: manifest.name,
  version: manifest.version,
  piConfig: { name: 'lmtp', configDir: relative(process.cwd(), dir('projects', projectId)) },
})
if (!existsSync(pkg) || readFileSync(pkg, 'utf8') !== data) writeFileSync(pkg, data)
for (const name of ['dist', 'docs', 'examples', 'README.md', 'CHANGELOG.md']) {
  const source = join(dist, '..', name)
  try {
    symlinkSync(source, join(runtime, name))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
  }
}
process.env.PI_PACKAGE_DIR = runtime
const { main, SettingsManager } = await import('@earendil-works/pi-coding-agent')
// Older launchers stamped the wrapper version into pi's changelog cursor.
let showStartup = true
if (process.stdin.isTTY && process.stdout.isTTY) {
  if (/microsoft|wsl/i.test(release())) {
    const { useWslTerminalColors } = await import('./terminal.js')
    useWslTerminalColors()
  }
  const settings = SettingsManager.create(process.cwd(), dir('agent'))
  showStartup = args.includes('--verbose') || !settings.getQuietStartup()
  if (settings.getLastChangelogVersion() === '0.1.0') {
    settings.setLastChangelogVersion(manifest.version)
    await settings.flush()
  }
}
const { plugins } = await import('./plugins.js')
const factories = web ? [] : await plugins(cfg, showStartup)
const agentSkills = dir('agent', 'skills')
const flags = ['--no-context-files', '--no-skills', '--skill', agentSkills]
const skillDirs = new Set([agentSkills])
const addSkills = (...paths: string[]) => {
  for (const path of paths) {
    if (skillDirs.has(path)) continue
    skillDirs.add(path)
    flags.push('--skill', path)
  }
}
if (cfg.pstack || cfg.skillCreator || cfg.teamKit) {
  const { bundle, workspace, skillPaths } = await import('./pstack.js')
  const state = workspace(process.cwd())
  process.env.LMTP_WORKSPACE = state
  if (cfg.teamKit) process.env.LMTP_TEAM_KIT = (await import('../extensions/team-kit.js')).kit
  if (cfg.pstack) {
    process.env.LMTP_PSTACK_BUNDLE = bundle
    process.env.LMTP_PSTACK = state
  }
  if (cfg.pstack || cfg.skillCreator) addSkills(join(state, 'skills'))
  if (cfg.pstack) addSkills(...skillPaths())
}
const command = ['install', 'remove', 'update', 'list', 'config', 'self-update'].includes(args[0])
const report = console.error
if (
  cfg.compaction === 'billion' &&
  process.stdin.isTTY &&
  process.stdout.isTTY &&
  process.stderr.isTTY &&
  !command &&
  !args.some((arg) => ['-p', '--print', '--mode'].includes(arg))
) {
  const { routeBiliDiagnostics } = await import('./terminal.js')
  console.error = routeBiliDiagnostics(join(dir('bili'), 'diagnostics.log'), report)
}
try {
  if (webCli && web) await webCli.launch(web)
  else await main(command ? args : [...flags, ...args], { extensionFactories: factories })
} finally {
  console.error = report
}
