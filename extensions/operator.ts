import {
  createAgentSession,
  createBashToolDefinition,
  DefaultResourceLoader,
  SessionManager,
  type ExtensionAPI,
  type ExtensionContext,
  type ExtensionFactory,
} from '@earendil-works/pi-coding-agent'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Type } from 'typebox'
import { isCheck, type Board, type Job, type Letter } from '../src/kanban.js'
import { dir, type Config } from '../src/home.js'
import { bundle, install, skillPaths, workspace } from '../src/pstack.js'
import { buildOperatorInput, catalogFromSkills } from '../src/skill-references.js'
import type { Task } from '../src/tasks.js'
import { result } from '../src/common.js'
import type { Activity } from '../src/session-data.js'
import { memory } from './memory.js'
import { pstack } from './pstack.js'
import { subagents } from './subagents.js'
import { search } from './search.js'
import { teamKit } from './team-kit.js'
import { question } from './questions.js'
import { context } from './context.js'

export function implementationBash(command: string): boolean {
  const c = command.trim()
  if (!c) return false
  if (/(^|[;&|]\s*)(rm|mv|cp|touch|mkdir|tee|patch|apply|chmod|chown|ln|truncate|dd)\b/.test(c)) return true
  if (/(^|[^<])>{1,2}(?!&)/.test(c)) return true
  if (/\bsed\s+[^\n]*-i\b/.test(c)) return true
  if (
    /\bgit\s+(?:add|commit|checkout|switch|reset|merge|rebase|apply|stash|worktree|restore|clean|pull|push)\b/.test(
      c,
    )
  )
    return true
  if (/\b(?:npm|pnpm|yarn|bun)\s+(?:test|run|install|ci|exec|build|publish)\b/.test(c)) return true
  if (/\b(?:npx|tsc|vite|next|jest|vitest|pytest|make|cargo)\b/.test(c)) return true
  if (/\b(?:node|python|python3|deno)\s+/.test(c)) return true
  return false
}

function planned(t: Task): boolean {
  return Boolean(!t.parent && t.required && t.summary?.trim() && t.acceptance?.some((a) => a.trim()))
}

const planHint =
  'Use task_create or task_update for a required root with summary (workflow and repository rationale) and acceptance (observable outcomes with checks).'

export function progressDue() {
  let count = 0
  let last = Date.now()
  return (event: 'visible' | 'tool') => {
    if (event === 'tool' && (++count < 24 || Date.now() - last < 120_000)) return false
    count = 0
    last = Date.now()
    return event === 'tool'
  }
}

export async function operate(
  board: Board,
  j: Job,
  ctx: ExtensionContext,
  cfg: Config,
  parentSignal: AbortSignal,
  bili?: ExtensionFactory,
): Promise<Letter> {
  const state = workspace(j.cwd)
  const failure = new AbortController()
  const signal = AbortSignal.any([parentSignal, failure.signal])
  if (!cfg.pstack) throw Error('Enable pstack in /settings and restart LMTP.')
  const model =
    j.model && j.model !== (ctx.model && ctx.model.provider + '/' + ctx.model.id)
      ? ctx.modelRegistry.find(j.model.split('/')[0], j.model.slice(j.model.indexOf('/') + 1))
      : ctx.model
  if (!model) throw Error('Select a model before retrying.')
  await install()
  const extraSkillPaths = skillPaths()
  signal.throwIfAborted()
  const cwd = j.cwd,
    agentDir = dir('agent'),
    folder = dir('kanban', 'operators', j.id)
  const manager =
    j.file && existsSync(j.file)
      ? SessionManager.open(j.file, folder, cwd)
      : SessionManager.create(cwd, folder)
  manager.appendCustomEntry('lmtp-pstack', true)
  const skill = join(bundle, 'skills', 'poteto-mode')
  board.update(
    j.id,
    { file: manager.getSessionFile(), operatorId: manager.getSessionId() },
    'Operator · poteto-mode · ' + model.provider + '/' + model.id,
  )
  let letter: Letter | undefined
  let busy = () => false
  function guard(pi: ExtensionAPI, isolated: boolean, agent = 'Operator', shellCwd: string | false = cwd) {
    if (shellCwd)
      pi.registerTool(
        createBashToolDefinition(shellCwd, {
          spawnHook: (input) => {
            const env = {
              ...input.env,
              LMTP_WORKSPACE: state,
              LMTP_PSTACK: state,
              LMTP_PSTACK_BUNDLE: bundle,
            } as NodeJS.ProcessEnv
            delete env.PI_WEB_PASSWORD
            return { ...input, env }
          },
        }),
      )
    const calls = new Map<string, string>()
    let partial = '',
      last = 0,
      message = crypto.randomUUID()
    pi.on('message_update', (e) => {
      if (e.assistantMessageEvent.type !== 'text_delta' || signal.aborted) return
      partial += e.assistantMessageEvent.delta
      if (Date.now() - last > 600) {
        board.record(j, { kind: 'stream', agent, call: message }, partial)
        last = Date.now()
      }
    })
    pi.on('message_end', ({ message: m }, context) => {
      if (m.role !== 'assistant' || signal.aborted) return
      const text = m.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('\n')
      board.record(
        j,
        {
          kind: 'assistant',
          agent,
          call: message,
          tokens: m.usage.totalTokens,
          cached: m.usage.cacheRead,
          inputTokens: m.usage.input + m.usage.cacheRead + m.usage.cacheWrite,
          cost: m.usage.cost.total,
          context: context.model?.contextWindow,
          failed: m.stopReason === 'error',
        },
        text || m.errorMessage || '',
      )
      partial = ''
      message = crypto.randomUUID()
    })
    pi.on('tool_execution_start', (e) => {
      const a = e.args || {}
      const summary = String(a.path || a.command || a.title || a.task_id || a.role || a.query || '').slice(
        0,
        500,
      )
      calls.set(e.toolCallId, summary)
      board.record(j, { kind: 'start', agent, tool: e.toolName, call: e.toolCallId }, summary)
    })
    pi.on('tool_execution_end', (e) => {
      const summary = calls.get(e.toolCallId) || ''
      calls.delete(e.toolCallId)
      const out =
        e.result?.content
          ?.filter((c: { type: string }) => c.type === 'text')
          .map((c: { text: string }) => c.text)
          .join('\n') || ''
      const kind = ['edit', 'write', 'worktree_apply'].includes(e.toolName)
        ? 'file'
        : e.toolName === 'bash' && isCheck(summary)
          ? 'check'
          : 'result'
      const detail = e.isError
        ? out.slice(-4000)
        : kind === 'file'
          ? e.result?.details?.diff
          : kind === 'check'
            ? out.slice(-4000)
            : e.toolName === 'compress'
              ? out.match(/^\[Compressed [^\]]+\]/)?.[0]
              : e.toolName === 'memory_search' && out.trim() === '[]'
                ? '0 results'
                : ''
      board.record(
        j,
        { kind, agent, tool: e.toolName, call: e.toolCallId, elapsed: e.durationMs, failed: e.isError },
        [summary, detail].filter(Boolean).join('\n'),
      )
    })
    pi.on('tool_call', async (e, ctx) => {
      if (signal.aborted || letter) return { block: true, reason: 'Operator turn closed' }
      if (e.toolName === 'read' && typeof e.input.path === 'string' && e.input.path.endsWith('SKILL.md'))
        board.update(j.id, {}, 'Skill · ' + e.input.path)
      if (
        agent === 'Operator' &&
        !isolated &&
        (['edit', 'write', 'worktree_apply', 'spawn_agent', 'resume_agent'].includes(e.toolName) ||
          (e.toolName === 'bash' &&
            implementationBash(String((e.input as Record<string, unknown>).command || '')))) &&
        activity.tasks &&
        !activity.tasks
          .db(ctx)
          .list()
          .some((t) => planned(t) && !['completed', 'cancelled'].includes(t.status))
      )
        return { block: true, reason: planHint }
      if (
        isolated ||
        (!['edit', 'write', 'bash', 'worktree_apply'].includes(e.toolName) && !e.toolName.startsWith('mcp__'))
      )
        return
      while (!signal.aborted) {
        try {
          board.write(j.id)
          return
        } catch (err) {
          if (!String(err).includes('Workspace busy')) return { block: true, reason: String(err) }
          await delay(300)
        }
      }
      return { block: true, reason: 'Paused' }
    })
  }
  const activity: Activity = {
    job: j.id,
    waiting: new Set(),
    board: {
      guard,
      fail: (role, model, error) => {
        if (signal.aborted) return
        const message = role + ' · ' + model + ' failed: ' + String(error)
        failure.abort(new Error(message))
      },
      slots: (n) => {
        if (!signal.aborted) board.update(j.id, { slots: n }, undefined, cfg.subagents.max)
      },
      progress: (message) => {
        if (!signal.aborted) board.update(j.id, { status: busy() ? 'Working' : 'Reviewing' }, message)
      },
      kickoff:
        'Read ' +
        join(skill, 'worker.md') +
        ' before anything else.\nPoteto mode: ' +
        join(skill, 'SKILL.md') +
        '\n',
    },
  }
  const operator: ExtensionFactory = (pi) => {
    guard(pi, false)
    const reviewed = new Set<string>()
    const due = progressDue()
    pi.on('message_end', ({ message }) => {
      if (message.role === 'assistant' && message.content.some((c) => c.type === 'text' && c.text.trim()))
        due('visible')
    })
    pi.on('tool_execution_end', () => {
      if (signal.aborted || letter || !due('tool')) return
      pi.sendMessage(
        {
          customType: 'lmtp-operator-progress',
          content:
            'If there is a meaningful change, briefly report it in the user’s language. Skip routine activity.',
          display: false,
        },
        { deliverAs: 'steer' },
      )
    })
    pi.on('tool_result', (e) => {
      if (!e.isError && ['task_create', 'task_update'].includes(e.toolName)) {
        const t = e.input
        if (e.toolName === 'task_update' && typeof t.id === 'string') {
          if (t.status === 'completed' && typeof t.result === 'string' && t.result.trim()) reviewed.add(t.id)
          else if (t.status !== undefined || t.result !== undefined) reviewed.delete(t.id)
        }
        board.update(
          j.id,
          {},
          [t.id, t.title, t.status, t.progress].filter(Boolean).join(' · ').slice(0, 500),
        )
      }
    })
    memory(pi, cfg, false, activity)
    if (cfg.search.enabled) search(pi, cfg.search)
    if (cfg.teamKit) teamKit(pi, state)
    pstack(pi, undefined, true, state)
    busy = subagents(pi, cfg, activity, bili)
    pi.on('before_agent_start', (e) => ({
      systemPrompt:
        e.systemPrompt +
        `
Mailbox operator. Start with the goal and scope. Resume from task_list and existing evidence, adapting to the latest reply.
${planHint} Do this before edits, implementation commands or delegation. For multi-step work create required phases with parent, owner and depends. Keep the plan current with task_update. For substantial plans save Markdown under ${join(state, 'plans', j.id)} and share its path.
${cfg.subagents.enabled ? 'Delegate independent phases via spawn_agent with task_id and scope. Worker briefs are prefixed automatically. For risky changes use a fresh reviewer and a verifier with access to the changes. Wait for workers and inspect evidence.' : 'Work locally without delegation.'}
${cfg.askUser ? 'Batch material decisions via ask_user after independent work. It ends this turn.' : 'Request necessary decisions via kanban_finish Assistance.'}
After workers finish use kanban_finish Assistance for blockers. Before Delivery, complete required work and task_update the root with status completed and a reviewed result for the latest request. Report verification limits. End immediately after sending.`,
    }))
    if (cfg.askUser)
      pi.registerTool({
        name: 'ask_user',
        label: 'Inbox',
        description: 'Send unresolved questions together and end this turn.',
        parameters: Type.Object({ questions: Type.Array(question, { minItems: 1, maxItems: 8 }) }),
        async execute(_, p) {
          if (letter || busy()) throw Error('Finish independent work first')
          for (const q of p.questions)
            if (['single', 'multiple'].includes(q.type) && !q.options?.length) throw Error('Options required')
          letter = {
            kind: 'Question',
            body: p.questions.map((q) => q.question).join('\n'),
            questions: p.questions,
          }
          return result('Queued. End turn.')
        },
      })
    pi.registerTool({
      name: 'kanban_finish',
      label: 'Deliver',
      description: 'Submit the final reviewed answer or explain a blocker and required help.',
      parameters: Type.Object({
        kind: Type.Union([Type.Literal('Delivery'), Type.Literal('Assistance')]),
        body: Type.String({ minLength: 1 }),
      }),
      async execute(_, p, s, u, c) {
        if (letter || busy() || !p.body.trim()) throw Error('Finish all workers and provide one message')
        const tasks = activity.tasks ? activity.tasks.db(c).list() : []
        if (p.kind === 'Delivery') {
          if (tasks.some((t) => t.status === 'running')) throw Error('Finish active tasks before delivery')
          if (tasks.some((t) => t.required && !['completed', 'cancelled'].includes(t.status)))
            throw Error('Resolve required tasks or request assistance first')
          if (
            !tasks.some(
              (t) => reviewed.has(t.id) && planned(t) && t.status === 'completed' && t.result?.trim(),
            )
          )
            throw Error(
              planHint +
                ' Call task_update with status completed and a reviewed result for the latest request.',
            )
        }
        letter = p
        return result('Queued. End turn.')
      },
    })
  }
  const loader = new DefaultResourceLoader({
    cwd,
    agentDir,
    noExtensions: true,
    noContextFiles: true,
    noSkills: true,
    additionalSkillPaths: [dir('agent', 'skills'), join(state, 'skills'), ...extraSkillPaths],
    extensionFactories: [operator, ...(bili ? [bili] : []), context(cfg)],
  })
  await loader.reload()
  const skillCatalog = catalogFromSkills(loader.getSkills().skills)
  signal.throwIfAborted()
  const { session } = await createAgentSession({
    cwd,
    agentDir,
    model,
    thinkingLevel: j.effort,
    resourceLoader: loader,
    sessionManager: manager,
  })
  const abort = () => void session.abort()
  signal.addEventListener('abort', abort)
  try {
    await session.bindExtensions({})
    const thread = board.mail(j.id).reverse()
    let input = buildOperatorInput(j.prompt, thread, skillCatalog)
    for (let turn = 0; turn < 4; turn++) {
      signal.throwIfAborted()
      await session.prompt(input, { expandPromptTemplates: false })
      signal.throwIfAborted()
      if (letter) return letter
      const last = session.messages.at(-1)
      if (last?.role === 'assistant' && ['error', 'aborted'].includes(last.stopReason))
        throw Error(last.errorMessage || last.stopReason)
      while (busy()) await delay(250, undefined, { signal })
      input = 'Check pending tasks and finish with kanban_finish' + (cfg.askUser ? ' or ask_user.' : '.')
    }
    throw Error('Operator ended without a reviewed delivery. Check the task and retry.')
  } catch (error) {
    if (failure.signal.aborted) throw failure.signal.reason
    throw error
  } finally {
    signal.removeEventListener('abort', abort)
    try {
      await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' })
    } finally {
      session.dispose()
    }
  }
}
