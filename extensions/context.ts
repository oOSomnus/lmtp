import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { ExtensionFactory } from '@earendil-works/pi-coding-agent'
import { save } from '../src/preferences.js'
import { type Config } from '../src/home.js'

export async function compression(cfg: Config): Promise<ExtensionFactory | undefined> {
  if (cfg.compaction !== 'billion') return
  const file = process.env.BILI_CONFIG_FILE!
  const data = {
    autoUpdate: false,
    compress: { maxContextLimit: cfg.compressionPercent + '%' },
    pi: { subagents: false },
    sessions: { dir: process.env.BILI_SESSIONS_DIR },
  }
  const serialized = JSON.stringify(data, null, 2) + '\n'
  if (!existsSync(file) || readFileSync(file, 'utf8') !== serialized) writeFileSync(file, serialized)
  const pkg = dirname(fileURLToPath(import.meta.resolve('billion-context/package.json')))
  const factory = (await import(pathToFileURL(join(pkg, 'dist/agent/billion-context.js')).href)).default
  if (typeof factory !== 'function') throw Error('Bili plugin unavailable')
  return factory
}
export function context(cfg: Config): ExtensionFactory {
  const running = cfg.compaction === 'billion' ? 'billion-context ' + cfg.compressionPercent + '%' : 'pi'
  return (pi) =>
    pi.registerCommand('context', {
      description: 'pi | billion | status',
      async handler(args, ctx) {
        if (['pi', 'billion'].includes(args)) {
          save(cfg, { compaction: args })
          ctx.ui.notify('Restart lmtp to switch to ' + args)
        } else ctx.ui.notify(running)
      },
    })
}
