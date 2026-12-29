import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import type { ExtensionContext } from '@earendil-works/pi-coding-agent'
import { dir } from './home.js'
import type { taskTools } from '../extensions/tasks.js'
import { repositoryId } from './worktrees.js'

// Each extension owns its connection. Both tables live in the same session file.
export function records<T extends { id: string }>(table: 'questions' | 'loops') {
  let db: DatabaseSync | undefined
  return {
    open(ctx: ExtensionContext) {
      if (db) return
      const session = ctx.sessionManager.getSessionId().replace(/[^a-z0-9-]/gi, '_')
      db = new DatabaseSync(join(dir('sessions', repositoryId(ctx.cwd)), session + '.sqlite'))
      db.exec(
        'PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS ' + table + '(id TEXT PRIMARY KEY, data TEXT)',
      )
    },
    all(): T[] {
      return (
        db
          ?.prepare('SELECT data FROM ' + table + ' ORDER BY rowid')
          .all()
          .map((r) => JSON.parse(String(r.data))) ?? []
      )
    },
    save(value: T) {
      db!
        .prepare('INSERT INTO ' + table + ' VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data')
        .run(value.id, JSON.stringify(value))
    },
    close() {
      db?.close()
      db = undefined
    },
  }
}
export type Activity = {
  run?: string
  job?: string
  recall?: number
  board?: {
    guard: (
      pi: import('@earendil-works/pi-coding-agent').ExtensionAPI,
      isolated: boolean,
      agent?: string,
      shellCwd?: string | false,
    ) => void
    slots: (count: number) => void
    progress: (message: string) => void
    fail: (role: string, model: string, error: unknown) => void
    kickoff: string
  }
  loop?: string
  waiting: Set<string>
  tasks?: ReturnType<typeof taskTools>
  deliver?: (id: string, text: string) => Promise<void>
}
