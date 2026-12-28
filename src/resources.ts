import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { dir } from './home.js'

// Both packages come from the same immutable cursor/plugins archive.
export const revision = '3f7f415a493a0d5d42c8a178469f0146e8e7f6a1'
const checksum = '579152f242d378c46f7270b0efa15634322afaa06fc81d55935eb7f945322aec'
let pending: Promise<string> | undefined
async function download() {
  const cache = dir('plugins', 'cache')
  const archive = join(cache, revision + '.tar.gz')
  const valid = (data: Buffer) => createHash('sha256').update(data).digest('hex') === checksum
  if (existsSync(archive) && valid(readFileSync(archive))) return archive
  const res = await fetch('https://codeload.github.com/cursor/plugins/tar.gz/' + revision, {
    signal: AbortSignal.timeout(90000),
  })
  if (!res.ok) throw Error('Plugin download HTTP ' + res.status)
  const data = Buffer.from(await res.arrayBuffer())
  if (!valid(data)) throw Error('Plugin checksum mismatch')
  const tmp = archive + '.' + process.pid + '.tmp'
  try {
    writeFileSync(tmp, data)
    renameSync(tmp, archive)
  } finally {
    rmSync(tmp, { force: true })
  }
  return archive
}
export async function installResource(
  name: string,
  target: string,
  paths: string[],
  prepare: (tree: string) => void,
) {
  if (existsSync(target)) return
  const archive = await (pending ??= download().finally(() => {
    pending = undefined
  }))
  const tmp = mkdtempSync(join(dir('plugins'), 'install-'))
  try {
    execFileSync(
      'tar',
      ['xzf', archive, '--strip-components=1', ...paths.map((p) => 'plugins-' + revision + '/' + name + p)],
      { cwd: tmp, stdio: 'ignore' },
    )
    const tree = join(tmp, name)
    prepare(tree)
    try {
      renameSync(tree, target)
    } catch (e) {
      if (!existsSync(target)) throw e
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}
