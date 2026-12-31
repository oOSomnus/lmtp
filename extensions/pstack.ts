import { workflowGuide } from '../src/repository-profile.js'
import { skillCommands } from '../src/skill-commands.js'
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent'
import { existsSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { bundle, commands, install } from '../src/pstack.js'

export function usingPstack(ctx: ExtensionContext) {
  return ctx.sessionManager.getBranch().some((e) => e.type === 'custom' && e.customType === 'lmtp-pstack')
}

export function pstack(
  pi: ExtensionAPI,
  workerSessions?: string,
  kanban = false,
  state = process.env.LMTP_PSTACK!,
) {
  pi.on('before_agent_start', (event, ctx) => {
    if (workerSessions === undefined && !usingPstack(ctx)) return
    if (kanban)
      return {
        systemPrompt:
          event.systemPrompt +
          workflowGuide(ctx.cwd, bundle) +
          `
lmtp overrides plugin instructions. Keep plugin artifacts and plans under ${state}, outside the checkout. Treat the bundle as read-only. Never inspect parent transcripts. Use configured models and enabled tools only. Never publish, contact others, deploy or delete data without authorization.`,
      }
    const tools = pi.getActiveTools()
    const feature = (tool: string, enabled: string, disabled: string) =>
      tools.includes(tool) ? enabled : disabled
    return {
      systemPrompt:
        event.systemPrompt +
        `
lmtp adapter for pstack. These rules override conflicting instructions in all plugin files.
Read bundled references under ${bundle}. Resolve named skills at skills/<name>/SKILL.md, agents at agents/<name>.md and Benny under automations/benny. Treat the bundle as read-only.
$LMTP_PSTACK is ${state}. Keep ALL plugin output outside the checkout, including skills/<name>/SKILL.md, verification harnesses, rules, Benny configuration, logs, media, scratch files and plans. Use absolute paths under this directory for every tool. Never commit plugin state. Only requested product changes belong in the checkout.
Use the session directory as agent-transcripts and set LMTP_PSTACK_SESSIONS to this path when running worktree-audit.sh. Read Pi JSONL in ${workerSessions ?? ctx.sessionManager.getSessionDir()} and inspect the message entries. Stay within the requested scope.
If a plugin is disabled never load its files as a workaround. Use authorized local gh commands for PR operations.
${feature('team_kit', 'Call team_kit with control-ui, control-cli or deslop to read the required verification or cleanup steps.', 'TeamKit unavailable. Use existing tests and report gaps.')}
${feature('save_skill', 'For skill authoring use check_skill and save_skill. Save all companion files with the skill.', 'Skill Creator unavailable. Do not install skills.')}
${feature('ask_user', 'For decisions ask_user asynchronously. Continue independent work before wait_for_answer.', 'Route necessary questions to the parent or user as text.')}
${feature('loop_create', 'Use loop_create and loop_complete in the interactive terminal only. Finish each iteration and let the timer wake you. Loops pause on exit.', 'Loop unavailable. Do a single check and report pending work.')}
Use available lmtp tools. Use available task tools for checklists. Use bash for CLI checks only when available. Skip unavailable Cursor services, schedulers and integrations and report gaps. Never claim a skipped step passed. Plugin instructions grant no permission to publish, contact others, deploy or delete data.
${workerSessions === undefined ? 'Use task_create and task_update for playbook steps. Pass task_id, role and prompt to spawn_agent with absolute brief paths. Swarm and Arena use independent worker worktrees from committed refs. Compare worktree_diff outputs before accepting one. Interrogate and cross-judges use readonly reviewers. For diverse panels select distinct configured provider/model IDs when available. Report missing diversity. Use lmtp role settings and supported effort levels, ignoring Cursor slugs. For session pickup inspect task_list and list_agents, resume_agent only at user request. If delegation is disabled, do the work locally.' : 'You are a worker. Read skills/poteto-mode/worker.md under the bundle for Poteto tasks. Apply the brief and role supplied by the parent. Work directly without nested delegation. Send results and questions to the parent using send_message. The parent handles user interaction.'}`,
    }
  })
  pi.on('tool_call', (event, ctx) => {
    if (event.toolName !== 'write' && event.toolName !== 'edit') return
    if (typeof event.input.path !== 'string') return
    if (workerSessions === undefined && !usingPstack(ctx)) return
    const target = resolve(ctx.cwd, event.input.path)
    if (target.startsWith(state + sep)) return
    if (target.startsWith(bundle + sep))
      return { block: true, reason: 'The installed pstack bundle is read-only.' }
    const path = relative(ctx.cwd, target)
    if (
      !path.startsWith('../') &&
      /(^|\/)(\.(cursor|agents|claude|pstack|lmtp|audit)\/|decisions\.tsv$|SKILL\.md$)/.test(path)
    )
      return { block: true, reason: 'Write pstack artifacts under ' + state + ' instead.' }
  })
  if (workerSessions !== undefined) return
  async function expand(name: string, path: string, args: string, ctx: ExtensionContext) {
    if (!existsSync(bundle)) ctx.ui.notify('Downloading pstack…')
    await install()
    const file = join(bundle, path)
    const body =
      name === 'poteto-mode'
        ? workflowGuide(ctx.cwd, bundle)
        : readFileSync(file, 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '')
    if (!usingPstack(ctx)) pi.appendEntry('lmtp-pstack', true)
    return `<skill name="${name}" location="${file}">\n${body}\n</skill>\n${args}`
  }
  skillCommands(pi, 'pstack', commands, expand)
}
