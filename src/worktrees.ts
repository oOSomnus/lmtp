import { execFileSync } from 'node:child_process'
import { rmdirSync, lstatSync, mkdtempSync, writeFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { join, relative, dirname } from 'node:path'
import { dir } from './home.js'
import { hash } from './hindsight.js'
import { git } from './repository.js'

export function repositoryId(cwd: string) {
  return hash(realpathSync(git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir') || cwd))
}

function run(cwd: string, args: string[], index?: string) {
  return execFileSync('git', args, {
    cwd,
    env: index ? { ...process.env, GIT_INDEX_FILE: index } : process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
    timeout: 60000,
  })
}
export type Tree = { path: string; base: string; source: string; excluded: boolean; snapshot?: string }
export function createTree(cwd: string, ref = 'HEAD', paths: string[] = []): Tree {
  const source = git(cwd, 'rev-parse', '--show-toplevel')
  if (!source) throw Error('Worktree isolation requires a Git repository')
  const base = run(source, ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'])
    .toString()
    .trim()
  const excluded = !!run(source, ['status', '--porcelain', '--untracked-files=all']).length
  const path = mkdtempSync(join(dir('worktrees', repositoryId(cwd)), 'agent-'))
  if (!paths.length) {
    run(source, ['worktree', 'add', '--detach', path, base])
    return { path, source, base, excluded }
  }
  // Build a baseline from explicitly selected repository-relative files only.
  const tmp = mkdtempSync(join(dir('tmp'), 'snapshot-'))
  try {
    if (ref !== 'HEAD' || paths.length > 100) throw Error('Snapshots require HEAD and at most 100 files')
    if (run(source, ['ls-files', '-u']).length) throw Error('Resolve conflicts first')
    const allowed = new Set(
      run(source, ['ls-files', '--cached', '--others', '--exclude-standard', '-z']).toString().split('\0'),
    )
    for (const file of paths) {
      if (
        !file ||
        !allowed.has(file) ||
        /(^|\/)(\.env|\.git|\.ssh|\.npmrc|\.netrc|id_rsa|id_ed25519)|secret|credential|\.(pem|key|p12)$/i.test(
          file,
        )
      )
        throw Error('Unsafe snapshot path')
      const full = join(source, file)
      try {
        if (!lstatSync(full).isFile() || realpathSync(full) !== full)
          throw Error('Snapshot requires regular files')
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
      }
    }
    const index = join(tmp, 'index')
    run(source, ['read-tree', base], index)
    run(source, ['--literal-pathspecs', 'add', '-A', '--', ...paths], index)
    const snapshot = run(source, ['write-tree'], index).toString().trim()
    const patch = run(source, ['diff', '--binary', '--no-ext-diff', base, snapshot])
    const file = join(tmp, 'input.patch')
    writeFileSync(file, patch)
    run(source, ['worktree', 'add', '--detach', path, base])
    if (patch.length) run(path, ['apply', file])
    return { path, source, base, excluded, snapshot }
  } catch (error) {
    try {
      rmdirSync(path)
    } catch {}
    throw error
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}
export function treeCwd(tree: Tree, cwd: string) {
  verify(tree)
  const path = join(tree.path, relative(tree.source, realpathSync(cwd)))
  if (
    !statSync(path).isDirectory() ||
    (!realpathSync(path).startsWith(realpathSync(tree.path) + '/') && path !== tree.path)
  )
    throw Error('Missing worktree subdirectory')
  return path
}
function verify(t: Tree) {
  if (
    dirname(t.path) !== dir('worktrees', repositoryId(t.source)) ||
    git(t.path, 'rev-parse', '--show-toplevel') !== realpathSync(t.path) ||
    repositoryId(t.path) !== repositoryId(t.source)
  )
    throw Error('Invalid managed worktree')
}
export function removeTree(t: Tree) {
  verify(t)
  if (
    git(t.path, 'rev-parse', 'HEAD') !== t.base ||
    git(t.path, 'symbolic-ref', '-q', 'HEAD') ||
    run(t.path, ['status', '--porcelain', '--untracked-files=all', '--ignored']).length
  )
    return false
  run(t.source, ['worktree', 'remove', t.path])
  return true
}
export function treeChanges(t: Tree, apply = false) {
  verify(t)
  // A temporary index includes untracked files without disturbing either real index.
  const tmp = mkdtempSync(join(dir('tmp'), 'patch-'))
  try {
    const index = join(tmp, 'index')
    if (run(t.path, ['ls-files', '-u']).length) throw Error('Resolve worktree conflicts first')
    run(t.path, ['read-tree', 'HEAD'], index)
    run(t.path, ['add', '-A'], index)
    const patch = run(t.path, ['diff', '--cached', '--binary', '--no-ext-diff', t.snapshot ?? t.base], index)
    if (apply && t.snapshot) throw Error('Snapshot changes require manual review and application')
    if (apply && patch.length) {
      if (run(t.source, ['status', '--porcelain', '--untracked-files=all']).length)
        throw Error('Clean the target worktree before applying changes')
      const file = join(tmp, 'changes.patch')
      writeFileSync(file, patch)
      run(t.source, ['apply', '--check', file])
      run(t.source, ['apply', file])
    }
    return {
      commits: git(t.path, 'log', '--oneline', t.base + '..HEAD'),
      diff: patch.toString().slice(0, 32000),
      bytes: patch.length,
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}
