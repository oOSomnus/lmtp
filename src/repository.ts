import { execFileSync } from 'node:child_process'
import { realpathSync, existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { dir, type Config } from './home.js'
import { hash } from './hindsight.js'

export function git(cwd: string, ...args: string[]) {
  try {
    return execFileSync('git', ['--no-optional-locks', ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
      maxBuffer: 1024 * 1024,
    }).trim()
  } catch {
    return ''
  }
}
export function repo(cwd: string) {
  const common = git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir')
  if (!common) return
  const id = hash(realpathSync(common))
  const branch = git(cwd, 'symbolic-ref', 'HEAD').replace(/^refs\/heads\//, '')
  if (!branch) {
    const tree = git(cwd, 'rev-parse', '--show-toplevel')
    const file = join(dir('repositories', id), 'lineage.json')
    if (!tree || !existsSync(file)) return
    const task = JSON.parse(readFileSync(file, 'utf8')).branches.find(
      (b: { tree?: string; archived?: boolean }) => b.tree === tree && !b.archived,
    )
    if (!task) return
    return branchRepo(cwd, id, String(task.name))
  }
  return branchRepo(cwd, id, branch)
}
export function branchRepo(cwd: string, id: string, branch: string) {
  const path = dir('repositories', id)
  return {
    cwd,
    id,
    branch,
    path,
    enabled: join(path, 'memory.enabled'),
    local: 'b-' + hash(id + '/' + branch).slice(0, 48),
    bank: 'r-' + id.slice(0, 48),
  }
}
export type Repo = NonNullable<ReturnType<typeof repo>>
export function atomic(path: string, data: unknown) {
  const tmp = path + '.' + process.pid + '.tmp'
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 })
  renameSync(tmp, path)
}
export function preferences(r: Repo, cfg: Config, change?: { enabled?: boolean; auto?: boolean }) {
  const file = join(r.path, 'settings.json')
  const prefs = {
    enabled: cfg.memory.enabled || existsSync(r.enabled),
    auto: cfg.dreaming.enabled,
    ...(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}),
    ...change,
  } as { enabled: boolean; auto: boolean }
  if (change) atomic(file, prefs)
  return prefs
}
export function evidence(r: Repo, head: string, file: string) {
  if (
    !/^[0-9a-f]{40,64}$/.test(head) ||
    !file ||
    file.startsWith('/') ||
    file.includes('..') ||
    /(^|\/)(\.env|credentials|secrets?|auth\.json)|\.(pem|key)$/i.test(file)
  )
    return ''
  return git(r.cwd, 'show', head + ':' + file)
    .slice(0, 3000)
    .replace(/^.*(?:password|secret|api[_-]?key|token|PRIVATE KEY).*$/gim, '[redacted]')
}
export function safeText(s: string) {
  const text = s.trim().replace(/\s+/g, ' ')
  if (
    !text ||
    text.length > 1500 ||
    /(?:sk-[\w-]{16,}|BEGIN .*PRIVATE KEY|(?:password|api[_-]?key|token)\s*[:=]\s*\S+)/i.test(text)
  )
    throw Error('Empty, oversized or sensitive memory')
  return text
}
