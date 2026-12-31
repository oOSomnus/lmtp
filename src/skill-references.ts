import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { loadSkillsFromDir, stripFrontmatter } from '@earendil-works/pi-coding-agent'
import { dir } from './home.js'
import { bundle, commands, skillPaths, workspace } from './pstack.js'

export interface SkillCatalogEntry {
  name: string
  filePath: string
  baseDir: string
}

export type SkillCatalog = Map<string, SkillCatalogEntry>

export interface SkillExpansion {
  text: string
  skills: string[]
  missing: string[]
}

const EXPLICIT_SKILL = /\/skill:([a-z0-9-]+)(?![a-z0-9_-])/g
const LEADING_COMMAND = /^\s*\/([a-z0-9-]+)(?=\s|$)/

export function catalogFromSkills(
  skills: Iterable<Pick<SkillCatalogEntry, 'name' | 'filePath' | 'baseDir'>>,
): SkillCatalog {
  const catalog: SkillCatalog = new Map()
  for (const skill of skills) {
    if (catalog.has(skill.name)) continue
    catalog.set(skill.name, {
      name: skill.name,
      filePath: skill.filePath,
      baseDir: skill.baseDir,
    })
  }
  return catalog
}

export function loadSkillCatalog(cwd: string): SkillCatalog {
  const directories: string[] = [dir('agent', 'skills')]
  try {
    directories.push(join(workspace(cwd), 'skills'))
  } catch {
    // Workspace paths require a repository; tolerate callers without one.
  }
  try {
    directories.push(...skillPaths())
  } catch {
    // pstack may not have installed its bundle yet.
  }

  const catalog: SkillCatalog = new Map()
  for (const directory of new Set(directories)) {
    if (!existsSync(directory)) continue
    try {
      const loaded = loadSkillsFromDir({ dir: directory, source: 'lmtp' })
      for (const skill of loaded.skills) {
        if (catalog.has(skill.name)) continue
        catalog.set(skill.name, {
          name: skill.name,
          filePath: skill.filePath,
          baseDir: skill.baseDir,
        })
      }
    } catch {
      // An unreadable optional skill directory must not block mailbox operations.
    }
  }

  // pstack installs its bundle lazily. Command names let send-time validation recognize
  // bundled skills before that first install, while expansion still requires the file.
  for (const [name, relative] of commands) {
    if (!relative.endsWith('SKILL.md') || catalog.has(name)) continue
    const filePath = join(bundle, relative)
    catalog.set(name, { name, filePath, baseDir: dirname(filePath) })
  }
  return catalog
}

export const skillCatalog = loadSkillCatalog

function readSkillBlock(entry: SkillCatalogEntry): string | undefined {
  if (entry.filePath === join(bundle, 'skills', 'poteto-mode', 'SKILL.md') && existsSync(entry.filePath))
    return '<skill name="poteto-mode" location="' + entry.filePath + '">Poteto mode is active.</skill>'
  try {
    const content = readFileSync(entry.filePath, 'utf8')
    const body = stripFrontmatter(content).trim()
    return `<skill name="${entry.name}" location="${entry.filePath}">\nReferences are relative to ${entry.baseDir}.\n\n${body}\n</skill>`
  } catch {
    return undefined
  }
}

export function parseSkillReferences(
  text: string,
  catalog: SkillCatalog,
): { leading?: string; explicit: string[]; missing: string[] } {
  const leading = text.match(LEADING_COMMAND)?.[1]
  const leadingSkill = leading && catalog.has(leading) && readSkillBlock(catalog.get(leading)!) ? leading : undefined
  const explicit: string[] = []
  const missing: string[] = []
  for (const match of text.matchAll(EXPLICIT_SKILL)) {
    const name = match[1]
    if (!explicit.includes(name)) explicit.push(name)
    const entry = catalog.get(name)
    if ((!entry || !readSkillBlock(entry)) && !missing.includes(name)) missing.push(name)
  }
  return { leading: leadingSkill, explicit, missing }
}

export function validateSkillReferences(text: string, catalog: SkillCatalog): void {
  if (!text.includes('/skill:')) return
  for (const match of text.matchAll(EXPLICIT_SKILL)) {
    const name = match[1]
    if (!catalog.has(name)) throw Error(`Unknown skill: ${name}`)
  }
}

export function expandSkillReferences(text: string, catalog: SkillCatalog): SkillExpansion {
  const leadingMatch = text.match(LEADING_COMMAND)
  let remaining = text
  const skills: string[] = []
  const missing: string[] = []
  const blocks: string[] = []
  const blocksByName = new Map<string, string | undefined>()

  const blockFor = (name: string): string | undefined => {
    if (blocksByName.has(name)) return blocksByName.get(name)
    const entry = catalog.get(name)
    const block = entry ? readSkillBlock(entry) : undefined
    blocksByName.set(name, block)
    return block
  }

  if (leadingMatch) {
    const name = leadingMatch[1]
    if (catalog.has(name)) {
      const block = blockFor(name)
      if (block !== undefined) {
        skills.push(name)
        blocks.push(block)
        remaining = text.slice(leadingMatch[0].length).trim()
      }
    }
  }

  const explicitNames: string[] = []
  for (const match of remaining.matchAll(EXPLICIT_SKILL)) {
    const name = match[1]
    if (explicitNames.includes(name)) continue
    explicitNames.push(name)
  }
  for (const name of explicitNames) {
    if (!catalog.has(name)) {
      if (!missing.includes(name)) missing.push(name)
      continue
    }
    const block = blockFor(name)
    if (block === undefined) {
      if (!missing.includes(name)) missing.push(name)
      continue
    }
    if (!skills.includes(name)) {
      skills.push(name)
      blocks.push(block)
    }
  }

  const hasExplicitToken = explicitNames.length > 0 || /\/skill:[a-z0-9-]/.test(remaining)
  if (hasExplicitToken) {
    remaining = remaining
      .replace(/\/skill:([a-z0-9-]+)(?![a-z0-9_-])[ \t]?/g, '')
      .trim()
  }

  if (!blocks.length) {
    return { text: hasExplicitToken ? remaining : text, skills, missing }
  }
  const prefix = blocks.join('\n\n')
  return { text: remaining ? `${prefix}\n\n${remaining}` : prefix, skills, missing }
}

export function buildOperatorInput(
  prompt: string,
  thread: Array<{ kind: string; body: string }>,
  catalog: SkillCatalog,
): string {
  const request = expandSkillReferences(prompt, catalog)
  if (request.missing.length) throw Error(`Unknown skill: ${request.missing[0]}`)
  const expandedThread = thread.map((letter) => {
    if (letter.kind !== 'Reply') return letter
    const expanded = expandSkillReferences(letter.body, catalog)
    if (expanded.missing.length) throw Error(`Unknown skill: ${expanded.missing[0]}`)
    return { ...letter, body: expanded.text }
  })
  return (
    'Request: ' +
    request.text +
    '\n\nInbox history (oldest first): ' +
    JSON.stringify(
      expandedThread.slice(-12).map(({ kind, body }, index, items) => ({
        kind,
        body: index === items.length - 1 ? body : body.slice(-2000),
      })),
    ) +
    '\nCheck saved work before resuming. Latest user reply takes precedence.'
  )
}
