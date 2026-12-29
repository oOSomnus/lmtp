import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { matchesKey, truncateToWidth, stripTerminalSequences, wrapTextWithAnsi } from '@earendil-works/pi-tui'
import { Bank, type LocalService } from './hindsight.js'
import { atomic, branchRepo, git, repo, type Repo } from './repository.js'
import { audit, history, clearBranch, promote } from './promotion.js'
import { field, menu, confirm, type UI } from './settings-ui.js'

function snapshot(docs: Awaited<ReturnType<Bank['documents']>>) {
  return JSON.stringify(docs.map((d) => [d.id, d.updated_at] as const).sort(([a], [b]) => a.localeCompare(b)))
}
const indexPath = (r: Repo) => join(r.path, r.local + '.branch.json')
export function rememberBranch(r: Repo) {
  atomic(indexPath(r), { branch: r.branch, updated: new Date().toISOString() })
}
export function forgetBranch(r: Repo) {
  rmSync(indexPath(r), { force: true })
}
function pending(r: Repo, ids: string[]) {
  const file = join(r.path, r.local + '.promotion.json')
  const state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { done: [] }
  const done = new Set(state.done)
  return { count: ids.filter((id) => !done.has(id)).length, unfinished: !!state.pending }
}
type Row = {
  r: Repo
  bank: Bank
  ids: string[]
  snapshot: string
  count: number
  unfinished: boolean
  deleted: boolean
  updated: string
  busy: boolean
}
type Summary = { rows: Row[]; global: Bank; shared: string[] }
export async function inventory(root: Repo, api: LocalService): Promise<Summary> {
  const refs = new Set(
    git(root.cwd, 'for-each-ref', '--format=%(refname:strip=2)', 'refs/heads').split('\n').filter(Boolean),
  )
  const known = new Map<string, Repo>()
  function identify(name: unknown, expected?: string) {
    if (typeof name !== 'string' || !name || /[\x00-\x20\x7f]/.test(name)) return
    const r = branchRepo(root.cwd, root.id, name)
    if (expected && expected !== r.local) return
    known.set(r.local, r)
    return r
  }
  for (const name of refs) identify(name)
  for (const file of readdirSync(root.path)) {
    if (!/^b-[a-f0-9]{48}\.(branch\.json|jsonl)$/.test(file)) continue
    try {
      const line = readFileSync(join(root.path, file), 'utf8').trim().split('\n').at(-1)!
      identify(JSON.parse(line).branch, file.split('.')[0])
    } catch {
      /* Older or incomplete audit records are optional hints. */
    }
  }
  const global = new Bank(api, root.global)
  const rows: Row[] = []
  let shared: string[] = []
  const seen = new Set<string>()
  for (let offset = 0; ;) {
    const page = await api.call<{ banks: { bank_id: string; last_write_at?: string }[]; total: number }>(
      '/v1/default/banks?limit=100&offset=' + offset,
    )
    for (const { bank_id: id, last_write_at } of page.banks) {
      if (seen.has(id)) continue
      seen.add(id)
      if (id === root.global) {
        shared = await global.ids()
        continue
      }
      if (!/^b-[a-f0-9]{48}$/.test(id)) continue
      const bank = new Bank(api, id)
      let r = known.get(id)
      // Old deleted branches may only have a name in their document metadata.
      if (!r) {
        const page = await api.call<{ items: { id: string; document_metadata?: { branch?: string } }[] }>(
          '/v1/default/banks/' + id + '/documents?limit=1',
        )
        const first = page.items[0]
        if (!first) continue
        r = identify(
          first.document_metadata?.branch ?? (await bank.document(first.id)).document_metadata?.branch,
          id,
        )
        if (!r) continue
      }
      const docs = await bank.documents()
      if (!docs.length) continue
      if (!existsSync(indexPath(r))) rememberBranch(r)
      const ids = docs.map((d) => d.id).sort()
      const updated =
        docs
          .map((d) => d.updated_at)
          .filter(Boolean)
          .sort()
          .at(-1) ||
        last_write_at ||
        ''
      const busy = (await bank.operations()).some((op) =>
        ['pending', 'running', 'processing'].includes(op.status),
      )
      rows.push({
        r,
        bank,
        ids,
        snapshot: snapshot(docs),
        ...pending(r, ids),
        deleted: !refs.has(r.branch),
        updated,
        busy,
      })
    }
    offset += page.banks.length
    if (!page.banks.length || offset >= page.total) break
  }
  return { global, shared, rows }
}
function readDetails(ui: UI, text: string) {
  const clean = stripTerminalSequences(text).replace(/[\x00-\x09\x0b-\x1f\x7f]/g, ' ')
  return ui.custom<void>((tui, theme, _, done) => {
    let scroll = 0
    return {
      invalidate() {},
      handleInput(input) {
        if (matchesKey(input, 'escape') || matchesKey(input, 'enter')) return done()
        if (matchesKey(input, 'down')) scroll++
        if (matchesKey(input, 'up')) scroll = Math.max(0, scroll - 1)
        tui.requestRender()
      },
      render(width) {
        const lines = wrapTextWithAnsi(clean, width)
        const height = Math.max(1, tui.terminal.rows - 6)
        scroll = Math.min(scroll, Math.max(0, lines.length - height))
        return [
          ...lines.slice(scroll, scroll + height),
          theme.fg('dim', truncateToWidth('↑↓ scroll · Esc back', width)),
        ]
      },
    }
  })
}
async function details(ui: UI, bank: Bank, row?: Row) {
  const docs = await bank.documents()
  for (;;) {
    const n = await menu(
      ui,
      row
        ? row.r.branch + ' · ' + row.count + ' pending' + (row.unfinished ? ' · unfinished promotion' : '')
        : 'Shared memory',
      [
        'Recent operations',
        ...(row ? ['Audit log'] : []),
        ...docs.map(({ id, updated_at, document_metadata: m }, i) =>
          [i + 1, updated_at?.slice(0, 10), m?.branch, m?.file, m?.head?.slice(0, 8) || id.slice(0, 8)]
            .filter(Boolean)
            .join(' · '),
        ),
      ],
    )
    if (n < 0) return
    if (n === 0) await readDetails(ui, JSON.stringify(await bank.operations(), null, 2))
    else if (row && n === 1) await readDetails(ui, history(row.r))
    else {
      const d = await bank.document(docs[n - (row ? 2 : 1)].id)
      const m = d.document_metadata
      await readDetails(ui, [m?.branch, m?.file, m?.head, m?.source, '', d.original_text].join('\n'))
    }
  }
}
type Action = 'exit' | 'filter' | 'refresh' | 'global' | 'details' | 'promote' | 'dream' | 'delete'
function table(
  ui: UI,
  title: string,
  view: Summary,
  selected: Set<Row>,
  state: { filter: string; index: number; sort: number },
  rootName: string,
) {
  return ui.custom<{ action: Action; row?: Row }>((tui, theme, _, done) => {
    const visible = () =>
      view.rows
        .filter((x) => x.r.branch.toLowerCase().includes(state.filter.toLowerCase()))
        .sort((a, b) =>
          state.sort === 0
            ? a.r.branch.localeCompare(b.r.branch)
            : state.sort === 1
              ? b.updated.localeCompare(a.updated)
              : b.count - a.count,
        )
    return {
      invalidate() {},
      handleInput(input) {
        const rows = visible()
        const row = rows[state.index]
        if (matchesKey(input, 'escape')) return done({ action: 'exit' })
        if (matchesKey(input, 'enter') && row) return done({ action: 'details', row })
        if (matchesKey(input, 'up')) state.index = Math.max(0, state.index - 1)
        if (matchesKey(input, 'down')) state.index = Math.max(0, Math.min(rows.length - 1, state.index + 1))
        if (input === ' ' && row) {
          if (selected.has(row)) selected.delete(row)
          else selected.add(row)
        }
        if (input === 'a') {
          const clear = rows.every((r) => selected.has(r))
          for (const r of rows)
            if (clear) selected.delete(r)
            else selected.add(r)
        }
        if (input === 's') {
          state.sort = (state.sort + 1) % 3
          state.index = 0
        }
        const keys: Record<string, Action> = {
          '/': 'filter',
          r: 'refresh',
          g: 'global',
          p: 'promote',
          d: 'dream',
          x: 'delete',
        }
        if (Object.hasOwn(keys, input)) return done({ action: keys[input], row })
        tui.requestRender()
      },
      render(width) {
        const rows = visible()
        const height = Math.max(1, Math.min(14, tui.terminal.rows - 11))
        const start = Math.max(0, state.index - height + 1)
        const lines = [
          theme.fg(
            'accent',
            title + ' · Global ' + view.shared.length + ' · ' + view.rows.length + ' branches',
          ),
          'Docs  Pending  Updated     Branch · sort ' +
            ['name', 'updated', 'pending'][state.sort] +
            (state.filter ? ' · /' + state.filter : ''),
        ]
        for (const [i, row] of rows.slice(start, start + height).entries()) {
          const text =
            String(row.ids.length).padEnd(6) +
            String(row.count).padEnd(9) +
            (row.updated.slice(0, 10) || 'unknown').padEnd(12) +
            (selected.has(row) ? '■ ' : '□ ') +
            (row.r.branch === rootName ? '* ' : '') +
            row.r.branch +
            (row.deleted ? ' [deleted]' : '') +
            (row.busy ? ' [busy]' : '') +
            (row.unfinished ? ' [unfinished]' : '')
          lines.push(i + start === state.index ? theme.fg('accent', '› ' + text) : '  ' + text)
        }
        if (!rows.length) lines.push('No matching branch memories')
        lines.push(
          selected.size +
            ' selected · ' +
            [...selected].reduce((n, r) => n + r.ids.length, 0) +
            ' documents · ' +
            [...selected].reduce((n, r) => n + r.count, 0) +
            ' pending',
          'Space toggle · a all visible · / filter · s sort',
          'Enter details · g global · r refresh · Esc back',
          'p promote · d dream · x delete',
        )
        return lines.map((l) => truncateToWidth(l, width))
      },
    }
  })
}
export async function manageMemory(
  ui: UI,
  root: Repo,
  load: () => Promise<Summary | undefined>,
  title: string,
  invalidated: () => void,
  review?: Parameters<typeof promote>[4],
) {
  const valid = () => repo(root.cwd)?.local === root.local
  const state = { filter: '', index: 0, sort: 0 }
  const selected = new Set<Row>()
  let view = await load()
  while (view && valid()) {
    const { action, row } = await table(ui, title, view, selected, state, root.branch)
    if (action === 'exit') return 'Memory manager closed'
    if (action === 'filter') {
      state.filter = (await field(ui, 'Filter branches', state.filter)) ?? state.filter
      state.index = 0
      continue
    }
    if (action === 'details' && row) {
      await details(ui, row.bank, row)
      continue
    }
    if (action === 'global') {
      await details(ui, view.global)
      continue
    }
    if (action !== 'refresh') {
      const targets = selected.size ? [...selected] : row ? [row] : []
      if (!targets.length) continue
      const summary = targets
        .map(
          (t) =>
            t.r.branch +
            ' · ' +
            t.ids.length +
            ' documents · ' +
            t.count +
            ' pending' +
            (t.unfinished ? ' · unfinished promotion' : ''),
        )
        .join('\n')
      if (
        !(await confirm(
          ui,
          root.cwd +
            '\n' +
            summary +
            (action === 'delete'
              ? '\nPermanent. Discards promotion progress. Shared memory is preserved.'
              : ''),
          action + ' ' + targets.length + ' branches',
        ))
      )
        continue
      const results: string[] = []
      let cancelled = false
      const unsubscribe = ui.onTerminalInput((input) => {
        if (matchesKey(input, 'escape')) {
          cancelled = true
          return { consume: true }
        }
      })
      try {
        for (const [i, t] of targets.entries()) {
          if (!valid()) {
            results.push('Repository or branch changed')
            break
          }
          if (cancelled) {
            results.push('Cancelled remaining branches')
            break
          }
          ui.setStatus(
            'memory-batch',
            action + ' ' + (i + 1) + '/' + targets.length + ' · ' + t.r.branch + ' · Esc cancels remaining',
          )
          try {
            const { r, bank } = t
            let result: string
            if (action === 'delete') {
              result = await clearBranch(r, bank, valid, async () => {
                const current = pending(r, t.ids)
                if (
                  current.count !== t.count ||
                  current.unfinished !== t.unfinished ||
                  t.snapshot !== snapshot(await bank.documents())
                )
                  throw Error('Documents or promotion progress changed, refresh and retry')
                return true
              })
              forgetBranch(r)
              invalidated()
            } else if (action === 'promote') {
              if (!git(r.cwd, 'rev-parse', '--verify', 'refs/heads/' + r.branch))
                result = 'Skipped · branch unavailable'
              else result = await promote(r, bank, view.global, valid, review)
            } else {
              const operation = await bank.consolidate()
              audit(r, { operation, scope: 'branch' })
              result = 'Dream submitted · ' + operation
            }
            results.push(r.branch + ' · ' + result)
          } catch (e) {
            results.push(t.r.branch + ' · ' + String(e))
          } finally {
            ui.setStatus('memory-batch', undefined)
          }
        }
      } finally {
        unsubscribe()
      }
      await ui.select(results.join('\n'), ['Back'])
    }
    selected.clear()
    state.index = 0
    view = await load()
  }
  return view ? 'Repository or branch changed' : 'Stopped waiting for memory'
}
