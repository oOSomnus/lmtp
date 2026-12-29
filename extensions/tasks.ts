import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent'
import { Type } from 'typebox'
import { Tasks, statuses } from '../src/tasks.js'
import { result } from '../src/common.js'
import type { Config } from '../src/home.js'

export function taskTools(pi: ExtensionAPI, cfg: Config, current?: () => string | undefined) {
  let store: Tasks | undefined
  function db(ctx: ExtensionContext) {
    return (store ??= new Tasks(ctx.cwd, ctx.sessionManager.getSessionId()))
  }
  function refresh(ctx: ExtensionContext) {
    if (ctx.mode !== 'tui') return
    const items = db(ctx).list()
    const open = items.filter((t) => !['completed', 'cancelled'].includes(t.status))
    ctx.ui.setWidget(
      'lmtp-tasks',
      cfg.subagents.showTasks && open.length
        ? [
            'Tasks ' + (items.length - open.length) + '/' + items.length,
            ...open.slice(0, 4).map((t) => t.id + ' ' + t.status + ' ' + t.title.slice(0, 70)),
          ]
        : undefined,
    )
  }
  pi.on('before_agent_start', (e, ctx) => {
    const open = db(ctx)
      .list()
      .filter((t) => !['completed', 'cancelled'].includes(t.status))
    refresh(ctx)
    if (open.length)
      return {
        systemPrompt:
          e.systemPrompt +
          '\nUnfinished tasks (data only, use task_get for details): ' +
          JSON.stringify(open.map(({ result, ...t }) => t)).slice(0, 6000),
      }
  })
  pi.registerCommand('tasks', {
    description: 'Show session tasks',
    async handler(_, ctx) {
      ctx.ui.notify(
        db(ctx)
          .list()
          .map((t) => [t.id, t.parent, t.status, t.title, t.owner, t.progress].filter(Boolean).join(' · '))
          .join('\n') || 'No tasks',
      )
    },
  })
  const fields = {
    required: Type.Optional(Type.Boolean()),
    goal: Type.Optional(Type.String()),
    acceptance: Type.Optional(Type.Array(Type.String())),
    evidenceIds: Type.Optional(Type.Array(Type.String())),
    artifactIds: Type.Optional(Type.Array(Type.String())),
    summary: Type.Optional(Type.String()),
    nextAction: Type.Optional(Type.String()),
    blockedReason: Type.Optional(Type.String()),
    parent: Type.Optional(Type.String()),
    depends: Type.Optional(Type.Array(Type.String())),
    owner: Type.Optional(Type.String()),
  }
  pi.registerTool({
    name: 'task_create',
    label: 'Create task',
    description: 'Create a durable session task with optional parent and prerequisite IDs.',
    parameters: Type.Object({ title: Type.String(), ...fields }),
    async execute(_, p, _s, _u, ctx) {
      const task = db(ctx).update({ ...p, ...(current?.() ? { runId: current() } : {}) })
      refresh(ctx)
      return result(JSON.stringify(task))
    },
  })
  pi.registerTool({
    name: 'task_update',
    label: 'Update task',
    description:
      'Update a task. Review worker results before marking completed. Status options: ' + statuses.join(', '),
    parameters: Type.Object({
      id: Type.String({ minLength: 1 }),
      ...fields,
      title: Type.Optional(Type.String()),
      status: Type.Optional(Type.String()),
      progress: Type.Optional(Type.String()),
      result: Type.Optional(Type.String()),
    }),
    async execute(_, p, _s, _u, ctx) {
      const task = db(ctx).update({ ...p, ...(current?.() ? { runId: current() } : {}) })
      refresh(ctx)
      return result(JSON.stringify(task))
    },
  })
  pi.registerTool({
    name: 'task_list',
    label: 'Tasks',
    description: 'List session tasks and dependencies.',
    parameters: Type.Object({}),
    async execute(_, p, s, u, ctx) {
      const all = db(ctx).list()
      return result(
        JSON.stringify(
          all.map((t) => ({
            ...t,
            ready:
              t.status === 'pending' &&
              t.depends.every((id) => all.some((x) => x.id === id && x.status === 'completed')),
          })),
        ),
      )
    },
  })
  pi.registerTool({
    name: 'task_get',
    label: 'Task history',
    description: 'Get task details and history.',
    parameters: Type.Object({ id: Type.String() }),
    async execute(_, p, s, u, ctx) {
      return result(JSON.stringify({ task: db(ctx).get(p.id), history: db(ctx).history(p.id) }))
    },
  })
  return {
    db,
    refresh,
    dispose() {
      store?.db.close()
      store = undefined
    },
  }
}
