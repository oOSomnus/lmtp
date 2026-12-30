import { realpathSync, statSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'

// A matching stat is a hint only. The caller must never treat it as a successful check.
export function fileVersion(cwd: string, path: unknown) {
  if (typeof path !== 'string' || !path) return
  try {
    const root = realpathSync(cwd)
    const full = realpathSync(resolve(root, path))
    const local = relative(root, full)
    if (
      local.startsWith('..' + sep) ||
      local === '..' ||
      local.split(sep).some((x) => x.startsWith('.') || /credential|secret|password|\.pem$|\.key$/i.test(x))
    )
      return
    const s = statSync(full, { bigint: true })
    if (s.isFile()) return { path: local, stamp: [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join('-') }
  } catch {
    /* Missing or inaccessible files have no reusable version. */
  }
}

// Diagnostic callbacks never receive message text or provider payloads.
const listeners = new Map<string, Set<(kind: string) => void>>()
export function observeFallback(session: string, fn: (kind: string) => void) {
  const set = listeners.get(session) ?? new Set()
  set.add(fn)
  listeners.set(session, set)
  return () => {
    set.delete(fn)
    if (!set.size) listeners.delete(session)
  }
}
export function noteFallback(message: string) {
  const session = /\bsid=([a-zA-Z0-9_-]+)/.exec(message)?.[1]
  if (!session) return
  for (const fn of listeners.get(session) ?? []) {
    try {
      fn(message.startsWith('bili-plugin: legacy') ? 'legacy id lane' : 'envelope')
    } catch {
      /* Diagnostics must not affect requests. */
    }
  }
}

export function cacheSummary(row: { cached?: unknown; inputTokens?: unknown }) {
  const total = Number(row.inputTokens)
  const read = Number(row.cached)
  return row.cached != null && total > 0 && read >= 0 && read <= total
    ? 'cache ' + ((100 * read) / total).toFixed(1) + '%'
    : ''
}

export function recentRuntime(sql: import('node:sqlite').DatabaseSync, id?: string) {
  const inputs = sql
    .prepare('PRAGMA table_info(runs)')
    .all()
    .some((c) => c.name === 'inputTokens')
    ? ',inputTokens'
    : ''
  const runs = sql
    .prepare(
      'SELECT id,parent,entry,job,loop,agent,task,started,status,ended,tokens,cached,cost' +
        inputs +
        ' FROM runs ORDER BY rowid DESC LIMIT 12',
    )
    .all()
  const evidence = id
    ? sql.prepare('SELECT * FROM evidence WHERE id=?').all(id)
    : sql.prepare('SELECT * FROM evidence ORDER BY rowid DESC LIMIT 25').all()
  return { runs, evidence }
}
