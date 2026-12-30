import { SettingsManager, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent'
import { getSupportedThinkingLevels } from '@earendil-works/pi-ai'
import { stripTerminalSequences } from '@earendil-works/pi-tui'
import { graphStatus } from '../extensions/gortex.js'
import { runSearch } from '../extensions/search.js'
import { ask, model } from './common.js'
import { configuration, dir, type Config } from './home.js'
import { save } from './preferences.js'
import { modes, roles } from './roles.js'
import { endpoint, numberIn } from './settings-ui.js'
import type { NativeSettingsData, PluginKey } from './web-settings-types.js'

function plugins({ askUser, loop, teamKit, pstack, skillCreator }: Config) {
  return { askUser, loop, teamKit, pstack, skillCreator }
}

export function restartRequired(running: Config, saved = configuration()) {
  const keys = Object.keys(plugins(saved)) as PluginKey[]
  const restart: string[] = keys.filter((k) => running[k] !== saved[k])
  if (
    running.compaction !== saved.compaction ||
    JSON.stringify(running.compression) !== JSON.stringify(saved.compression)
  )
    restart.push('context')
  return restart
}

type Input = { action?: string; id?: string; text?: string; role?: string; model?: string; effort?: string }

// Save one field against the latest native configuration, preserving unrelated changes from the terminal.
export async function webSettings(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  cfg: Config,
  running: Config,
  sync: () => void,
  { action, id, text = '', role = '', model: override = '', effort: unit }: Input,
) {
  let saved = configuration()
  const available = ctx.modelRegistry.getAvailable()
  const models: Record<string, string[]> = Object.fromEntries(
    available.map((m) => [m.provider + '/' + m.id, getSupportedThinkingLevels(m)]),
  )
  const current = ctx.model ? ctx.model.provider + '/' + ctx.model.id : ''
  if (ctx.model && !models[current]) models[current] = getSupportedThinkingLevels(ctx.model)
  const key = action === 'preferences' ? id : action
  if (typeof text !== 'string' || typeof role !== 'string' || typeof override !== 'string')
    throw Error('Invalid input')
  const requireModel = (value: string) => {
    if (!Object.hasOwn(models, value)) throw Error('Unknown model')
    return value
  }
  const effort = (target: string, fallback: string) => {
    if (text !== fallback && !models[requireModel(target || current)].includes(text))
      throw Error('Unsupported effort')
    return text
  }
  const toggle = () => {
    if (text !== 'true' && text !== 'false') throw Error('Invalid switch value')
    return text === 'true'
  }
  const update = (patch: Partial<Config>) => {
    save(cfg, patch)
    saved = configuration()
    if (patch.search || patch.subagents || patch.gortex !== undefined) sync()
  }
  let result: NativeSettingsData['result']
  const a = saved.subagents
  const s = saved.search
  if (key && (key === 'gortex' || Object.hasOwn(plugins(saved), key))) update({ [key]: toggle() })
  else if (key)
    switch (key) {
      case 'main':
      case 'mainEffort': {
        const defaults = SettingsManager.create(ctx.cwd, dir('agent'))
        if (key === 'main') {
          const m = model(ctx, requireModel(text))
          if (!(await pi.setModel(m))) throw Error('Model unavailable')
          defaults.setDefaultModelAndProvider(m.provider, m.id)
        } else {
          if (!models[requireModel(current)].includes(text)) throw Error('Invalid thinking level')
          pi.setThinkingLevel(text as ReturnType<typeof pi.getThinkingLevel>)
          defaults.setDefaultThinkingLevel(pi.getThinkingLevel())
        }
        await defaults.flush()
        break
      }
      case 'testModel':
        await ask(ctx, requireModel(text), 'Reply OK', 'ping', AbortSignal.timeout(25000)).catch(() => {
          throw Error('Model test failed')
        })
        result = { source: text }
        break
      case 'enabled':
      case 'autoCleanup':
      case 'showTasks':
        update({ subagents: { ...a, [key]: toggle() } })
        break
      case 'max':
        update({ subagents: { ...a, max: numberIn(text, 1, 64) } })
        break
      case 'model':
        update({ subagents: { ...a, model: text && requireModel(text), effort: 'inherit' } })
        break
      case 'effort':
        update({ subagents: { ...a, effort: effort(a.model, 'inherit') } })
        break
      case 'isolation':
        if (!modes.includes(text)) throw Error('Invalid isolation')
        update({ subagents: { ...a, isolation: text } })
        break
      case 'roleModel':
      case 'roleEffort':
      case 'roleIsolation':
      case 'roleReset': {
        const profile = roles(saved).get(role)
        if (!profile || !/^[a-z][a-z0-9_-]*$/.test(role)) throw Error('Unknown role')
        const next = { ...a.roles[role] }
        if (key === 'roleModel') {
          if (text) next.model = requireModel(text)
          else delete next.model
          delete next.effort
        } else if (key === 'roleEffort') {
          if (text) next.effort = effort(profile.model || a.model, 'inherit')
          else delete next.effort
        } else if (key === 'roleIsolation') {
          if (!modes.includes(text)) throw Error('Invalid isolation')
          next.isolation = text
        }
        const profiles = { ...a.roles, [role]: next }
        if (key === 'roleReset' || !Object.keys(next).length) delete profiles[role]
        update({ subagents: { ...a, roles: profiles } })
        break
      }
      case 'searchEnabled':
        update({ search: { ...s, enabled: toggle() } })
        break
      case 'searchEngine':
        if (!['brave', 'searxng'].includes(text)) throw Error('Unknown search engine')
        update({ search: { ...s, engine: text } })
        break
      case 'searchModel':
        update({ search: { ...s, model: text && requireModel(text), effort: 'default' } })
        break
      case 'searchEffort':
        update({ search: { ...s, effort: effort(s.model, 'default') } })
        break
      case 'searchUrl':
        update({ search: { ...s, searxngUrl: text ? endpoint(text) : '' } })
        break
      case 'braveKey':
        if (/[\s\x00-\x1f]/.test(text)) throw Error('Invalid key')
        update({ search: { ...s, apiKey: text } })
        break
      case 'testEngine':
      case 'testSearch': {
        const opts = key === 'testEngine' ? { ...s, model: '' } : s
        let fallback = false
        const response = await runSearch(
          ctx,
          opts,
          'Node.js official website',
          2,
          new AbortController().signal,
          () => {
            fallback = true
          },
        ).catch(() => {
          throw Error('Search test failed')
        })
        result = {
          source: fallback || !opts.model ? opts.engine : opts.model,
          fallback,
          empty: response === '[]',
        }
        break
      }
      case 'compaction':
        if (!['pi', 'billion'].includes(text)) throw Error('Unknown compression engine')
        update({ compaction: text })
        break
      case 'threshold':
      case 'restore': {
        const compression = structuredClone(saved.compression)
        if (override && !Object.hasOwn(compression.models, override)) requireModel(override)
        if (key === 'restore') delete compression.models[override]
        else {
          if (unit !== 'tokens' && unit !== 'percent') throw Error('Invalid threshold unit')
          const rule = {
            type: unit,
            value: numberIn(text, 1, unit === 'percent' ? 90 : Number.MAX_SAFE_INTEGER),
          } as const
          if (override) compression.models[override] = rule
          else compression.default = rule
        }
        update({ compression })
        break
      }
      case 'graphStatus':
      case 'graphRefresh': {
        const status = await graphStatus(ctx.cwd, key === 'graphRefresh').catch(() => {
          throw Error('Gortex unavailable')
        })
        result = {
          version: status.version,
          service: stripTerminalSequences(status.service).trim(),
          repositories: stripTerminalSequences(status.repositories).trim().split('\n'),
        }
        break
      }
      default:
        throw Error('Unknown setting')
    }

  const { gortex, search, subagents, compaction, compression } = saved
  // Keep the old scalar protocol for installed clients.
  if (action !== 'preferences')
    return {
      ...plugins(saved),
      gortex,
      max: subagents.max,
      model: subagents.model,
      models: Object.keys(models),
    }
  const main = ctx.model ? ctx.model.provider + '/' + ctx.model.id : ''
  const { enabled, max, isolation, autoCleanup, showTasks } = subagents
  return {
    loaded: plugins(running),
    plugins: plugins(saved),
    restart: restartRequired(running, saved),
    gortex,
    agents: {
      enabled,
      max,
      isolation,
      autoCleanup,
      showTasks,
      model: subagents.model,
      effort: subagents.effort,
      roles: Object.fromEntries(
        Array.from(roles(saved), ([name, { model, effort, isolation }]) => [
          name,
          { model, effort, isolation },
        ]),
      ),
      overridden: Object.keys(subagents.roles),
    },
    search: {
      enabled: search.enabled,
      model: search.model,
      engine: search.engine,
      effort: search.effort,
      hasKey: !!search.apiKey,
      searxngUrl: search.searxngUrl,
    },
    running: {
      engine: running.compaction,
      threshold: running.compression.models[main] ?? running.compression.default,
    },
    compaction,
    compression,
    models,
    main,
    effort: pi.getThinkingLevel(),
    result,
  } satisfies NativeSettingsData
}
