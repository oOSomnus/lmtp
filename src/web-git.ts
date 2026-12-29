import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { isAbsolute, relative, resolve, sep } from 'node:path'

const exec = promisify(execFile)
export async function gitPanel(
  cwd: string,
  { action, id, text }: { action: string; id: string; text: string },
) {
  const env = { ...process.env }
  delete env.PI_WEB_PASSWORD
  const git = async (...args: string[]) =>
    (
      await exec('git', ['--literal-pathspecs', ...args], {
        cwd,
        env,
        timeout: 30000,
        maxBuffer: 4 * 1024 * 1024,
      })
    ).stdout
  const root = (await git('rev-parse', '--show-toplevel')).trimEnd()
  const changes = async () => {
    const raw = await git('-C', root, 'status', '--porcelain=v1', '--no-renames', '-z', '-uall')
    return raw
      .split('\0')
      .filter(Boolean)
      .map((line) => ({ path: line.slice(3), index: line[0], worktree: line[1] }))
  }
  const staged = async () =>
    createHash('sha256')
      .update(await git('-C', root, 'ls-files', '--stage', '-z'))
      .update(await git('rev-parse', '--verify', 'HEAD').catch(() => ''))
      .digest('hex')
  const branch = async () => (await git('branch', '--show-current')).trim()
  let preview
  if (action === 'diff' || action === 'cached' || action === 'stage' || action === 'unstage') {
    if (!(await changes()).some((f) => f.path === id)) throw Error('Refresh Git status')
    const path = relative(cwd, resolve(root, id))
    if (path === '..' || path.startsWith('..' + sep) || isAbsolute(path)) throw Error('File outside project')
    if (action === 'diff' || action === 'cached') {
      const patch = await git(
        'diff',
        '--no-ext-diff',
        '--no-textconv',
        ...(action === 'cached' ? ['--cached'] : []),
        '--',
        path,
      )
      preview = { path: id, patch: patch.slice(0, 64000), truncated: patch.length > 64000 }
    } else if (action === 'stage') await git('add', '--', path)
    else if (await git('rev-parse', '--verify', 'HEAD').catch(() => ''))
      await git('restore', '--staged', '--', path)
    else await git('rm', '--cached', '--', path)
  } else if (action === 'commit') {
    if (!text.trim() || id !== (await staged())) throw Error('Review staged changes first')
    await git('commit', '-m', text)
  } else if (action === 'switch' || action === 'branch') {
    if ((await changes()).length) throw Error('Commit or stash changes before switching branches')
    await git('check-ref-format', '--branch', text)
    if (action === 'branch') await git('switch', '-c', text)
    else await git('switch', '--no-guess', text)
  }
  return {
    preview,
    files: await changes(),
    branch: await branch(),
    branches: (await git('branch', '--format=%(refname:short)')).trim().split('\n').filter(Boolean),
    tree: await staged(),
  }
}
