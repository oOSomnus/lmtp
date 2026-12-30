import { gitPanel } from './web-git.js'
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent'
import { configuration, dir } from './home.js'
import { save } from './preferences.js'
import { join } from 'node:path'
import { workspace } from './pstack.js'

type Input = {
  id: string
  text: string
  revision: number
  action: string
  cwd?: string
  model?: string
  effort?: string
  branch?: string
  after?: number
  before?: number
  limit?: number
  includeArchived?: boolean
  offset?: number
  role: string
  isolation: string
  answers: { selected: string[]; custom?: string }[]
}
type Operation = (ctx: ExtensionContext, input: Input) => unknown
const sessions = new Map<string, Map<string, (input: Input) => unknown>>()
const enabled = new WeakSet<ExtensionAPI>()
export function webEnabled(pi: ExtensionAPI) {
  return enabled.has(pi)
}
// pi-web's session-liveness protocol prevents an idle chat from evicting background work.
type Liveness = {
  register(provider: { sessionId: string; name: string; isActive: () => boolean }): () => void
}
export function expose(pi: ExtensionAPI, name: string, run: Operation, isActive?: () => boolean) {
  if (!enabled.has(pi)) return
  let remove: (() => void) | undefined
  pi.on('session_start', (_, ctx) => {
    const id = ctx.sessionManager.getSessionId()
    remove?.()
    const registry = Reflect.get(globalThis, Symbol.for('@agegr/pi-web/session-liveness/v1')) as
      Liveness | undefined
    const unregister = isActive
      ? registry?.register({ sessionId: id, name: 'lmtp-' + name, isActive })
      : undefined
    const handlers = sessions.get(id) ?? new Map()
    sessions.set(id, handlers)
    const handler = (input: Input) => run(ctx, input)
    handlers.set(name, handler)
    remove = () => {
      unregister?.()
      if (handlers.get(name) === handler) handlers.delete(name)
      if (!handlers.size && sessions.get(id) === handlers) sessions.delete(id)
    }
  })
  pi.on('session_shutdown', () => remove?.())
}
export async function dispatch(session: string, name: string, input: Input) {
  const handler = sessions.get(session)?.get(name)
  if (!handler) throw Error('Open an active LMTP session with this extension enabled.')
  return (await handler(input)) ?? null
}
let routed = false
export async function resources(cwd: string, trusted?: (target: string) => boolean) {
  const { plugins } = await import('./plugins.js')
  const cfg = configuration()
  // Next runs the agents in a different process from the CLI launcher.
  if (cfg.compaction === 'billion' && !routed && process.env.LMTP_WEB_MODULE) {
    routed = true
    const { routeBiliDiagnostics } = await import('./terminal.js')
    console.error = routeBiliDiagnostics(join(dir('bili'), 'diagnostics.log'), console.error)
  }
  const state = workspace(cwd)
  const factories = await plugins(cfg, false, state, trusted)
  return {
    state,
    skills: [dir('agent', 'skills'), join(state, 'skills')],
    factories: factories.map((ext) => ({
      ...ext,
      factory: async (pi: ExtensionAPI) => {
        enabled.add(pi)
        if (ext.name === 'Settings') expose(pi, 'git', (ctx, input) => gitPanel(ctx.cwd, input))
        if (ext.name === 'Settings')
          expose(pi, 'settings', (ctx, input) => {
            const key = input.action
            if (key === 'max') {
              const max = Number(input.text)
              if (!Number.isSafeInteger(max) || max < 1 || max > 64) throw Error('Invalid agent limit')
              save(cfg, { subagents: { ...cfg.subagents, max } })
            } else if (key === 'model')
              save(cfg, { subagents: { ...cfg.subagents, model: input.text.trim(), effort: 'inherit' } })
            else if (['gortex', 'askUser', 'pstack', 'loop', 'skillCreator', 'teamKit'].includes(key)) {
              save(cfg, { [key]: input.text === 'true' })
            }
            const { gortex, askUser, pstack, loop, skillCreator, teamKit, subagents } = cfg
            return {
              gortex,
              askUser,
              pstack,
              loop,
              skillCreator,
              teamKit,
              max: subagents.max,
              model: subagents.model,
              models: ctx.modelRegistry.getAvailable().map((m) => m.provider + '/' + m.id),
            }
          })
        return ext.factory(pi)
      },
    })),
  }
}
