import { readFileSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ModelRuntime, type ExtensionFactory } from '@earendil-works/pi-coding-agent'
import { save } from '../src/preferences.js'
import { dir, type Config, type Threshold } from '../src/home.js'
import { atomic } from '../src/repository.js'

export function label(t: Threshold) {
  return t.type === 'tokens' ? t.value.toLocaleString('en-US') + ' tokens' : t.value + '%'
}
export function status(cfg: Config, key: string) {
  const override = cfg.compression.models[key]
  return (
    (key || 'No model') +
    ' · ' +
    (cfg.compaction === 'billion'
      ? 'Bili ' +
        label(override ?? cfg.compression.default) +
        ' · ' +
        (override ? 'model override' : 'default')
      : 'Pi')
  )
}
// Bili interprets numeric maxContextLimit as a fraction of its full pre-headroom window.
// Pin that denominator for absolute thresholds without changing Pi's model limits.
export function limits(t: Threshold, window = 200000) {
  if (t.type === 'percent') return { maxContextLimit: t.value + '%', modelContextLimit: '100%' }
  const modelContextLimit = Math.max(window, Math.ceil(t.value / 0.9))
  return { modelContextLimit, maxContextLimit: t.value / modelContextLimit }
}
type Route = { models: Record<string, { compress: ReturnType<typeof limits> }> }
async function routes({ default: fallback, models }: Config['compression']) {
  const providers: Record<string, Route> = {}
  if (fallback.type === 'percent' && !Object.keys(models).length) return providers
  const runtime = await ModelRuntime.create({
    authPath: join(dir('agent'), 'auth.json'),
    modelsPath: join(dir('agent'), 'models.json'),
  })
  try {
    for (const m of runtime.getModels()) {
      const rule = models[m.provider + '/' + m.id]
      if (!rule && fallback.type === 'percent') continue
      if (!/^https?:\/\//.test(m.baseUrl)) continue
      const route = (providers[m.baseUrl] ??= { models: Object.create(null) })
      if (rule || !route.models[m.id])
        route.models[m.id] = { compress: limits(rule ?? fallback, m.contextWindow) }
    }
  } finally {
    await runtime.dispose()
  }
  return providers
}
export async function compression(cfg: Config): Promise<ExtensionFactory | undefined> {
  if (cfg.compaction !== 'billion') return
  const file = process.env.BILI_CONFIG_FILE
  if (!file) throw Error('Missing Bili configuration path')
  const data = {
    autoUpdate: false,
    compress: limits(cfg.compression.default),
    providers: await routes(cfg.compression),
    pi: { subagents: false, inline: true },
    sessions: { dir: process.env.BILI_SESSIONS_DIR },
  }
  if (!existsSync(file) || readFileSync(file, 'utf8').trim() !== JSON.stringify(data, null, 2))
    atomic(file, data)
  const pkg = dirname(fileURLToPath(import.meta.resolve('billion-context/package.json')))
  const factory = (await import(pathToFileURL(join(pkg, 'dist/agent/billion-context.js')).href)).default
  if (typeof factory !== 'function') throw Error('Bili plugin unavailable')
  return factory
}
export function context(cfg: Config): ExtensionFactory {
  const running = { ...cfg }
  return (pi) =>
    pi.registerCommand('context', {
      description: 'pi | billion | status',
      async handler(args, ctx) {
        if (['pi', 'billion'].includes(args)) {
          save(cfg, { compaction: args })
          ctx.ui.notify('Restart lmtp to switch to ' + args)
        } else ctx.ui.notify(status(running, ctx.model ? ctx.model.provider + '/' + ctx.model.id : ''))
      },
    })
}
