import { kanban } from '../extensions/kanban.js'
import { save } from './preferences.js'
import { chooseLogo, startupHeader } from './header.js'
import { skillCreator } from '../extensions/skill-creator.js'
import { teamKit } from '../extensions/team-kit.js'
import { loop } from '../extensions/loop.js'
import { questions } from '../extensions/questions.js'
import type { Activity } from './session-data.js'
import { pstack } from '../extensions/pstack.js'
import { settingsExtension } from '../extensions/settings.js'
import type { ExtensionFactory, InlineExtension } from '@earendil-works/pi-coding-agent'
import type { Config } from './home.js'
import { search } from '../extensions/search.js'
import { memory } from '../extensions/memory.js'
import { gortex } from '../extensions/gortex.js'
import { compression, context } from '../extensions/context.js'
import { subagents } from '../extensions/subagents.js'

export async function plugins(
  cfg: Config,
  showStartup = true,
  state?: string,
  trusted?: (target: string) => boolean,
): Promise<Exclude<InlineExtension, ExtensionFactory>[]> {
  let bili: ExtensionFactory | undefined
  try {
    bili = await compression(cfg)
  } catch (error) {
    cfg.compaction = 'pi'
    console.error('Bili unavailable. Using pi compaction.', error)
  }
  let open: ReturnType<typeof settingsExtension> | undefined
  const factories: Exclude<InlineExtension, ExtensionFactory>[] = []
  const loaded = new Set<string>()
  function add(name: string, factory: ExtensionFactory, label = name) {
    factories.push({
      name,
      hidden: true,
      async factory(pi) {
        await factory(pi)
        loaded.add(label)
      },
    })
  }

  add('WebSearch', (pi) => search(pi, cfg.search))
  const activity: Activity = { waiting: new Set() }
  if (cfg.askUser) add('AskUser', (pi) => questions(pi, activity))
  if (cfg.loop) add('Loop', (pi) => loop(pi, activity))
  add(
    'Settings',
    (pi) => {
      open = settingsExtension(pi, cfg, memory(pi, cfg, false, activity)!)
      pi.registerCommand('logo', {
        description: 'Preview and save LMTP lettering and colors',
        async handler(_, ctx) {
          if (!ctx.hasUI || ctx.mode !== 'tui') return
          const logo = await chooseLogo(ctx.ui, cfg.logo)
          if (!logo) return
          save(cfg, { logo })
          if (showStartup) ctx.ui.setHeader((_tui, theme) => startupHeader(theme, cfg.logo))
          ctx.ui.notify('Logo saved · ' + logo.font + ' / ' + logo.palette)
        },
      })
      pi.on('session_start', (event, ctx) => {
        if (showStartup && ctx.mode === 'tui' && ctx.hasUI) {
          ctx.ui.setHeader((_tui, theme) => startupHeader(theme, cfg.logo))
          if (event.reason === 'startup') ctx.ui.notify('[Extensions]\n ' + [...loaded].join(', '))
        }
      })
    },
    'Settings, Memory',
  )
  add('Subagents', (pi) => {
    subagents(pi, cfg, activity, bili, (ctx) => open?.(ctx, 'Subagents'))
  })
  add('Kanban', (pi) => kanban(pi, cfg, bili, trusted))
  add('Gortex', gortex)
  if (cfg.teamKit) add('TeamKit', (pi) => teamKit(pi, state))
  if (cfg.skillCreator) add('Skill Creator', (pi) => skillCreator(pi, state))
  if (cfg.pstack) add('pstack', (pi) => pstack(pi, undefined, false, state))
  if (bili) add('BillionContext', bili)
  add('Context', context(cfg))
  return factories
}
