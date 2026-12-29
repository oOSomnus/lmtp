import { expose } from '../src/web.js'
import type { ExtensionAPI, ExtensionContext, ExtensionFactory } from '@earendil-works/pi-coding-agent'
import {
  Editor,
  matchesKey,
  stripTerminalSequences,
  truncateToWidth,
  wrapTextWithAnsi,
} from '@earendil-works/pi-tui'
import { Board, branchAt, runnable, type Job } from '../src/kanban.js'
import type { Config } from '../src/home.js'
import { form } from './questions.js'
import { operate } from './operator.js'

export function kanban(pi: ExtensionAPI, cfg: Config, bili?: ExtensionFactory) {
  let board: Board | undefined, timer: NodeJS.Timeout | undefined, draw: (() => void) | undefined
  const active = new Map<string, { revision: number; controller: AbortController; done: Promise<void> }>()
  let ticks = 0
  async function run(b: Board, j: Job, ctx: ExtensionContext, signal: AbortSignal) {
    try {
      const letter = await operate(b, j, ctx, cfg, signal, bili)
      if (signal.aborted) b.finish(j, 'Paused')
      else b.finish(j, letter.kind === 'Delivery' ? 'Completed' : 'Waiting reply', letter)
    } catch (error) {
      if (signal.aborted) {
        b.finish(j, 'Paused')
        return
      }
      const model = ctx.model ? ctx.model.provider + '/' + ctx.model.id : 'not selected'
      b.finish(j, 'Failed', {
        kind: 'Assistance',
        body:
          String(error) +
          '\nOperator model: ' +
          model +
          '\nTask stopped. No automatic model switch. Check connectivity, credentials and /settings → Subagents. Press t in task details to retry or r to reply.',
      })
    } finally {
      active.delete(j.id)
    }
  }
  function tick(b: Board, ctx: ExtensionContext) {
    try {
      if (++ticks % 20 === 0) b.recover()
      const jobs = b.jobs()
      const pending = jobs.filter((j) => j.cwd === ctx.cwd && (runnable(j) || active.has(j.id)))
      if (pending.length) {
        const branch = branchAt(ctx.cwd)
        for (const j of pending.reverse()) {
          if (active.has(j.id)) {
            if (j.cancel || j.branch !== branch || active.get(j.id)!.revision !== j.revision)
              active.get(j.id)!.controller.abort()
          } else if (j.branch === branch && active.size < 3) {
            const job = b.claim(j.id, cfg.subagents.max)
            if (!job) continue
            const controller = new AbortController()
            active.set(j.id, {
              revision: job.revision,
              controller,
              done: run(b, job, ctx, controller.signal).catch((e) => ctx.ui.notify(String(e), 'error')),
            })
          }
        }
      }
      const failed = jobs.filter((j) => j.status === 'Failed').length,
        n = jobs.filter((j) => j.owner).length,
        u = b.unread()
      ctx.ui.setStatus(
        'kanban',
        n || u || failed
          ? 'Kanban · ' +
              n +
              ' running · ' +
              u +
              ' unread' +
              (failed ? ' · ' + failed + ' failed · /poteto-kanban' : '')
          : undefined,
      )
      draw?.()
    } catch (e) {
      ctx.ui.notify(String(e), 'error')
    }
  }
  pi.on('session_shutdown', async () => {
    clearInterval(timer)
    timer = undefined
    for (const a of active.values()) a.controller.abort()
    await Promise.all([...active.values()].map((a) => a.done))
    board?.db.close()
    board = undefined
  })
  function open(ctx: ExtensionContext) {
    const b = (board ??= new Board(ctx.cwd))
    if (!timer) timer = setInterval(() => tick(b, ctx), 1000).unref()
    tick(b, ctx)
    return b
  }
  expose(
    pi,
    'board',
    (ctx, { action, id, text, revision }) => {
      const b = open(ctx)
      switch (action) {
        case 'send':
          b.send(text)
          break
        case 'cancel':
          b.cancel(id)
          break
        case 'reply':
          b.reply(id, text, revision)
          break
        case 'read':
          b.read(id)
          break
      }
      return { jobs: b.jobs(), mail: b.mail(), events: id ? b.events(id) : [], branch: branchAt(ctx.cwd) }
    },
    () => active.size > 0 || !!board?.jobs().some((j) => j.cwd === board?.cwd && runnable(j)),
  )
  pi.registerCommand('poteto-kanban', {
    description: 'Send work and review your Inbox',
    async handler(_, ctx) {
      if (ctx.mode !== 'tui' || !ctx.hasUI) return
      const b = open(ctx)
      try {
        await ctx.ui.custom<void>((tui, theme, kb, done) => {
          draw = () => tui.requestRender()
          const accent = (s: string) => theme.fg('accent', s),
            dim = (s: string) => theme.fg('dim', s)
          const editor = new Editor(tui, {
            borderColor: accent,
            selectList: {
              selectedPrefix: accent,
              selectedText: accent,
              description: dim,
              scrollInfo: dim,
              noMatch: dim,
            },
          })
          editor.focused = true

          let inbox = false,
            typing = true,
            selected = '',
            detail: Job | undefined,
            scroll = 0,
            error = '',
            draft = '',
            confirm = false
          let questions: ReturnType<typeof form> | undefined
          const clean = (s: string) =>
            stripTerminalSequences(s).replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, ' ')
          function rows() {
            const jobs = b.jobs()
            if (!inbox)
              return jobs.map((j) => {
                const minutes = Math.floor((Date.now() - j.updated) / 60000)
                const age =
                  minutes < 1 ? 'now' : minutes < 60 ? minutes + 'm' : Math.floor(minutes / 60) + 'h'
                return { id: j.id, job: j, label: j.status + ' · ' + age + ' · ' + j.prompt }
              })
            const byId = new Map(jobs.map((j) => [j.id, j]))
            return b.mail().map((m) => ({
              id: String(m.id),
              job: byId.get(m.job)!,
              label: (m.unread ? '● ' : '  ') + m.kind + ' · ' + byId.get(m.job)!.prompt + ' — ' + m.body,
            }))
          }
          function reply(body: string) {
            if (!detail || !body.trim()) return
            b.reply(detail.id, body, detail.revision)
            questions = undefined
            typing = false
            detail = undefined
            editor.setText(draft)
          }
          function startReply(j: Job) {
            detail = j
            const m = b.mail(j.id)[0]
            if (m?.questions && j.status === 'Waiting reply') {
              questions = form(
                { id: String(m.id), questions: m.questions },
                (answers) => {
                  questions = undefined
                  if (answers)
                    reply(
                      JSON.stringify(answers.map((a, i) => ({ question: m.questions![i].question, ...a }))),
                    )
                },
                () => tui.requestRender(),
              )
            } else {
              typing = true
              editor.setText('')
            }
          }
          return {
            invalidate() {
              editor.invalidate()
              questions?.invalidate()
            },
            handleInput(key: string) {
              try {
                error = ''
                if (questions) return questions.handleInput(key)
                const esc = matchesKey(key, 'escape'),
                  tab = matchesKey(key, 'tab'),
                  enter = matchesKey(key, 'enter')
                if (typing) {
                  if (matchesKey(key, 'ctrl+s')) {
                    const body = editor.getExpandedText().trim()
                    if (!body) return
                    if (detail) reply(body)
                    else {
                      selected = b.send(body).id
                      editor.setText('')
                      draft = ''
                    }
                    return
                  }
                  if (enter) return editor.insertTextAtCursor('\n')
                  if (!esc && !tab) return editor.handleInput(key)
                  typing = false
                  if (detail) {
                    editor.setText(draft)
                    return
                  }
                  draft = editor.getExpandedText()
                  if (esc) return
                }
                if (detail) {
                  if (confirm) {
                    if (key === 'y') {
                      b.cancel(detail.id)
                      detail = undefined
                    }
                    confirm = false
                    return
                  }
                  if (esc) {
                    detail = undefined
                    return
                  }
                  if (key === 'r') startReply(b.get(detail.id))
                  else if (key === 'c') confirm = true
                  else if (key === 't' && ['Failed', 'Cancelled'].includes(b.get(detail.id).status))
                    reply('Retry the original request after checking saved work.')
                  else if (matchesKey(key, 'down')) scroll++
                  else if (matchesKey(key, 'up')) scroll = Math.max(0, scroll - 1)
                  return
                }
                if (esc) return done()
                if (tab) {
                  inbox = !inbox
                  selected = ''
                  return
                }
                if (!inbox && key === 'n') {
                  typing = true
                  return
                }
                const list = rows()
                let index = Math.max(
                  0,
                  list.findIndex((r) => r.id === selected),
                )
                if (matchesKey(key, 'down')) index++
                if (matchesKey(key, 'up')) index--
                const row = list[Math.min(list.length - 1, Math.max(0, index))]
                if (!row) return
                selected = row.id
                if (enter || key === 'r') {
                  scroll = 0
                  detail = row.job
                  if (inbox) b.read(detail.id)
                  if (key === 'r') startReply(detail)
                }
              } catch (e) {
                error = String(e)
              }
            },
            render(width: number) {
              const w = Math.max(1, width - 2),
                height = Math.max(4, tui.terminal.rows - 9)
              const header = [
                accent(theme.bold('POTETO KANBAN')) +
                  '     ' +
                  (inbox ? dim('Send') : accent('Send')) +
                  '     ' +
                  (inbox ? accent('Inbox') : dim('Inbox')) +
                  ' (' +
                  b.unread() +
                  ')   ' +
                  dim(b.jobs().filter((j) => j.owner).length + ' running'),
                '',
              ]
              let lines: string[] = [],
                hint = ''
              if (questions) lines = questions.render(w)
              else if (detail) {
                const j = b.get(detail.id)
                const body = [
                  j.status +
                    ' · ' +
                    j.cwd +
                    ' · ' +
                    j.branch.replace(/^refs\/heads\//, '') +
                    ' · ' +
                    new Date(j.updated).toLocaleString(),
                  j.prompt,
                  '',
                  ...b.mail(j.id).flatMap((m) => [m.kind, m.body, '']),
                  ...(!inbox ? b.events(j.id) : []),
                ]
                const wrapped = body.flatMap((s) => wrapTextWithAnsi(clean(s), w))
                scroll = Math.min(scroll, Math.max(0, wrapped.length - height))
                lines = typing
                  ? ['Reply · ' + clean(j.prompt).replaceAll('\n', ' '), ...editor.render(w)]
                  : wrapped.slice(scroll, scroll + height)
                hint = confirm
                  ? 'Cancel task? y / n'
                  : typing
                    ? 'Ctrl+S Reply   Esc Back'
                    : '↑↓ Scroll   r Reply   t Retry   c Cancel   Esc Back'
              } else {
                if (!inbox)
                  lines.push(
                    ...(typing
                      ? ['What do you want to get done?', ...editor.render(w)]
                      : [dim('n  New request')]),
                    '',
                    accent('Sent'),
                  )
                const list = rows(),
                  index = Math.max(
                    0,
                    list.findIndex((r) => r.id === selected),
                  )
                selected = list[index]?.id ?? ''
                const count = Math.max(1, height - lines.length),
                  offset = Math.max(0, index - count + 1)
                for (const r of list.slice(offset, offset + count)) {
                  const label = clean(r.label).replaceAll('\n', ' ')
                  lines.push(!typing && r.id === selected ? accent('❯ ' + label) : '  ' + label)
                }
                if (!list.length) lines.push(dim(inbox ? 'No mail yet' : 'No requests yet'))
                hint = typing
                  ? 'Ctrl+S Send   Tab Inbox   Esc Sent'
                  : 'Tab Switch   ↑↓ Select   Enter Open   r Reply   Esc Close'
              }
              return [...header, ...lines, error ? theme.fg('error', clean(error)) : '', dim(hint)].map(
                (s) => ' ' + truncateToWidth(s, w),
              )
            },
          }
        })
      } finally {
        draw = undefined
      }
    },
  })
}
