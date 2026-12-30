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
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Type } from 'typebox'
import { isCheck, type Board, type Job, type Letter } from '../src/kanban.js'
import { dir, type Config } from '../src/home.js'
import { bundle, install, workspace } from '../src/pstack.js'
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
  const figureItOut = resolve(skill, '..', 'figure-it-out', 'SKILL.md')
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
        (['edit', 'write', 'worktree_apply'].includes(e.toolName) ||
          (e.toolName === 'bash' &&
            implementationBash(String((e.input as Record<string, unknown>).command || '')))) &&
        activity.tasks &&
        activity.tasks.db(ctx).list().length === 0
      )
        return {
          block: true,
          reason:
            'Poteto mode: create the task plan with task_create before editing or running implementation commands. Read the matching playbook under ' +
            join(skill, 'playbooks') +
            ' and copy its steps into task_create first; include a required root task and phase tasks.',
        }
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
    let silentTools = 0
    let spawned = false
    pi.on('message_end', ({ message: m }) => {
      if (m.role !== 'assistant' || signal.aborted) return
      const text = m.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('')
        .trim()
      if (text) silentTools = 0
    })
    pi.on('tool_execution_end', () => {
      if (signal.aborted || letter) return
      silentTools++
      if (silentTools < 8) return
      silentTools = 0
      pi.sendMessage(
        {
          customType: 'lmtp-operator-progress',
          content:
            'Poteto mode checkpoint: you have run 8 tool calls without a visible progress update. Post a short visible progress update now (stage, what changed, next step), check the task plan is created and current with task_create/task_update' +
            (spawned ? '' : ', and delegate independent work with spawn_agent') +
            '. Do not work in silence.',
          display: false,
        },
        { deliverAs: 'steer' },
      )
    })
    pi.on('tool_result', (e) => {
      if (!e.isError && e.toolName === 'spawn_agent') spawned = true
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
        '\n# Poteto Kanban operator contract (mandatory)\n' +
        'You are the Poteto Kanban operator. Work asynchronously. Poteto mode is active and these rules override conflicting base instructions. On resumption inspect outstanding tasks, agents and relevant evidence. Treat memory as hints and avoid repeating completed work.\n' +
        '\n## Startup gate (first turn)\n' +
        '1. Before any tool call, your first visible message restates the user goal and the smallest change that satisfies it.\n' +
        '2. Select the matching playbook from ' +
        join(skill, 'playbooks') +
        ' and read it before planning implementation. For large, cross-cutting or unattended work read ' +
        figureItOut +
        '. The multi-phase-plan.md playbook is plan-only; do not use it to implement.\n' +
        '3. Copy the playbook steps into task_create calls before editing files or running implementation commands. Create one required root task and phase tasks with title, goal, acceptance, owner and dependencies. Implementation is blocked until at least one task exists.\n' +
        '4. State the goal and scope in a short public progress update before the first edit.\n' +
        '\n## Progress and tasks\n' +
        'Post short visible progress updates at every stage boundary: before starting a stage, after delegation, after verification, and when blocked. Do not expose private reasoning or secrets. After each stage update the task with task_update (status, progress, evidenceIds, result). Keep the task list current so the board shows progress. Do not run long silent chains of tool calls.\n' +
        '\n## Delegation\n' +
        'Guard the context window. Route independent investigation, large reads, large outputs, implementation and checks to subagents with spawn_agent; keep planning, decisions and synthesis in this thread. Use role worker for implementation, researcher for investigation, architect for design, reviewer for read-only review, verifier for executable checks, general for questions. Always pass task_id and an explicit scope; use shared isolation or non-sensitive snapshot_paths for local changes. Every spawn kickoff begins with the worker.md instruction. Review diffs/evidence yourself, correct defects and update the task; do not accept unverified work. Do not inspect parent transcripts for project context.\n' +
        '\n## Finish\n' +
        'Hand simple work directly only after the task plan exists. Use wait_agent while workers run. Only contact the user for essential unresolved decisions via ask_user, blockers via kanban_finish Assistance, or verified results via kanban_finish Delivery. Before Delivery ensure every required task is completed or cancelled, no worker is running, and tasks record evidence/results. End the turn immediately after sending. Match each assignment to the task owner. Reuse test evidence unless the inputs changed or a failure needs diagnosis. State verification limits explicitly. Do not publish, delete, or contact others without authorization. When compressing, use the registered tool schema and validation feedback.\n' +
        '\n## Paths\n' +
        '- Skill: ' +
        join(skill, 'SKILL.md') +
        '\n- Playbooks: ' +
        join(skill, 'playbooks') +
        '\n- Worker brief: ' +
        join(skill, 'worker.md') +
        '\n\n## Poteto mode SKILL.md (full reference)\n' +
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
        const tasks = activity.tasks ? activity.tasks.db(c).list() : []
        if (!tasks.length) throw Error('Poteto mode: create a task plan with task_create before finishing')
        if (tasks.some((t) => t.status === 'running'))
          throw Error('Finish active tasks with task_update before delivery')
        if (p.kind === 'Delivery') {
          if (tasks.some((t) => t.required && !['completed', 'cancelled'].includes(t.status)))
            throw Error('Resolve required tasks or request assistance first')
          if (!tasks.some((t) => t.progress || t.result || ['completed', 'cancelled'].includes(t.status)))
            throw Error('Update task progress with task_update before delivery')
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
