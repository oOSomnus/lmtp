import {
  createAgentSession,
  createBashToolDefinition,
  DefaultResourceLoader,
  SessionManager,
  type ExtensionAPI,
  type ExtensionContext,
  type ExtensionFactory,
} from '@earendil-works/pi-coding-agent'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Type } from 'typebox'
import { isCheck, type Board, type Job, type Letter } from '../src/kanban.js'
import { dir, type Config } from '../src/home.js'
import { bundle, install, commands, workspace } from '../src/pstack.js'
import { result } from '../src/common.js'
import type { Activity } from '../src/session-data.js'
import { memory } from './memory.js'
import { pstack } from './pstack.js'
import { subagents } from './subagents.js'
import { search } from './search.js'
import { teamKit } from './team-kit.js'
import { question } from './questions.js'
import { context } from './context.js'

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
    pi.on('tool_call', async (e) => {
      if (signal.aborted || letter) return { block: true, reason: 'Operator turn closed' }
      if (e.toolName === 'read' && typeof e.input.path === 'string' && e.input.path.endsWith('SKILL.md'))
        board.update(j.id, {}, 'Skill · ' + e.input.path)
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
    pi.on('tool_result', (e) => {
      if (!e.isError && ['task_create', 'task_update'].includes(e.toolName)) {
        const t = e.input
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
        '\nYou are the Poteto Kanban operator. Work asynchronously. On resumption inspect outstanding tasks, agents and relevant evidence. Treat memory as hints. Avoid repeating completed work. Select and read matching skills from ' +
        bundle +
        '/skills (' +
        [...commands.keys()].join(', ') +
        ') and available workspace skills. Complete simple work directly. Plan, delegate and validate when useful. State verification limits explicitly. Match each assignment to the task owner. Use general for questions, researcher for investigation, architect for design, worker for implementation. Reviewers are read-only and cannot run commands. Use verifier for executable checks. Use shared isolation or explicitly selected non-sensitive snapshot_paths for local changes. Do not inspect parent transcripts for project context. Reuse test evidence unless the inputs changed or a failure needs diagnosis. For extended work state the goal and scope in a public progress update. Read the applicable Poteto leaf skills before applying them. Report a concise status after delegation and after checks, including blockers. When compressing, use the registered tool schema and validation feedback. When blocked on running workers use wait_agent. Review evidence, correct defects and update tasks. Only contact the user for essential unresolved decisions via ask_user, blockers via kanban_finish Assistance, or verified results via kanban_finish Delivery. End the turn immediately after sending. Your visible messages appear in the task conversation. Give short progress updates at significant milestones without exposing private reasoning or secrets. Do not publish, delete, or contact others without authorization.\n' +
        readFileSync(join(skill, 'SKILL.md'), 'utf8'),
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
        if (
          p.kind === 'Delivery' &&
          activity
            .tasks!.db(c)
            .list()
            .some((t) => t.required && !['completed', 'cancelled'].includes(t.status))
        )
          throw Error('Resolve required tasks or request assistance first')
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
    additionalSkillPaths: [dir('agent', 'skills'), join(state, 'skills')],
    extensionFactories: [operator, ...(bili ? [bili] : []), context(cfg)],
  })
  await loader.reload()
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
    let input =
      'Request: ' +
      j.prompt +
      '\n\nInbox history (oldest first): ' +
      JSON.stringify(
        thread.slice(-12).map(({ kind, body }, index, items) => ({
          kind,
          body: index === items.length - 1 ? body : body.slice(-2000),
        })),
      ) +
      '\nCheck saved work before resuming. Latest user reply takes precedence.'
    for (let turn = 0; turn < 4; turn++) {
      signal.throwIfAborted()
      await session.prompt(input, { expandPromptTemplates: false })
      signal.throwIfAborted()
      if (letter) return letter
      const last = session.messages.at(-1)
      if (last?.role === 'assistant' && ['error', 'aborted'].includes(last.stopReason))
        throw Error(last.errorMessage || last.stopReason)
      while (busy()) await delay(250, undefined, { signal })
      input = 'Inspect list_agents and task_list. Finish pending work and call kanban_finish or ask_user now.'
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
