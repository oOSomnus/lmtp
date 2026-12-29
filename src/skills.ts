import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
  cpSync,
} from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { parseFrontmatter, loadSkillsFromDir } from '@earendil-works/pi-coding-agent'
import { dir, root } from './home.js'
import { commands } from './pstack.js'

const reserved = new Set([...commands.keys(), 'create-skill', 'control-ui', 'control-cli', 'deslop'])
function bases(state = process.env.LMTP_WORKSPACE!) {
  const roots = { workspace: join(state, 'skills'), global: dir('agent', 'skills') }
  for (const path of Object.values(roots))
    if (!realpathSync(path).startsWith(realpathSync(root) + sep))
      throw Error('Skills must stay inside LMTP_HOME')
  return roots
}
export function inventory(state?: string) {
  return Object.entries(bases(state)).flatMap(([scope, base]) =>
    loadSkillsFromDir({ dir: base, source: scope }).skills.map(({ name, filePath }) => ({
      name,
      filePath,
      scope,
    })),
  )
}
function location(name: string, global: boolean, state?: string) {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 64 || reserved.has(name))
    throw Error('Invalid or reserved skill name')
  const scope = global ? 'global' : 'workspace'
  const path = join(bases(state)[scope], name)
  for (const s of inventory(state))
    if (s.name === name && s.filePath !== join(path, 'SKILL.md'))
      throw Error('Duplicate skill: ' + s.filePath)
  return path
}
function inspect(path: string, name: string) {
  if (lstatSync(path).isSymbolicLink()) throw Error('Skill links are not supported')
  const hash = createHash('sha256')
  for (const relative of readdirSync(path, { recursive: true, encoding: 'utf8' }).sort()) {
    const file = join(path, relative)
    const stat = lstatSync(file)
    if (stat.isDirectory()) continue
    if (!stat.isFile()) throw Error('Unexpected file or link ' + relative)
    hash.update(JSON.stringify([relative, stat.size, stat.mode])).update(readFileSync(file))
  }
  const { frontmatter: f, body } = parseFrontmatter(readFileSync(join(path, 'SKILL.md'), 'utf8'))
  if (f.name !== name || typeof f.description !== 'string' || !f.description.trim() || !body.trim())
    throw Error('Expected matching name, description and instructions')
  for (const [, link] of body.matchAll(/\]\(([^\s)#]+)(?:#[^)]*)?\)/g)) {
    if (/^https?:\/\//.test(link)) continue
    const ref = resolve(path, decodeURIComponent(link))
    if (!ref.startsWith(path + sep) || !existsSync(ref))
      throw Error('Missing or unsafe skill reference: ' + link)
  }
  return { name, path, revision: hash.digest('hex') }
}
export function checkSkill(name: string, global = false, state?: string) {
  return inspect(location(name, global, state), name)
}

export function saveSkill(
  p: {
    name: string
    global?: boolean
    revision?: string
    content: string
    files?: { path: string; content: string }[]
  },
  state?: string,
) {
  const path = location(p.name, !!p.global, state)
  const tmp = mkdtempSync(join(dir('plugins', 'skill-creator'), 'draft-'))
  const draft = join(tmp, p.name)
  let backup: string | undefined
  try {
    if (existsSync(path)) {
      if (!p.revision || inspect(path, p.name).revision !== p.revision)
        throw Error('Existing or changed skill. Inspect it before updating.')
      cpSync(path, draft, { recursive: true })
    } else if (p.revision) throw Error('Missing skill to update')
    else mkdirSync(draft)
    for (const f of p.files ?? []) {
      if (
        !/^(scripts|references|assets)\/[a-zA-Z0-9_./-]+$/.test(f.path) ||
        f.path.split('/').some((x) => !x || x === '.' || x === '..')
      )
        throw Error('Unsafe skill path')
      const target = join(draft, f.path)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, f.content)
    }
    writeFileSync(join(draft, 'SKILL.md'), p.content)
    inspect(draft, p.name)
    if (p.revision) {
      if (inspect(path, p.name).revision !== p.revision) throw Error('Skill changed during update')
      backup = join(mkdtempSync(join(dir('plugins', 'skill-creator', 'backups'), 'previous-')), p.name)
      renameSync(path, backup)
    }
    try {
      renameSync(draft, path)
    } catch (e) {
      if (backup && !existsSync(path)) renameSync(backup, path)
      throw e
    }
    return { ...inspect(path, p.name), backup }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}
