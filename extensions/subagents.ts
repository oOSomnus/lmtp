import { pstack, usingPstack } from './pstack.js'
import {
  createAgentSession,
  DefaultResourceLoader,
  SessionManager,
  type AgentSession,
  type ExtensionAPI,
  type ExtensionFactory,
} from '@earendil-works/pi-coding-agent'
import { Type } from 'typebox'
import { setTimeout as delay } from 'node:timers/promises'
import { dir, type Config } from '../src/home.js'
import { model, result } from '../src/common.js'
import { search } from './search.js'
import { memory } from './memory.js'
import { gortex } from './gortex.js'

type Worker = { id: string; session?: AgentSession; status: string; output: string }
export function subagents(pi: ExtensionAPI, cfg: Config) {
  const workers = new Map<string, Worker>()
  const inbox: { id: string; message: string }[] = []
  let seq = 0
  const get = (id: string) => {
    const w = workers.get(id)
    if (!w?.session) throw Error('Unknown agent ' + id)
    return w
  }
  function notify(w: Worker, message: string) {
    if (!workers.has(w.id)) return
    inbox.push({ id: w.id, message })
    pi.sendMessage(
      { customType: 'lmtp-agent', content: w.id + ': ' + message, display: true },
      { deliverAs: 'followUp', triggerTurn: true },
    )
  }
  async function run(w: Worker, text: string) {
    w.status = 'running'
    try {
      await w.session!.prompt(text, { expandPromptTemplates: false })
      const last = w.session!.messages.at(-1)
      if (last?.role === 'assistant' && last.stopReason === 'error') throw Error(last.errorMessage)
      w.output = w.session!.getLastAssistantText() || 'Finished'
      w.status = 'done'
    } catch (e) {
      w.status = 'failed'
      w.output = String(e)
    }
    notify(w, w.output.slice(-12000))
  }
  async function close(w: Worker) {
    workers.delete(w.id)
    if (!w.session) return
    await w.session.abort()
    await w.session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' })
    w.session.dispose()
  }
  pi.on('session_shutdown', async () => {
    await Promise.all([...workers.values()].map(close))
    inbox.length = 0
  })
  pi.on('before_agent_start', (e) => ({
    systemPrompt:
      e.systemPrompt.replace('running inside pi,', 'running inside lmtp,') +
      '\nRun independent commands concurrently in a single tool-call batch. Subagents share the worktree. Assign disjoint edits. Await requested work before reporting completion.',
  }))
  pi.registerTool({
    name: 'spawn_agent',
    label: 'Spawn agent',
    description:
      'Start an independent agent with a prompt. Returns an id. No roles. Shared working directory.',
    promptSnippet: 'Delegate a prompt to a parallel agent in the same workspace.',
    parameters: Type.Object({ prompt: Type.String({ minLength: 1 }) }),
    async execute(_, p, signal, _u, ctx) {
      if (!cfg.subagents.enabled) throw Error('Subagents disabled')
      if (workers.size >= cfg.subagents.max) throw Error('Agent limit reached. Close unused agents.')
      const id = 'agent-' + ++seq
      const w: Worker = { id, status: 'starting', output: '' }
      workers.set(id, w)
      try {
        const { cwd } = ctx,
          agentDir = dir('agent')
        const extensions: ExtensionFactory[] = [
          (child) => {
            if (cfg.search.enabled) search(child, cfg.search)
          },
          (child) => {
            memory(child, cfg, true)
          },
          (child) => {
            child.registerTool({
              name: 'send_message',
              label: 'Message master',
              description: 'Send a progress update or question to your parent agent.',
              parameters: Type.Object({ message: Type.String() }),
              async execute(_, p) {
                notify(w, p.message)
                return result('Sent')
              },
            })
          },
        ]
        if (cfg.pstack && usingPstack(ctx))
          extensions.push((child) => pstack(child, ctx.sessionManager.getSessionDir()))
        if (cfg.gortex) extensions.push(gortex)
        const loader = new DefaultResourceLoader({
          cwd,
          agentDir,
          noExtensions: true,
          noSkills: true,
          noContextFiles: true,
          extensionFactories: extensions,
        })
        await loader.reload()
        const effort = cfg.subagents.effort
        const { session } = await createAgentSession({
          cwd,
          agentDir,
          model: model(ctx, cfg.subagents.model),
          thinkingLevel:
            effort === 'inherit' ? pi.getThinkingLevel() : (effort as ReturnType<typeof pi.getThinkingLevel>),
          resourceLoader: loader,
          sessionManager: SessionManager.create(
            cwd,
            dir('subagents', ctx.sessionManager.getSessionId().replace(/[^a-z0-9-]/gi, '_')),
          ),
        })
        w.session = session
        await session.bindExtensions({})
        signal?.throwIfAborted()
        if (!workers.has(id)) throw Error('Parent closed')
        void run(w, p.prompt)
        return result(id)
      } catch (e) {
        await close(w)
        throw e
      }
    },
  })
  pi.registerTool({
    name: 'send_message',
    label: 'Message agent',
    description: 'Steer a running agent or resume a finished agent.',
    parameters: Type.Object({ id: Type.String(), message: Type.String() }),
    async execute(_, p) {
      const w = get(p.id)
      if (w.status === 'running') await w.session!.steer(p.message)
      else void run(w, p.message)
      return result('Sent')
    },
  })
  pi.registerTool({
    name: 'list_agents',
    label: 'Agents',
    description: 'List agents and status.',
    parameters: Type.Object({}),
    async execute() {
      return result(JSON.stringify([...workers.values()].map(({ id, status }) => ({ id, status }))))
    },
  })
  pi.registerTool({
    name: 'wait_agent',
    label: 'Wait',
    description: 'Wait for a message or completed agent. Timeout in milliseconds.',
    parameters: Type.Object({
      ids: Type.Optional(Type.Array(Type.String())),
      timeout: Type.Optional(Type.Integer({ minimum: 0, maximum: 300000 })),
    }),
    async execute(_, p, signal) {
      const ids = p.ids || [...workers.keys()]
      const end = Date.now() + (p.timeout ?? 30000)
      while (ids.length) {
        const i = inbox.findIndex((x) => ids.includes(x.id))
        if (i >= 0) return result(JSON.stringify(inbox.splice(i, 1)[0]))
        const finished = ids.map(get).find((w) => w.status !== 'running')
        if (finished) return result(finished.id + ': ' + finished.output.slice(-12000))
        if (Date.now() >= end) break
        await delay(100, undefined, { signal })
      }
      return result('No new messages')
    },
  })
  pi.registerTool({
    name: 'close_agent',
    label: 'Close agent',
    description: 'Abort and release an agent.',
    parameters: Type.Object({ id: Type.String() }),
    async execute(_, p) {
      await close(get(p.id))
      return result('Closed')
    },
  })
}
