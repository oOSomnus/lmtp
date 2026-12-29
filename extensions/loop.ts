import { expose, webEnabled } from '../src/web.js'
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent'
import { Type } from 'typebox'
import { records, type Activity } from '../src/session-data.js'
import { result } from '../src/common.js'

const spec = Type.Object({
  interval: Type.String(),
  prompt: Type.String({ minLength: 1 }),
  until: Type.Optional(Type.String()),
  max_runs: Type.Optional(Type.Integer({ minimum: 1 })),
})
type Spec = Type.Static<typeof spec>
type Job = Spec & {
  id: string
  ms: number
  due: number
  runs: number
  errors: number
  status: 'active' | 'paused' | 'cancelled' | 'completed'
  note?: string
}
export function period(value: string) {
  const m = /^(\d+)([smhd])$/.exec(value)
  const ms = m
    ? Number(m[1]) * 1000 * ({ s: 1, m: 60, h: 3600, d: 86400 } as Record<string, number>)[m[2]]
    : 0
  if (ms < 10000 || !Number.isSafeInteger(ms + Date.now())) throw Error('Use 10s or longer, e.g. 10m, 1h, 2d')
  return ms
}
export function loop(pi: ExtensionAPI, activity: Activity) {
  const store = records<Job>('loops')
  let ctx: ExtensionContext | undefined, timer: NodeJS.Timeout | undefined
  const watchers = new Map<string, string>()
  const find = (id: string) => {
    const j = store.all().find((j) => j.id === id)
    if (!j) throw Error('Unknown loop ' + id)
    return j
  }
  function save(j: Job) {
    store.save(j)
    const active = store.all().filter((l) => l.status === 'active')
    ctx?.ui.setStatus('loops', active.length ? 'Loops ' + active.length : undefined)
    if (active.length && !timer) timer = setInterval(tick, 1000).unref()
    if (!active.length) {
      clearInterval(timer)
      timer = undefined
    }
  }
  function create(p: Spec) {
    if (!ctx) throw Error('Loops require a live TUI session')
    if (!p.prompt.trim()) throw Error('Missing loop prompt')
    const j: Job = {
      ...p,
      ms: period(p.interval),
      id: 'loop-' + (store.all().length + 1),
      status: 'active',
      due: Date.now(),
      runs: 0,
      errors: 0,
    }
    save(j)
    return j
  }
  function change(action: string, id: string, note?: string) {
    const j = find(id)
    if (j.status === 'cancelled' || j.status === 'completed') throw Error('Loop already ended')
    switch (action) {
      case 'cancel':
        j.status = 'cancelled'
        break
      case 'pause':
        j.status = 'paused'
        break
      case 'resume':
        if (j.status !== 'paused') throw Error('Loop is not paused')
        j.status = 'active'
        j.errors = 0
        j.due = Date.now() + j.ms
        break
      case 'complete':
        j.status = 'completed'
        break
      default:
        throw Error('Use /loop list, pause, resume or cancel')
    }
    j.note = note
    save(j)
    return j
  }
  function tick() {
    if (!ctx || activity.loop || !ctx.isIdle() || ctx.hasPendingMessages() || ctx.ui.getEditorText?.().trim())
      return
    const j = store
      .all()
      .filter((j) => j.status === 'active' && j.due <= Date.now() && !activity.waiting.has(j.id))
      .sort((a, b) => a.due - b.due)[0]
    if (!j) return
    activity.loop = j.id
    j.runs++
    j.due = Date.now() + j.ms
    save(j)
    try {
      pi.sendMessage(
        {
          customType: 'lmtp-loop',
          content: `[${j.id} run ${j.runs}] ${j.prompt}\n${j.until ? 'Stop condition: ' + j.until : ''} Use loop_complete with this ID when done. Do not create a duplicate loop.`,
          display: true,
        },
        { triggerTurn: true, deliverAs: 'followUp' },
      )
    } catch {
      finish(true)
    }
  }
  function finish(failed: boolean) {
    if (!activity.loop) return
    const j = find(activity.loop)
    activity.loop = undefined
    if (j.status !== 'active') return
    j.errors = failed ? j.errors + 1 : 0
    if (j.max_runs && j.runs >= j.max_runs) {
      j.status = 'completed'
      j.note = 'Run limit reached'
    } else if (j.errors >= 3) {
      j.status = 'paused'
      j.note = 'Three consecutive model errors'
      ctx?.ui.notify(j.id + ' paused: ' + j.note, 'warning')
    }
    save(j)
  }
  pi.on('session_start', (_, context) => {
    if (context.mode !== 'tui' && !webEnabled(pi)) return
    ctx = context
    store.open(context)
    for (const j of store.all()) if (j.status === 'active') change('pause', j.id, 'Session interrupted')
    const n = store.all().filter((j) => j.status === 'paused').length
    if (n) ctx.ui.notify(n + ' paused loops · /loop list')
  })
  pi.on('session_shutdown', () => {
    clearInterval(timer)
    timer = undefined
    ctx = undefined
    activity.loop = undefined
    watchers.clear()
    for (const j of store.all()) if (j.status === 'active') change('pause', j.id, 'Session closed')
    store.close()
  })
  pi.on('agent_end', (e) => {
    const last = e.messages.at(-1)
    finish(last?.role === 'assistant' && ['error', 'aborted'].includes(last.stopReason))
  })
  // Worker events already wake Pi. A worker created in a loop can advance its next check.
  pi.on('tool_result', (e) => {
    if (activity.loop && e.toolName === 'spawn_agent' && !e.isError) {
      const text = e.content.find((c) => c.type === 'text')?.text
      if (text) watchers.set(text.split(' ')[0], activity.loop)
    }
  })
  pi.on('before_agent_start', (e) => {
    if (e.messageType !== 'custom' || e.message.customType !== 'lmtp-agent') return
    const id = watchers.get(String(e.message.content).split(':')[0])
    if (id && !activity.waiting.has(id) && find(id).status === 'active') {
      const job = find(id)
      job.due = Date.now() + job.ms
      save(job)
      return {
        systemPrompt:
          e.systemPrompt +
          '\nWatcher update for ' +
          id +
          '. Recheck: ' +
          job.prompt +
          ' ' +
          (job.until ?? ''),
      }
    }
  })
  expose(
    pi,
    'loops',
    (_, { action, id, text }) => {
      if (action === 'create') {
        const [interval, ...prompt] = text.trim().split(/\s+/)
        create({ interval, prompt: prompt.join(' ') })
      } else if (['pause', 'resume', 'cancel'].includes(action)) change(action, id)
      return store.all()
    },
    () => !!timer,
  )
  pi.registerCommand('loop', {
    description: '<interval> <prompt> | list | pause/resume/cancel <id>',
    async handler(args, c) {
      if (!ctx) return c.ui.notify('Loops require the interactive terminal', 'error')
      const [op, ...rest] = args.trim().split(/\s+/)
      if (!op || op === 'list')
        return c.ui.notify(
          store
            .all()
            .map((j) =>
              [j.id, j.status, j.interval, j.runs, j.prompt, j.note]
                .filter((v) => v !== undefined)
                .join(' · '),
            )
            .join('\n') || 'No loops',
        )
      const j = /^\d/.test(op) ? create({ interval: op, prompt: rest.join(' ') }) : change(op, rest[0])
      c.ui.notify(j.id + ' ' + j.status)
    },
  })
  pi.registerTool({
    name: 'loop_create',
    label: 'Create loop',
    description:
      'Schedule a local check in this TUI session. First run when idle, then every interval (10s minimum). Set a checkable until and call loop_complete on success.',
    parameters: spec,
    async execute(_, p) {
      return result(JSON.stringify(create(p)))
    },
  })
  pi.registerTool({
    name: 'loop_list',
    label: 'List loops',
    description: 'List current session loops.',
    parameters: Type.Object({}),
    async execute() {
      return result(JSON.stringify(store.all()))
    },
  })
  for (const action of ['pause', 'resume', 'cancel', 'complete']) {
    pi.registerTool({
      name: 'loop_' + action,
      label: action + ' loop',
      description: action + ' a session loop by ID.',
      parameters: Type.Object({ id: Type.String(), result: Type.Optional(Type.String()) }),
      async execute(_, p) {
        return result(JSON.stringify(change(action, p.id, p.result)))
      },
    })
  }
}
