import { expose, registeredFeatures } from '../src/web.js'
import { restartRequired, webSettings } from '../src/web-settings.js'
import { label, status } from './context.js'
import { roles, modes } from '../src/roles.js'
import { SettingsManager, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent'
import { dir, type Config } from '../src/home.js'
import { save } from '../src/preferences.js'
import {
  attachSettings,
  groups,
  menu,
  field,
  endpoint,
  keyField,
  numberIn,
  type Group,
} from '../src/settings-ui.js'
import { levels, manage, selectModel, testModel } from '../src/providers.js'
import { configureMemory } from '../src/memory-settings.js'
import { repo, preferences } from '../src/repository.js'
import { settings } from '../src/hindsight.js'
import { model } from '../src/common.js'
import { SearxError } from '../src/searxng.js'
import { runSearch } from './search.js'
import { graphInfo } from './gortex.js'
import type { memory } from './memory.js'

const on = (v: boolean) => (v ? 'On' : 'Off')
export function settingsExtension(
  pi: ExtensionAPI,
  cfg: Config,
  command: NonNullable<ReturnType<typeof memory>>,
) {
  const running = { ...cfg }

  let detach: (() => void) | undefined
  let available: string[] = []
  function sync() {
    const enabled: Record<string, boolean> = {
      web_search: cfg.search.enabled,
      web_fetch: cfg.search.enabled,
      gortex: cfg.gortex,
      spawn_agent: cfg.subagents.enabled,
      resume_agent: cfg.subagents.enabled,
      list_roles: cfg.subagents.enabled,
    }
    const rest = pi.getActiveTools().filter((t) => !Object.hasOwn(enabled, t))
    pi.setActiveTools([...rest, ...available.filter((t) => enabled[t])])
  }
  pi.on('session_start', (_, ctx) => {
    available = pi.getActiveTools()
    sync()
    if (ctx.mode === 'tui') detach = attachSettings((group) => open(ctx, group))
  })
  pi.on('session_shutdown', () => detach?.())
  expose(pi, 'settings', (ctx, input) => webSettings(pi, ctx, cfg, running, sync, input))
  expose(pi, 'capabilities', (ctx) => ({
    features: registeredFeatures(ctx),
    restart: restartRequired(running),
  }))
  pi.registerCommand('lmtp-settings', { description: 'Configure lmtp', handler: (_, ctx) => open(ctx) })
  return open
  async function open(ctx: ExtensionContext, initial?: Group) {
    const { ui } = ctx
    if (ctx.mode !== 'tui' || !ctx.hasUI) {
      ui.notify('Settings require an interactive terminal', 'error')
      return
    }
    for (;;) {
      const group = initial ?? groups[await menu(ui, 'lmtp', [...groups])]
      if (!group) return
      try {
        while (await edit(ctx, group)) {}
      } catch {
        ui.notify(
          'Could not complete the action. Check the values, credentials and service availability.',
          'error',
        )
      }
      if (initial) return
    }
  }
  async function edit(ctx: ExtensionContext, group: Group) {
    const { ui } = ctx
    const { search: s, subagents: a } = cfg
    const main = ctx.model ? ctx.model.provider + '/' + ctx.model.id : ''
    const choose = (...rows: string[]) => menu(ui, group, rows)
    switch (group) {
      case 'Models & Providers': {
        const n = await choose(
          'Main model · ' + (main || 'Choose'),
          'Effort · ' + pi.getThinkingLevel(),
          'Custom providers',
          'Test model',
        )
        if (n < 0) return false
        if (n === 2) await manage(ctx)
        if (n === 3) await testModel(ctx)
        if (n === 0 || n === 1) {
          const defaults = SettingsManager.create(ctx.cwd, dir('agent'))
          if (n === 0) {
            const key = await selectModel(ctx, main)
            if (!key) return true
            const m = model(ctx, key)
            if (!(await pi.setModel(m))) throw Error()
            defaults.setDefaultModelAndProvider(m.provider, m.id)
          } else {
            if (!main) {
              ui.notify('Choose a model first')
              return true
            }
            const level = await ui.select('Effort', levels(ctx, main))
            if (!level) return true
            pi.setThinkingLevel(level as ReturnType<typeof pi.getThinkingLevel>)
            defaults.setDefaultThinkingLevel(pi.getThinkingLevel())
          }
          await defaults.flush()
        }
        break
      }
      case 'Web Search': {
        const brave = s.engine === 'brave'
        const n = await choose(
          'Enabled · ' + on(s.enabled),
          'Search model · ' + (s.model || 'Engine only'),
          ...(s.model ? ['Effort · ' + s.effort] : []),
          'Fallback · ' + s.engine,
          brave
            ? 'Brave key · ' + (s.apiKey ? '••••••••' : 'Unset')
            : 'SearXNG · ' + (s.searxngUrl || 'Built-in (Auto)'),
          'Test search',
          'Test engine',
        )
        if (n < 0) return false
        const next = { ...s }
        if (n === 0) next.enabled = !s.enabled
        if (n === 1) {
          next.model = (await selectModel(ctx, s.model, 'Engine only')) ?? s.model
          if (next.model !== s.model) next.effort = 'default'
        }
        if (s.model && n === 2)
          next.effort = (await ui.select('Effort', ['default', ...levels(ctx, s.model)])) || s.effort
        const action = n - (s.model ? 3 : 2)
        if (action === 0) next.engine = brave ? 'searxng' : 'brave'
        if (action === 1 && brave) next.apiKey = (await keyField(ui, s.apiKey)) ?? s.apiKey
        if (action === 1 && !brave) {
          const url = await field(ui, 'SearXNG URL (leave blank for built-in)', s.searxngUrl)
          if (url !== undefined) next.searxngUrl = url ? endpoint(url) : ''
        }
        if (action >= 2) {
          if (action === 3) next.model = ''
          if (!brave && !next.searxngUrl && !next.model)
            ui.notify('Starting local SearXNG. First use downloads dependencies.')
          let failure = ''
          try {
            const answer = await runSearch(
              ctx,
              next,
              'Node.js official website',
              2,
              new AbortController().signal,
              (reason) => {
                failure = s.model + ' · ' + reason + '\n'
              },
            )
            const source = failure || !next.model ? s.engine : next.model
            ui.notify(failure + source + (answer === '[]' ? ' · No results' : ' · Search succeeded'))
          } catch (error) {
            if (error instanceof SearxError) {
              ui.notify(failure + error.message, 'error')
              break
            }
            const configured = !brave || s.apiKey
            const status =
              error instanceof Error && /^Search HTTP \d+$/.test(error.message)
                ? error.message
                : 'Search failed'
            ui.notify(failure + s.engine + ' · ' + (configured ? status : 'Engine not configured'), 'error')
          }
        } else if (JSON.stringify(s) !== JSON.stringify(next)) {
          save(cfg, { search: next })
          sync()
        }
        break
      }
      case 'Subagents': {
        const n = await choose(
          'Enabled · ' + on(a.enabled),
          'Model · ' + (a.model || 'Inherit'),
          'Effort · ' + a.effort,
          'Max agents · ' + a.max,
          'Default isolation · ' + a.isolation,
          'Role overrides',
          'Clean unused worktrees · ' + on(a.autoCleanup),
          'Task progress · ' + on(a.showTasks),
        )
        if (n < 0) return false
        const next = { ...a }
        if (n === 0) next.enabled = !a.enabled
        if (n === 1) {
          next.model = (await selectModel(ctx, a.model, 'Inherit')) ?? a.model
          if (next.model !== a.model) next.effort = 'inherit'
        }
        if (n === 2)
          next.effort = (await ui.select('Effort', ['inherit', ...levels(ctx, a.model)])) || a.effort
        if (n === 3) {
          const v = await field(ui, 'Max agents (1–64)', String(a.max))
          if (v !== undefined) next.max = numberIn(v, 1, 64)
        }
        if (n === 4) next.isolation = (await ui.select('Default isolation', modes)) ?? a.isolation
        if (n === 5) {
          const profiles = roles(cfg)
          const name = await ui.select('Role', [...profiles.keys()])
          if (!name) return true
          const current = profiles.get(name)!
          const role = { ...a.roles[name] }
          const option = await menu(ui, name, [
            'Model · ' + (current.model || 'Default'),
            'Effort · ' + (current.effort || 'Default'),
            'Isolation · ' + (current.isolation || a.isolation),
            'Reset overrides',
          ])
          if (option === 0) {
            const key = await selectModel(ctx, current.model || '', 'Default')
            if (key === undefined) return true
            if (key) role.model = key
            else delete role.model
            delete role.effort
          }
          if (option === 1) {
            const effort = await ui.select('Effort', [
              'Default',
              'inherit',
              ...levels(ctx, current.model || a.model),
            ])
            if (effort === 'Default') delete role.effort
            else if (effort) role.effort = effort
          }
          if (option === 2) role.isolation = (await ui.select('Isolation', modes)) ?? role.isolation
          next.roles = { ...a.roles, [name]: role }
          if (option === 3 || !Object.keys(role).length) delete next.roles[name]
        }
        if (n === 6) next.autoCleanup = !a.autoCleanup
        if (n === 7) next.showTasks = !a.showTasks
        if (JSON.stringify(a) !== JSON.stringify(next)) {
          save(cfg, { subagents: next })
          sync()
        }
        break
      }
      case 'Memory':
      case 'Dreaming': {
        const r = repo(ctx.cwd)
        const prefs = r && preferences(r, cfg)
        const { llm } = settings().cfg
        const dream = group === 'Dreaming'
        const rows = dream
          ? ['Auto dream · ' + on(!!prefs?.auto), 'Dream branch', 'Dream global', 'Status']
          : [
              'Repository memory · ' + on(!!prefs?.enabled),
              'Hindsight · ' + (llm.model || 'Configure'),
              'Status',
              'Promote branch',
              'Clear branch…',
              'Manage repository memory',
            ]
        const n = await menu(ui, group + ' · ' + (r?.branch || 'Requires a named Git branch'), rows)
        if (n < 0) return false
        if (!dream && n === 1) {
          await configureMemory(ctx)
          break
        }
        if (!r || !prefs) {
          ui.notify('Requires a named Git branch')
          break
        }
        if (repo(ctx.cwd)?.local !== r.local) throw Error()
        const args = dream
          ? [prefs.auto ? 'off' : 'on', '', 'global', 'status']
          : [prefs.enabled ? 'off' : 'on', '', 'status', 'promote', 'clear', 'manage']
        try {
          const result = await command(ctx, dream ? 'dream' : 'memory', args[n])
          if (args[n] === 'status') await ui.select(result, ['Back'])
          else ui.notify(result)
        } catch (e) {
          await ui.select(String(e), ['Back'])
        }
        break
      }
      case 'Context Compression': {
        const { default: fallback, models } = cfg.compression
        const keys = Object.keys(models).sort()
        const n = await menu(ui, 'Running · ' + status(running, main) + ' · changes require restart', [
          'Bili · ' + on(cfg.compaction === 'billion'),
          'Default threshold · ' + label(fallback),
          '＋ Add model override',
          ...keys.map((k) => k + ' · ' + label(models[k])),
        ])
        if (n < 0) return false
        if (!n) {
          save(cfg, { compaction: cfg.compaction === 'billion' ? 'pi' : 'billion' })
          break
        }
        const key = n === 1 ? '' : n === 2 ? await selectModel(ctx, main) : keys[n - 3]
        if (key === undefined) break
        const current = models[key] ?? fallback
        const type = await ui.select(key || 'Default threshold', [
          'Percent',
          'Tokens',
          ...(models[key] ? ['Restore default'] : []),
        ])
        if (!type) break
        const next = { ...cfg.compression, models: { ...models } }
        if (type === 'Restore default') delete next.models[key]
        else {
          const unit = type === 'Percent' ? 'percent' : 'tokens'
          const v = await field(
            ui,
            unit === 'percent' ? 'Threshold % (1–90)' : 'Threshold in tokens',
            unit === current.type ? String(current.value) : '',
          )
          if (v === undefined) break
          const value = numberIn(v, 1, unit === 'percent' ? 90 : Number.MAX_SAFE_INTEGER)
          if (key) next.models[key] = { type: unit, value }
          else next.default = { type: unit, value }
        }
        save(cfg, { compression: next })
        break
      }
      case 'AskUser':
      case 'Loop':
      case 'TeamKit':
      case 'Skill Creator': {
        const key = (
          { AskUser: 'askUser', Loop: 'loop', TeamKit: 'teamKit', 'Skill Creator': 'skillCreator' } as const
        )[group]
        if ((await choose('Enabled · ' + on(cfg[key]))) < 0) return false
        save(cfg, { [key]: !cfg[key] })
        ui.notify('Restart lmtp to apply the ' + group + ' setting')
        break
      }
      case 'pstack': {
        if ((await choose('Enabled · ' + on(cfg.pstack))) < 0) return false
        save(cfg, { pstack: !cfg.pstack })
        ui.notify('Restart lmtp to apply the pstack setting')
        break
      }
      case 'Gortex': {
        const n = await choose('Enabled · ' + on(cfg.gortex), 'Service and index status', 'Refresh index')
        if (n < 0) return false
        if (!n) {
          save(cfg, { gortex: !cfg.gortex })
          sync()
        } else ui.notify(await graphInfo(ctx.cwd, n === 2))
        break
      }
    }
    return true
  }
}
