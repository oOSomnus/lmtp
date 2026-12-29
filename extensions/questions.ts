import { expose, webEnabled } from '../src/web.js'
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent'
import { Input, matchesKey, truncateToWidth, wrapTextWithAnsi } from '@earendil-works/pi-tui'
import { Type } from 'typebox'
import { result } from '../src/common.js'
import { records, type Activity } from '../src/session-data.js'

export const question = Type.Object({
  question: Type.String({ minLength: 1 }),
  type: Type.Union(['single', 'multiple', 'text', 'confirm'].map((t) => Type.Literal(t))),
  options: Type.Optional(
    Type.Array(
      Type.Object({
        label: Type.String({ minLength: 1 }),
        description: Type.Optional(Type.String()),
        recommended: Type.Optional(Type.Boolean()),
      }),
      { maxItems: 12 },
    ),
  ),
})
export type Question = Type.Static<typeof question>
type Answer = { selected: string[]; custom?: string }
type Batch = {
  id: string
  questions: Question[]
  answers?: Answer[]
  loop?: string
  task_id?: string
  agent_id?: string
  previous?: string
}
const clean = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')

export function form(batch: Batch, done: (a?: Answer[]) => void, draw: () => void) {
  let index = 0,
    cursor = 0,
    editor: Input | undefined
  const answers: Answer[] = batch.questions.map(() => ({ selected: [] }))
  const current = () => batch.questions[index]
  const choices = (): NonNullable<Question['options']> =>
    current().type === 'confirm' ? [{ label: 'Yes' }, { label: 'No' }] : (current().options ?? [])
  function move(i: number) {
    index = i
    cursor = 0
    editor = undefined
    if (i < answers.length && current().type === 'text') edit()
  }
  function edit() {
    editor = new Input()
    editor.focused = true
    editor.setValue(answers[index].custom ?? '')
    editor.onSubmit = (v) => {
      if (!v.trim()) return
      if (current().type !== 'multiple') answers[index].selected = []
      answers[index].custom = clean(v.trim())
      move(index + 1)
    }
  }
  move(0)
  return {
    invalidate() {
      editor?.invalidate()
    },
    handleInput(key: string) {
      if (matchesKey(key, 'ctrl+b') && index > 0) move(index - 1)
      else if (matchesKey(key, 'escape')) {
        if (editor && current().type !== 'text') editor = undefined
        else return done()
      } else if (editor) editor.handleInput(key)
      else if (matchesKey(key, 'left') && index > 0) move(index - 1)
      else if (index === answers.length) {
        if (matchesKey(key, 'enter')) return done(answers)
      } else {
        const options = choices(),
          multi = current().type === 'multiple'
        const length = options.length + 1
        if (matchesKey(key, 'up')) cursor = (cursor + length - 1) % length
        if (matchesKey(key, 'down')) cursor = (cursor + 1) % length
        if (matchesKey(key, 'enter') || key === ' ') {
          const answer = answers[index],
            label = options[cursor]?.label
          if (!label) edit()
          else if (!multi) {
            answers[index] = { selected: [label] }
            move(index + 1)
          } else if (key === ' ') {
            answer.selected = answer.selected.includes(label)
              ? answer.selected.filter((s) => s !== label)
              : [...answer.selected, label]
          } else if (answer.selected.length || answer.custom) move(index + 1)
        }
      }
      draw()
    },
    render(width: number) {
      const lines = [
        'Questions · ' +
          batch.id +
          ' · ' +
          (index === answers.length ? 'Review' : index + 1 + '/' + answers.length),
      ]
      if (index === answers.length) {
        answers.forEach((a, i) =>
          lines.push(i + 1 + '. ' + [...a.selected, a.custom].filter(Boolean).join(', ')),
        )
        lines.push('Enter Submit · ← Back · Esc Hide')
      } else {
        const q = current()
        lines.push(...wrapTextWithAnsi(clean(q.question), Math.max(1, width)))
        if (editor) lines.push(...editor.render(width), 'Enter Save · Ctrl+B Back · Esc Hide')
        else {
          const options = choices()
          ;[
            ...options.map((o) => clean(o.label) + (o.recommended ? ' (Recommended)' : '')),
            'Other…',
          ].forEach((label, i) => {
            lines.push(
              (cursor === i ? '❯ ' : '  ') +
                (q.type === 'multiple' && options[i]
                  ? answers[index].selected.includes(options[i].label)
                    ? '[x] '
                    : '[ ] '
                  : '') +
                label,
            )
            if (cursor === i && options[i]?.description)
              lines.push(...wrapTextWithAnsi(clean(options[i].description!), Math.max(1, width)))
          })
          lines.push((q.type === 'multiple' ? 'Space Toggle · ' : '') + 'Enter Next · ← Back · Esc Hide')
        }
      }
      return lines.map((s) => truncateToWidth(s, width))
    },
  }
}

export function questions(pi: ExtensionAPI, activity: Activity) {
  const store = records<Batch>('questions')
  const pending = () => store.all().filter((q) => !q.answers)
  const waiters = new Map<string, (value: string) => void>()
  let hide: (() => void) | undefined
  function status(ctx: ExtensionContext) {
    const n = pending().length
    ctx.ui.setStatus('questions', n ? n + ' pending · /questions' : undefined)
  }
  function task(ctx: ExtensionContext, b: Batch) {
    if (!b.task_id) return
    if (!activity.tasks) throw Error('Task store unavailable')
    const tasks = activity.tasks.db(ctx)
    const t = tasks.get(b.task_id)
    if (!b.answers) {
      if (!['pending', 'running', 'blocked'].includes(t.status)) throw Error('Task cannot wait for input')
      b.previous = t.status
      tasks.update({ id: t.id, status: 'waiting_input' })
    } else if (t.status === 'waiting_input') tasks.update({ id: t.id, status: b.previous })
    activity.tasks.refresh(ctx)
  }
  async function respond(ctx: ExtensionContext, b: Batch, answers: Answer[]) {
    if (
      b.answers ||
      answers.length !== b.questions.length ||
      answers.some((a) => !Array.isArray(a.selected) || (!a.selected.length && !a.custom?.trim()))
    )
      throw Error('Incomplete or expired answers')
    b.answers = answers
    store.save(b)
    try {
      task(ctx, b)
    } catch (e) {
      ctx.ui.notify(String(e), 'warning')
    }
    status(ctx)
    if (b.loop && !pending().some((q) => q.loop === b.loop)) activity.waiting.delete(b.loop)
    const text = JSON.stringify({
      id: b.id,
      agent_id: b.agent_id,
      loop: b.loop,
      questions: b.questions,
      answers,
    })
    let forwarded = false
    if (b.agent_id && activity.deliver) {
      try {
        await activity.deliver(b.agent_id, text)
        forwarded = true
      } catch {
        ctx.ui.notify('Worker unavailable. Returning the answer to the parent.', 'warning')
      }
    }
    const waiter = waiters.get(b.id)
    if (waiter) waiter(forwarded ? 'Answer delivered to ' + b.agent_id : text)
    else if (!forwarded)
      pi.sendMessage(
        { customType: 'lmtp-answer', content: text, display: true },
        { deliverAs: 'followUp', triggerTurn: true },
      )
  }
  expose(
    pi,
    'questions',
    async (ctx, { action, id, answers }) => {
      if (action === 'answer') {
        const batch = pending().find((b) => b.id === id)
        if (!batch) throw Error('Question expired')
        await respond(ctx, batch, answers)
        hide?.()
        hide = undefined
      }
      return pending()
    },
    () => pending().length > 0,
  )
  function show(ctx: ExtensionContext) {
    if (hide) return
    const b = pending()[0]
    if (!b) return ctx.ui.notify('No pending questions')
    let closed = false
    hide = () => {
      closed = true
    }
    void ctx.ui
      .custom<Answer[] | undefined>(
        (tui, _theme, _kb, done) => {
          hide = () => {
            closed = true
            done(undefined)
          }
          if (closed) done(undefined)
          return form(b, done, () => tui.requestRender())
        },
        { overlay: true, overlayOptions: { width: '85%', maxHeight: '90%' } },
      )
      .then(async (answers) => {
        if (closed) return
        hide = undefined
        if (!answers) return
        await respond(ctx, b, answers)
        if (pending().length) show(ctx)
      })
      .catch((e) => {
        hide = undefined
        if (!closed) ctx.ui.notify(String(e), 'error')
      })
  }
  pi.on('session_start', (_, ctx) => {
    if (ctx.mode !== 'tui' && !webEnabled(pi)) return
    store.open(ctx)
    for (const b of pending()) if (b.loop) activity.waiting.add(b.loop)
    status(ctx)
  })
  pi.on('session_shutdown', () => {
    hide?.()
    hide = undefined
    for (const wake of waiters.values()) wake('Session closed. Question still pending.')
    activity.waiting.clear()
    store.close()
  })
  pi.registerCommand('questions', {
    description: 'Open pending questions',
    async handler(_, ctx) {
      if (ctx.mode === 'tui') show(ctx)
    },
  })
  pi.registerTool({
    name: 'ask_user',
    label: 'Ask user',
    description:
      'Ask a batch asynchronously for real preferences, never credentials or permissions. Continue independent work. Answers arrive automatically. If nothing remains, wait_for_answer. Pass task_id for your own pending task. For a worker question, pass agent_id to forward the answer to that active worker.',
    parameters: Type.Object({
      questions: Type.Array(question, { minItems: 1, maxItems: 8 }),
      task_id: Type.Optional(Type.String()),
      agent_id: Type.Optional(Type.String()),
    }),
    async execute(_, p, s, u, ctx) {
      if (!webEnabled(pi) && (!ctx.hasUI || ctx.mode !== 'tui'))
        return result('Interaction unavailable. No answer.')
      for (const q of p.questions) {
        if (['single', 'multiple'].includes(q.type) && !q.options?.length) throw Error('Options required')
        if (new Set(q.options?.map((o) => o.label)).size !== (q.options?.length ?? 0))
          throw Error('Duplicate option')
      }
      const existing = pending().find(
        (b) =>
          b.loop === activity.loop &&
          b.task_id === p.task_id &&
          b.agent_id === p.agent_id &&
          JSON.stringify(b.questions) === JSON.stringify(p.questions),
      )
      if (existing) return result(existing.id)
      const b: Batch = { id: 'q-' + (store.all().length + 1), ...p, loop: activity.loop }
      task(ctx, b)
      store.save(b)
      if (b.loop) activity.waiting.add(b.loop)
      status(ctx)
      if (!webEnabled(pi)) show(ctx)
      return result(b.id)
    },
  })
  pi.registerTool({
    name: 'list_questions',
    label: 'Questions',
    description: 'List pending questions.',
    parameters: Type.Object({}),
    async execute() {
      return result(JSON.stringify(pending()))
    },
  })
  pi.registerTool({
    name: 'wait_for_answer',
    label: 'Wait for answer',
    description: 'Wait for an outstanding question after finishing independent work.',
    parameters: Type.Object({ id: Type.String() }),
    async execute(_, p, signal) {
      const b = store.all().find((q) => q.id === p.id)
      if (!b) throw Error('Unknown question')
      if (b.answers) return result('Already answered. See the answer message.')
      if (b.loop) return result('Loop parked until the answer arrives. End this turn so other loops can run.')
      if (waiters.has(p.id)) throw Error('Already waiting')
      signal?.throwIfAborted()
      return result(
        await new Promise<string>((resolve) => {
          const stop = () => finish('Wait interrupted. Question still pending.')
          function finish(value: string) {
            signal?.removeEventListener('abort', stop)
            waiters.delete(p.id)
            resolve(value)
          }
          waiters.set(p.id, finish)
          signal?.addEventListener('abort', stop, { once: true })
        }),
      )
    },
  })
}
