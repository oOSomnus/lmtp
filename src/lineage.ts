import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import { Bank, type LocalService } from './hindsight.js'
import { atomic, git, repo, type Repo } from './repository.js'

type Branch = {
  id: string
  name: string
  active: string
  owned: string[]
  inherited: string[]
  parent?: string
  forkCommit?: string
  archived?: boolean
  tree?: string
}
type Segment = {
  owner: string
  created: string
  sealed?: string
  head?: string
  revision?: number
  snapshot?: string[]
}
type Index = { version: 2; branches: Branch[]; segments: Record<string, Segment> }
const path = (r: Repo) => join(r.path, 'lineage.json')
function read(r: Repo): Index {
  if (!existsSync(path(r))) return { version: 2, branches: [], segments: {} }
  const i = JSON.parse(readFileSync(path(r), 'utf8'))
  if (i.version !== 2) throw Error('Unsupported memory index')
  return i
}
const find = (i: Index, name: string) => i.branches.find((b) => !b.archived && b.name === name)
const visible = (b: Branch) => [...b.owned, ...b.inherited]
function rotate(i: Index, b: Branch, head: string) {
  const now = new Date().toISOString()
  if (b.active) Object.assign(i.segments[b.active], { sealed: now, head, snapshot: visible(b) })
  b.active = 'segment:' + randomUUID()
  b.owned.push(b.active)
  i.segments[b.active] = { owner: b.id, created: now }
}
function create(i: Index, name: string) {
  const b: Branch = { name, id: randomUUID(), active: '', owned: [], inherited: [] }
  rotate(i, b, '')
  i.branches.push(b)
  return b
}
// SQLite releases the cross-process lock on crash. Never block the event loop while a retain is pending.
async function locked<T>(r: Repo, work: (i: Index) => Promise<T>) {
  const db = new DatabaseSync(join(r.path, 'lineage.lock.sqlite'))
  try {
    const deadline = Date.now() + 120000
    for (;;) {
      try {
        db.exec('BEGIN IMMEDIATE')
        break
      } catch (e) {
        if ((e as { errcode?: number }).errcode !== 5 || Date.now() > deadline) throw e
        await sleep(50)
      }
    }
    const journal = path(r) + '.fork'
    if (existsSync(journal)) {
      const { name, head, index } = JSON.parse(readFileSync(journal, 'utf8'))
      const ref = git(r.cwd, 'rev-parse', '--verify', 'refs/heads/' + name)
      if (ref && ref !== head) throw Error('Interrupted memory fork: verify ' + name)
      if (ref) atomic(path(r), index)
      rmSync(journal)
    }
    const i = read(r),
      before = JSON.stringify(i)
    const result = await work(i)
    if (before !== JSON.stringify(i)) atomic(path(r), i)
    return result
  } finally {
    db.close()
  }
}
function reconcile(r: Repo, i: Index) {
  const refs = execFileSync('git', ['for-each-ref', '--format=%(refname:strip=2)', 'refs/heads'], {
    cwd: r.cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
    .trim()
    .split('\n')
  for (const b of i.branches) {
    if (b.archived) continue
    if (b.tree) {
      if (!existsSync(join(b.tree, '.git'))) b.archived = true
      continue
    }
    if (!refs.includes(b.name) && b.name !== r.branch) {
      const rename = refs.find(
        (n) =>
          !find(i, n) &&
          git(r.cwd, 'reflog', 'show', '--format=%gs', 'refs/heads/' + n)
            .split('\n')
            .includes('Branch: renamed refs/heads/' + b.name + ' to refs/heads/' + n),
      )
      if (rename) b.name = rename
      else b.archived = true
    }
  }
}
export function indexFor(r: Repo) {
  return locked(r, async (i) => {
    reconcile(r, i)
    if (!find(i, r.branch)) create(i, r.branch)
    return i
  })
}
export function globalBank(api: LocalService, r: Repo) {
  return new Bank(api, r.bank, ['global'], 'global')
}
export function branchBank(api: LocalService, r: Repo, b: Branch) {
  const tags = visible(b),
    active = b.active
  const check = (i: Index) => {
    const current = i.branches.find((x) => x.id === b.id)
    if (
      !current ||
      current.active !== active ||
      current.name !== b.name ||
      JSON.stringify(visible(current)) !== JSON.stringify(tags)
    )
      throw Error('Memory changed, retry')
    return current
  }
  return new Bank(
    api,
    r.bank,
    tags,
    active,
    b.owned,
    b.id,
    (work) =>
      locked(r, async (i) => {
        if (check(i).archived || repo(r.cwd)?.local !== r.local) throw Error('Branch changed')
        i.segments[active].revision = (i.segments[active].revision ?? 0) + 1
        atomic(path(r), i)
        return work()
      }),
    (expected, valid) =>
      locked(r, async (i) => {
        const current = check(i)
        const documents = await new Bank(api, r.bank, tags).documents()
        if (
          (expected && JSON.stringify(documents.map((d) => d.id).sort()) !== JSON.stringify(expected)) ||
          (valid && !valid())
        )
          throw Error('Branch or memories changed, retry')
        const shared = new Set(i.branches.filter((x) => x !== current).flatMap(visible))
        const exclusive = tags.filter((t) => !shared.has(t))
        if (exclusive.length) {
          for (const { id } of documents.filter((d) => exclusive.includes(d.tags![0])))
            await api.call(
              '/v1/default/banks/' + r.bank + '/documents/' + encodeURIComponent(id),
              undefined,
              'DELETE',
            )
          for (const t of exclusive) delete i.segments[t]
        }
        i.branches = i.branches.filter((x) => x !== current)
        if (!current.archived) create(i, current.name).tree = current.tree
      }),
  )
}
export async function scopes(api: LocalService, r: Repo) {
  const i = await indexFor(r),
    b = find(i, r.branch)!
  const local = branchBank(api, r, b),
    global = globalBank(api, r)
  function search(branch?: string, all = false) {
    const target = branch ? find(i, branch) : b
    if (!target) throw Error('Unknown branch')
    return new Bank(api, r.bank, [...(all ? Object.keys(i.segments) : visible(target)), 'global'])
  }
  function origin(tag: string) {
    if (tag === 'global') return tag
    const owner = i.segments[tag]?.owner
    return i.branches.find((x) => x.id === owner)?.name ?? tag
  }
  return { local, global, search, origin }
}
function absorb(i: Index, target: Branch, source: Branch, head: string) {
  const known = new Set(visible(target))
  const incoming = visible(source)
  if (!i.segments[source.active].revision) incoming.splice(incoming.indexOf(source.active), 1)
  else rotate(i, source, head)
  const added = incoming.filter((tag) => !known.has(tag))
  target.inherited.push(...added)
  return added
}
export async function lineage(r: Repo, action: string, name = '', snapshot?: string, tree?: string) {
  return locked(r, async (i) => {
    if (repo(r.cwd)?.local !== r.local) throw Error('Branch changed')
    reconcile(r, i)
    const current = find(i, r.branch) ?? create(i, r.branch)
    if (action === 'list')
      return JSON.stringify(
        i.branches.map((b) => ({
          branch: b.name,
          id: b.id,
          archived: b.archived,
          current: b === current,
          parent: b.parent,
          forkCommit: b.forkCommit,
          inherited: b.inherited,
          snapshots: b.owned
            .filter((tag) => i.segments[tag].sealed)
            .map((tag) => ({ tag, head: i.segments[tag].head, sealed: i.segments[tag].sealed })),
        })),
      )
    if (!name || (name === r.branch && action !== 'snapshot')) throw Error('Specify another branch')
    if (action === 'switch') {
      if (
        name.startsWith('-') ||
        git(r.cwd, 'check-ref-format', '--branch', name) !== name ||
        !git(r.cwd, 'rev-parse', '--verify', 'refs/heads/' + name)
      )
        throw Error('Unknown local Git branch')
      execFileSync('git', ['switch', '--no-guess', name], { cwd: r.cwd, stdio: ['ignore', 'pipe', 'pipe'] })
      if (!find(i, name)) create(i, name)
      return 'Switched to ' + name
    }
    const source = find(i, name)
    if (action === 'fork' || action === 'tree') {
      if (source) throw Error('Branch already exists')
      const head = git(r.cwd, 'rev-parse', '--verify', 'HEAD')
      if (!head) throw Error('Commit changes before forking')
      const child = create(i, name)
      child.parent = current.id
      child.forkCommit = head
      child.inherited = visible(current)
      rotate(i, current, head)
      if (action === 'tree') {
        if (!tree) throw Error('Missing worktree')
        child.tree = tree
        const base = git(tree, 'rev-parse', '--verify', 'HEAD')
        if (!base) throw Error('Missing worktree base')
        if (base !== head) {
          child.inherited = []
          child.parent = undefined
          child.forkCommit = base
        }
        return name
      }
      const run = (...args: string[]) =>
        execFileSync('git', args, { cwd: r.cwd, stdio: ['ignore', 'pipe', 'pipe'] })
      if (
        name.startsWith('-') ||
        name.includes('@{') ||
        git(r.cwd, 'check-ref-format', '--branch', name) !== name ||
        git(r.cwd, 'rev-parse', '--verify', 'refs/heads/' + name)
      )
        throw Error('Invalid or existing branch')
      const journal = path(r) + '.fork'
      atomic(journal, { name, head, index: i })
      run('switch', '-c', name, head)
      atomic(path(r), i)
      rmSync(journal)
      return 'Switched to ' + name + ' with inherited memory'
    }
    if (!source) throw Error('Unknown memory branch')
    if (action === 'inherit') {
      if (!snapshot || !source.owned.includes(snapshot) || !i.segments[snapshot].sealed)
        throw Error('Choose a sealed snapshot from list')
      current.inherited = [...new Set([...current.inherited, ...i.segments[snapshot].snapshot!])].filter(
        (t) => !current.owned.includes(t),
      )
      current.parent = source.id
      current.forkCommit = i.segments[snapshot].head
    } else if (action === 'merge' || action === 'snapshot') {
      const head = git(
        source.tree ?? r.cwd,
        'rev-parse',
        '--verify',
        source.tree ? 'HEAD' : 'refs/heads/' + name,
      )
      if (!head) throw Error('Source branch unavailable')
      const last = source.active
      if (action === 'snapshot') {
        rotate(i, source, head)
        return last
      }
      absorb(i, current, source, head)
    } else throw Error('Unknown memory action')
    return 'Inherited memory from ' + name + ' into ' + current.name
  })
}

// Observe Git's refs and reflogs, never infer success from a shell command or its output.
function heads(r: Repo) {
  const refs = git(r.cwd, 'for-each-ref', '--format=%(refname:strip=2) %(objectname)', 'refs/heads')
  return new Map(
    refs
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split(' ') as [string, string]),
  )
}
export function beforeGit(r: Repo) {
  const refs = heads(r)
  if (!refs.size) return
  return { branch: r.branch, refs, index: read(r) }
}
type BeforeGit = NonNullable<ReturnType<typeof beforeGit>>
export async function afterGit(r: Repo, before: BeforeGit) {
  const refs = heads(r)
  const head = refs.get(r.branch)
  if (!head) return
  const ref = 'refs/heads/' + r.branch
  const previous = before.refs.get(r.branch)
  const created = [...refs.keys()].filter((name) => !before.refs.has(name))
  if (!created.length && head === previous) return
  const log = (name: string) =>
    git(r.cwd, 'reflog', 'show', '-2', '--format=%H %gs', 'refs/heads/' + name).split('\n')
  const [entry, prior] = log(r.branch)
  const merge = entry.match(/^[a-f0-9]+ merge ([^:]+): /)?.[1]?.replace(/^refs\/heads\//, '')
  let source: string | undefined
  if (previous && head !== previous && prior?.startsWith(previous + ' ') && entry.startsWith(head + ' ')) {
    const parents = git(r.cwd, 'show', '-s', '--format=%P', head).split(' ')
    if (merge && before.refs.get(merge) === head && git(r.cwd, 'merge-base', previous, head) === previous)
      source = merge
    else if (parents.length === 2 && parents[0] === previous) {
      if (merge && before.refs.get(merge) === parents[1]) source = merge
      else if (entry.startsWith(head + ' commit (merge):')) {
        const names = [...before.refs.keys()].filter((name) => before.refs.get(name) === parents[1])
        if (names.length === 1) source = names[0]
      }
    }
  }
  if (!created.length && !source) return
  return locked(r, async (i) => {
    if (repo(r.cwd)?.local !== r.local || git(r.cwd, 'rev-parse', '--verify', ref) !== head) return
    // A concurrent writer may have changed the visible facts since the shell started.
    function unchanged(name: string) {
      const b = find(i, name),
        old = find(before.index, name)
      if (!b || !old || old.id !== b.id || JSON.stringify(visible(old)) !== JSON.stringify(visible(b))) return
      if (i.segments[b.active].revision !== before.index.segments[old.active].revision) return
      return b
    }
    const from = source && unchanged(source)
    for (const name of created) {
      if (find(i, name)) continue
      const first = git(r.cwd, 'reflog', 'show', '--format=%H %gs', 'refs/heads/' + name)
        .split('\n')
        .at(-1)!
      const match = first.match(/^([a-f0-9]+) branch: Created from (.+)$/)
      if (!match || git(r.cwd, 'merge-base', match[1], refs.get(name)!) !== match[1]) continue
      const checkout =
        match[2] === 'HEAD' &&
        git(r.cwd, 'reflog', 'show', '-32', '--format=%H %gs', 'HEAD')
          .split('\n')
          .find(
            (line) => line.startsWith(match[1] + ' checkout: moving from ') && line.endsWith(' to ' + name),
          )
      const parentName = checkout
        ? checkout.slice((match[1] + ' checkout: moving from ').length, -(' to ' + name).length)
        : match[2] === 'HEAD'
          ? before.branch
          : match[2].replace(/^refs\/heads\//, '')
      if (before.refs.get(parentName) !== match[1]) continue
      const parent = unchanged(parentName)
      if (!parent) continue
      const b = create(i, name)
      b.parent = parent.id
      b.forkCommit = match[1]
      b.inherited = visible(parent)
      rotate(i, parent, match[1])
    }
    if (!from || !source || source === r.branch) return
    const target = find(i, r.branch) ?? create(i, r.branch)
    const added = absorb(i, target, from, before.refs.get(source)!)
    if (!refs.has(source)) from.archived = true
    if (added.length) return { added, owner: target.id, head, source }
  })
}
