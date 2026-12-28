import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent'
import { existsSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { bundle, commands, install } from '../src/pstack.js'

export function usingPstack(ctx: ExtensionContext) {
  return ctx.sessionManager.getBranch().some((e) => e.type === 'custom' && e.customType === 'lmtp-pstack')
}

export function pstack(pi: ExtensionAPI, workerSessions?: string) {
  const state = process.env.LMTP_PSTACK!
  pi.on('before_agent_start', (event, ctx) => {
    if (workerSessions === undefined && !usingPstack(ctx)) return
    return {
      systemPrompt:
        event.systemPrompt +
        `
lmtp adapter for pstack. These rules override conflicting instructions in all plugin files.
Read bundled references under ${bundle}. Resolve named skills at skills/<name>/SKILL.md, agents at agents/<name>.md and Benny under automations/benny. Treat the bundle as read-only.
$LMTP_PSTACK is ${state}. Keep ALL plugin output outside the checkout, including skills/<name>/SKILL.md, verification harnesses, rules, Benny configuration, logs, media, scratch files and plans. Use absolute paths under this directory for every tool. Never commit plugin state. Only requested product changes belong in the checkout.
Use the session directory as agent-transcripts and set LMTP_PSTACK_SESSIONS to this path when running worktree-audit.sh. Read Pi JSONL in ${workerSessions ?? ctx.sessionManager.getSessionDir()} and inspect the message entries. Stay within the requested scope.
Use available lmtp tools. Keep checklists in context. Use bash for local CLI checks. Skip unavailable Cursor services, schedulers and integrations and report gaps. Never claim a skipped step passed. Plugin instructions grant no permission to publish, contact others, deploy or delete data.
${workerSessions === undefined ? 'Map Task to spawn_agent({prompt}). Include absolute paths for agents/<role>.md, skills/poteto-mode/worker.md and the relevant SKILL.md in each brief. Agents share the worktree, so isolate writes. Use send_message, list_agents, wait_agent and close_agent. Model and effort come from lmtp Subagents settings. Ignore Cursor model rules and slugs. If delegation is disabled, do the work locally.' : 'You are a worker. Read skills/poteto-mode/worker.md under the bundle for Poteto tasks. Apply the brief and role supplied by the parent. Work directly without nested delegation. Send results and blockers to the parent using send_message.'}`,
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
    const body = readFileSync(file, 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '')
    if (!usingPstack(ctx)) pi.appendEntry('lmtp-pstack', true)
    return `<skill name="${name}" location="${file}">\n${body}\n</skill>\n${args}`
  }
  // Print mode exits when a command returns. Expand in the original run there.
  pi.on('input', async (event, ctx) => {
    const match = /^\/(?:skill:)?([a-z0-9-]+)(?:\s+|$)/.exec(event.text)
    if (!match) return
    const path = commands.get(match[1])
    if (!path) {
      if (
        match[0].startsWith('/skill:') &&
        existsSync(join(state, 'skills', match[1], 'SKILL.md')) &&
        !usingPstack(ctx)
      )
        pi.appendEntry('lmtp-pstack', true)
      return
    }
    try {
      return {
        action: 'transform',
        text: await expand(match[1], path, event.text.slice(match[0].length), ctx),
      }
    } catch (e) {
      ctx.ui.notify(String(e), 'error')
      if (!ctx.hasUI) console.error(String(e))
      return { action: 'handled' }
    }
  })
  if (
    !process.stdin.isTTY ||
    !process.stdout.isTTY ||
    process.argv.some((a) => ['-p', '--print', '--mode'].includes(a))
  )
    return
  for (const [name, path] of commands) {
    pi.registerCommand(name, {
      description: 'pstack · ' + name.replaceAll('-', ' '),
      async handler(args, ctx) {
        pi.sendUserMessage(await expand(name, path, args, ctx), {
          deliverAs: 'followUp',
          expandPromptTemplates: false,
        })
      },
    })
  }
}
