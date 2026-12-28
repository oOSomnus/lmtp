import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dir } from './home.js'

const agent = '@earendil-works/pi-coding-agent'
const tracked = [agent, '@earendil-works/pi-ai', '@earendil-works/pi-tui', 'typebox']
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))

export function updateTarget(args: string[]) {
  const [cmd, ...options] = args
  if (cmd !== 'update' && cmd !== 'self-update') return
  const targets = options.filter((x) => !['--force', '--approve', '-a', '--no-approve', '-na'].includes(x))
  if (
    targets[0] === '--extensions' ||
    targets[0] === '--extension' ||
    targets[0] === '--models' ||
    targets.includes('--help') ||
    targets.includes('-h')
  )
    return
  if (targets.length === 1 && !targets[0].startsWith('-') && !['pi', 'self'].includes(targets[0])) return
  if (targets.length > 1 || targets.some((x) => !['pi', 'self', '--all', '--self', '--check'].includes(x)))
    throw Error('Use lmtp update --help for supported options')
  return {
    force: options.includes('--force'),
    check: targets.includes('--check'),
    all: targets.includes('--all'),
  }
}

function npm(cwd: string, args: string[], capture = false) {
  const env = {
    ...process.env,
    npm_config_cache: dir('cache', 'npm'),
    npm_config_fetch_retries: '1',
    npm_config_fetch_timeout: '30000',
  }
  return execFileSync('npm', args, {
    cwd,
    env,
    encoding: 'utf8',
    stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'],
  })
}

export function installCandidate(base: string, stage: string) {
  const backup = join(stage, 'previous')
  mkdirSync(backup)
  const changed: string[] = []
  try {
    for (const item of ['node_modules', 'dist', 'package-lock.json', 'package.json']) {
      renameSync(join(base, item), join(backup, item))
      changed.push(item)
      renameSync(join(stage, item), join(base, item))
    }
  } catch (error) {
    for (const item of changed.reverse()) {
      if (existsSync(join(base, item))) renameSync(join(base, item), join(stage, item))
      renameSync(join(backup, item), join(base, item))
    }
    rmSync(backup, { recursive: true })
    throw error
  }
  rmSync(backup, { recursive: true, force: true })
}

export function updatePi(base: string, options: { force: boolean; check: boolean }) {
  const current = read(join(base, 'node_modules', agent, 'package.json')).version
  console.log('Checking upstream pi (installed ' + current + ')…')
  const info = JSON.parse(
    npm(base, ['view', agent + '@latest', 'version', 'dependencies', '--json', '--prefer-online'], true),
  )
  const versions = tracked.map((k) => (k === agent ? info.version : info.dependencies[k]))
  if (!versions.every((v) => typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v)))
    throw Error('Upstream dependencies have changed. Review the pi release before updating.')
  console.log('Latest pi ' + info.version)
  const same = tracked.every(
    (k, i) => read(join(base, 'node_modules', k, 'package.json')).version === versions[i],
  )
  if (options.check) return
  if (same && !options.force) {
    console.log('pi is already up to date.')
    return
  }
  if (current.localeCompare(info.version, 'en', { numeric: true }) > 0)
    throw Error('Refusing to downgrade pi')
  const lock = join(base, '.lmtp-update')
  mkdirSync(lock)
  const stage = join(lock, 'candidate')
  try {
    mkdirSync(stage)
    for (const file of [
      'src',
      'extensions',
      'scripts',
      'tests',
      'tsconfig.json',
      'package.json',
      'package-lock.json',
    ])
      cpSync(join(base, file), join(stage, file), { recursive: true })
    const manifest = read(join(stage, 'package.json'))
    tracked.forEach((k, i) => (manifest.dependencies[k] = versions[i]))
    writeFileSync(join(stage, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
    npm(stage, ['install', '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund'])
    npm(stage, ['test', '--ignore-scripts'])
    for (const [i, k] of tracked.entries()) {
      if (read(join(stage, 'node_modules', k, 'package.json')).version !== versions[i])
        throw Error('Unexpected dependency version for ' + k)
    }
    installCandidate(base, stage)
    console.log('Updated pi ' + current + ' → ' + info.version + '. Restart running lmtp sessions.')
  } finally {
    // Retain any backup that could not be restored after a filesystem failure.
    if (!existsSync(join(stage, 'previous'))) rmSync(lock, { recursive: true, force: true })
  }
}
