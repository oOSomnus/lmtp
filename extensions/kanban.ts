import { getSupportedThinkingLevels } from '@earendil-works/pi-ai'
import { systemUsage } from '../src/system-usage.js'
import { Boards, targets, project } from '../src/boards.js'
import { cacheSummary } from '../src/runtime.js'
import { homedir } from 'node:os'
import { existsSync } from 'node:fs'
import { expose } from '../src/web.js'
import type { ExtensionAPI, ExtensionContext, ExtensionFactory } from '@earendil-works/pi-coding-agent'
import {
  Editor,
  matchesKey,
  stripTerminalSequences,
  truncateToWidth,
  wrapTextWithAnsi,
} from '@earendil-works/pi-tui'
import { Board, branchAt, runnable, type Job, type RunEvent, sanitize } from '../src/kanban.js'
import type { Config } from '../src/home.js'
import { form } from './questions.js'
import { operate } from './operator.js'

export function kanban(
  pi: ExtensionAPI,
  cfg: Config,
  bili?: ExtensionFactory,
  trusted?: (target: string) => boolean,
) {
  let board: Boards | undefined, timer: NodeJS.Timeout | undefined, draw: (() => void) | undefined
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
      const model = j.model || (ctx.model ? ctx.model.provider + '/' + ctx.model.id : 'not selected')
      b.finish(j, 'Failed', {
        kind: 'Assistance',
        body:
          sanitize(String(error)) +
          '\nOperator model: ' +
          model +
          '\nTask stopped. No automatic model switch. Check connectivity, credentials and /settings → Subagents. Press t in task details to retry or r to reply.',
      })
    } finally {
      active.delete(j.id)
    }
  }
  function tick(b: Boards, ctx: ExtensionContext) {
    try {
      if (++ticks % 20 === 0) b.recover()
      const jobs = b.jobs()
      const pending = jobs.filter((j) => runnable(j) || active.has(j.id))
      if (pending.length) {
        for (const j of pending.reverse()) {
          let branch: string
          try {
            branch = branchAt(b.trustedProject(j.cwd))
          } catch {
            active.get(j.id)?.controller.abort()
            continue
          }
          if (active.has(j.id)) {
            if (j.cancel || j.branch !== branch || active.get(j.id)!.revision !== j.revision)
              active.get(j.id)!.controller.abort()
          } else if (j.branch === branch) {
            const owner = b.board(j.id)
            const job = owner.claim(j.id, cfg.subagents.max)
            if (!job) continue
            const controller = new AbortController()
            active.set(j.id, {
              revision: job.revision,
              controller,
              done: run(owner, job, ctx, controller.signal).catch((e) => ctx.ui.notify(String(e), 'error')),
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
    draw = undefined
    linked = ''
    clearInterval(timer)
    timer = undefined
    for (const a of active.values()) a.controller.abort()
    await Promise.all([...active.values()].map((a) => a.done))
    board?.close()
    board = undefined
  })
  function open(ctx: ExtensionContext) {
    const b = (board ??= new Boards(ctx.cwd, trusted))
    if (!timer) timer = setInterval(() => tick(b, ctx), 1000).unref()
    return b
  }
  expose(
    pi,
    'board',
    (
      ctx,
      {
        action,
        id,
        text,
        revision,
        cwd,
        model,
        effort,
        branch,
        after,
        before,
        limit,
        offset,
        includeArchived,
      },
    ) => {
      const b = open(ctx)
      const current = ctx.model ? ctx.model.provider + '/' + ctx.model.id : undefined
      if (action === 'projects')
        return {
          projects: b.projects(),
          targets: targets(cwd || ctx.cwd).map((path) => ({ path, branch: branchAt(path) })),
        }
      if (action === 'reports') return b.board(id).reports(id, before)
      if (action === 'events') return b.board(id).trace(id, after, before, limit)
      const available = [...ctx.modelRegistry.getAvailable()]
      // A session model may be resolved outside the registry's available list.
      if (ctx.model && !available.some((m) => m.provider + '/' + m.id === current))
        available.unshift(ctx.model)
      if (action === 'send') {
        const selected = model ? available.find((m) => m.provider + '/' + m.id === model) : ctx.model
        if (model && !selected) throw Error('Unknown model')
        const level = selected && getSupportedThinkingLevels(selected).find((v) => v === effort)
        if (effort && !level) throw Error('Unsupported thinking level')
        id = b.send(text, cwd || ctx.cwd, model || current, branch, level).id
      }
      if (action === 'archive' || action === 'restore')
        b.board(id).archive(id, action === 'archive', revision)
      if (action === 'cancel') b.cancel(id)
      if (action === 'reply' || action === 'retry' || action === 'supplement')
        b.reply(
          id,
          action === 'retry' ? 'Retry the original request after checking saved work.' : text,
          revision,
          action === 'supplement',
        )
      if (action === 'read') b.read(id)
      const detail = id ? b.detail(id) : {},
        jobs = b.jobs(includeArchived === true)
      const selected = id ? b.get(id) : undefined
      let waiting =
        selected && runnable(selected)
          ? !existsSync(selected.cwd)
            ? 'Directory unavailable'
            : selected.branch !== branchAt(selected.cwd)
              ? 'Waiting for original branch: ' + selected.branch
              : 'Queued · waiting for an execution slot'
          : undefined
      if (selected && runnable(selected) && existsSync(selected.cwd)) {
        try {
          b.trustedProject(selected.cwd)
        } catch (e) {
          waiting = String(e)
        }
      }
      return {
        ...detail,
        homeDir: homedir(),
        system: systemUsage(),
        id,
        projects: b.projects(),
        current,
        efforts: Object.fromEntries(
          available.map((m) => [m.provider + '/' + m.id, getSupportedThinkingLevels(m)]),
        ),
        models: available.map((m) => m.provider + '/' + m.id),
        total: jobs.length,
        jobs: jobs
          .slice(offset || 0, limit ? (offset || 0) + limit : undefined)
          .map(({ owner, file, ...j }) => ({
            ...j,
            waiting: j.id === id ? waiting : undefined,
            running: !!owner,
          })),
        mail: b.mail(),
        sent: b.sentPreviews(),
        events: id ? b.board(id).events(id) : [],
        reports: id ? b.board(id).reports(id) : [],
        trace: id ? b.board(id).trace(id) : [],
        branch: branchAt(ctx.cwd),
      }
    },
    () => active.size > 0 || !!board?.jobs().some((j) => runnable(j)),
  )
  let linked = ''
  pi.on('session_start', (_, ctx) => {
    const marker = ctx.sessionManager
      .getEntries()
      .find((e) => e.type === 'custom' && e.customType === 'lmtp-kanban')
    linked = marker?.type === 'custom' ? (marker.data as { id: string }).id : ''
    if (linked && ctx.mode === 'tui') void show(ctx, linked).catch((e) => ctx.ui.notify(String(e), 'error'))
  })
  pi.on('input', (e, ctx) => {
    if (!linked) return
    try {
      const b = open(ctx),
        job = b.get(linked)
      if (job.sessionId !== ctx.sessionManager.getSessionId()) throw Error('Open the original Kanban session')
      b.reply(linked, e.text, job.revision)
      ctx.ui.notify('Kanban · Reply queued', 'info')
    } catch (e) {
      ctx.ui.notify(String(e), 'error')
    }
    return { action: 'handled' }
  })
  pi.registerCommand('poteto-kanban', {
    description: 'Send work and review your Inbox',
    async handler(_, ctx) {
      await show(ctx, linked)
    },
  })
  async function show(ctx: ExtensionContext, initial: string) {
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
          typing = !initial,
          selected = '',
          detail: Job | undefined = initial ? b.get(initial) : undefined,
          target = ctx.cwd,
          targetBranch = branchAt(ctx.cwd),
          model = ctx.model ? ctx.model.provider + '/' + ctx.model.id : undefined,
          choices: string[] = [],
          pickingModel = false,
          picker = false,
          filter = false,
          query = '',
          view = 1,
          follow = true,
          pick = 0,
          scroll = 0,
          error = '',
          draft = '',
          confirm = false
        let trace: RunEvent[] = [],
          traceJob = '',
          page = false
        let questions: ReturnType<typeof form> | undefined
        const clean = (s: string) => stripTerminalSequences(s).replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, ' ')
        function rows() {
          const jobs = b
            .jobs()
            .filter((j) =>
              [j.prompt, j.cwd, j.status, j.branch].join(' ').toLowerCase().includes(query.toLowerCase()),
            )
          if (!inbox)
            return jobs.map((j) => {
              const minutes = Math.floor((Date.now() - j.updated) / 60000)
              const age = minutes < 1 ? 'now' : minutes < 60 ? minutes + 'm' : Math.floor(minutes / 60) + 'h'
              return {
                id: j.id,
                job: j,
                label: j.cwd.split('/').pop() + ' · ' + j.status + ' · ' + age + ' · ' + j.prompt,
              }
            })
          const byId = new Map(jobs.map((j) => [j.id, j]))
          return b
            .mail()
            .filter((m) => byId.has(m.job))
            .map((m) => ({
              id: m.job + ':' + m.id,
              job: byId.get(m.job)!,
              label: (m.unread ? '● ' : '  ') + m.kind + ' · ' + byId.get(m.job)!.prompt + ' — ' + m.body,
            }))
        }
        let deferred = false
        function reply(body: string) {
          if (!detail || !body.trim()) return
          b.reply(detail.id, body, detail.revision, deferred)
          deferred = false
          questions = undefined
          typing = false
          detail = undefined
          editor.setText(draft)
        }
        function startReply(j: Job, queue = false) {
          deferred = queue
          detail = j
          const m = b.mail(j.id)[0]
          if (m?.questions && j.status === 'Waiting reply') {
            questions = form(
              { id: m.job + ':' + m.id, questions: m.questions },
              (answers) => {
                questions = undefined
                if (answers)
                  reply(JSON.stringify(answers.map((a, i) => ({ question: m.questions![i].question, ...a }))))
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
              if (picker || filter) {
                const value = editor.getExpandedText().trim()
                const options = choices.filter((p) => p.includes(value))
                if (esc || enter) {
                  if (enter && pickingModel) {
                    if (!options[pick]) throw Error('Select an available model')
                    model = options[pick]
                  } else if (enter && picker) {
                    target = project(options.includes(value) ? value : options[pick] || value)
                    targetBranch = branchAt(target)
                  }
                  pickingModel = false
                  if (enter && filter) query = value
                  picker = filter = false
                  editor.setText(draft)
                  return
                }
                if (matchesKey(key, 'down')) pick = Math.min(options.length - 1, pick + 1)
                else if (matchesKey(key, 'up')) pick = Math.max(0, pick - 1)
                else {
                  pick = 0
                  editor.handleInput(key)
                }
                return
              }
              if (
                !detail &&
                (matchesKey(key, 'ctrl+o') ||
                  matchesKey(key, 'ctrl+p') ||
                  (!typing && (key === 'p' || key === '/')))
              ) {
                draft = editor.getExpandedText()
                pickingModel = matchesKey(key, 'ctrl+o')
                choices = pickingModel
                  ? ctx.modelRegistry.getAvailable().map((m) => m.provider + '/' + m.id)
                  : [...new Set([...targets(target), ...b.projects()])]
                picker = key !== '/'
                filter = !picker
                pick = 0
                editor.setText(filter ? query : '')
                return
              }
              if (typing) {
                if (matchesKey(key, 'ctrl+s')) {
                  const body = editor.getExpandedText().trim()
                  if (!body) return
                  if (detail) reply(body)
                  else {
                    detail = b.send(body, target, model, targetBranch)
                    selected = detail.id
                    typing = false
                    view = 1
                    follow = true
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
                if (tab) {
                  detail = undefined
                  inbox = true
                  selected = ''
                  return
                }
                if (/^[1-6]$/.test(key)) {
                  view = Number(key)
                  scroll = 0
                  follow = true
                  return
                }
                if (matchesKey(key, 'pageUp')) {
                  page = true
                  follow = false
                  scroll = 0
                  return
                }
                if (key === 'f') {
                  follow = !follow
                  return
                }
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
                if (key === 's' && b.get(detail.id).owner) startReply(b.get(detail.id), true)
                else if (key === 'r') startReply(b.get(detail.id))
                else if (key === 'c') confirm = true
                else if (key === 't' && ['Failed', 'Cancelled'].includes(b.get(detail.id).status)) {
                  deferred = false
                  reply('Retry the original request after checking saved work.')
                } else if (matchesKey(key, 'down')) scroll++
                else if (matchesKey(key, 'up')) {
                  follow = false
                  scroll = Math.max(0, scroll - 1)
                }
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
                detail = b.link(row.job.id)
                view = 1
                follow = true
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
            if (picker || filter) {
              lines = [
                pickingModel
                  ? 'Model'
                  : picker
                    ? 'Project · absolute path'
                    : 'Filter projects / status / request',
                ...editor.render(w),
                ...(picker
                  ? choices
                      .filter((p) => p.includes(editor.getExpandedText().trim()))
                      .map((p, i) => (i === pick ? '❯ ' : '  ') + clean(p))
                  : []),
              ].slice(0, height)
              hint = '↑↓ Select   Enter Apply   Esc Back'
            } else if (questions) lines = questions.render(w)
            else if (detail) {
              const j = b.get(detail.id)
              const { agents, tasks, thread, metrics, runtime } = b.detail(j.id)
              if (traceJob !== j.id) {
                traceJob = j.id
                trace = []
                page = false
              }
              const db = b.board(j.id)
              if (page && trace.length) trace.unshift(...db.trace(j.id, 0, trace[0].id))
              page = false
              trace.push(...db.trace(j.id, trace.at(-1)?.id))
              const latest = new Map(trace.filter((e) => e.call).map((e) => [e.call, e.id]))

              const events = trace.filter((e) =>
                view === 1
                  ? (e.kind === 'assistant' || e.kind === 'stream') &&
                    !!e.body &&
                    (!e.call || latest.get(e.call) === e.id)
                  : view === 5
                    ? e.kind === 'file'
                    : view === 6
                      ? e.kind === 'check'
                      : e.kind !== 'stream',
              )
              const feed = events.map((e) => ({
                time: e.time,
                text:
                  new Date(e.time).toLocaleTimeString() +
                  ' ' +
                  (e.failed ? '✗' : e.kind === 'start' ? '●' : '·') +
                  ' ' +
                  [e.agent, e.tool, e.body, e.elapsed != null ? e.elapsed + 'ms' : '']
                    .filter(Boolean)
                    .join(' '),
              }))
              if (view === 1)
                for (const m of thread) feed.push({ time: m.time || 0, text: m.kind + ' · ' + m.body })
              const body =
                view === 3
                  ? agents.map((a) => '├ ' + [a.id, a.role, a.model, a.status, a.output].join(' · '))
                  : view === 4
                    ? tasks.map((a) => [a.id, a.status, a.title, a.owner, a.progress || a.result].join(' · '))
                    : feed.sort((a, b) => a.time - b.time).map((r) => r.text)
              if (view === 3 && runtime)
                for (const r of runtime.runs)
                  body.push(
                    [
                      r.agent || r.entry,
                      r.status,
                      r.tokens + ' tokens',
                      r.cached + ' cached' + (cacheSummary(r) ? ' (' + cacheSummary(r) + ')' : ''),
                      '$' + Number(r.cost).toFixed(4),
                    ].join(' · '),
                  )
              const wrapped = body.flatMap((s) => wrapTextWithAnsi(clean(s), w))
              const size = Math.max(1, height - 4)
              scroll = Math.min(follow ? Infinity : scroll, Math.max(0, wrapped.length - size))
              lines = typing
                ? [
                    (deferred ? 'Supplement · ' : 'Reply · ') + clean(j.prompt).replaceAll('\n', ' '),
                    ...editor.render(w),
                  ]
                : [
                    accent(clean(j.status + ' · ' + j.cwd + ' · ' + j.branch + ' · Run ' + (j.run || 0))),
                    dim(
                      clean(
                        [
                          j.model,
                          metrics.tokens + ' tokens',
                          cacheSummary(metrics),
                          j.started
                            ? Math.floor(((j.owner ? Date.now() : j.updated) - j.started) / 1000) + 's'
                            : '',
                          tasks.length
                            ? '█'
                                .repeat(
                                  Math.round(
                                    (10 * tasks.filter((a) => a.status === 'completed').length) /
                                      tasks.length,
                                  ),
                                )
                                .padEnd(10, '░')
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · '),
                      ),
                    ),
                    clean(j.prompt.replaceAll('\n', ' ')),
                    dim(
                      [
                        'Chat',
                        'Timeline',
                        'Agents ' + agents.length,
                        'Tasks ' + tasks.filter((t) => t.status === 'completed').length + '/' + tasks.length,
                        'Files',
                        'Checks',
                      ]
                        .map((v, i) => (i + 1 === view ? '[' + v + ']' : v))
                        .join('  '),
                    ),
                    ...wrapped.slice(scroll, scroll + size),
                  ]
              hint = confirm
                ? 'Cancel task? y / n'
                : typing
                  ? 'Ctrl+S Reply   Esc Back   /skill:<name> for skills'
                  : '1-6 Views   PgUp Earlier   f Follow   ↑↓ Scroll   r Reply   s Supplement   t Retry   c Cancel   Esc Back'
            } else {
              if (!inbox)
                lines.push(
                  ...(typing
                    ? [
                        'What do you want to get done?',
                        clean(target + ' · ' + targetBranch + ' · ' + (model || '')),
                        ...editor.render(w),
                      ]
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
                ? 'Ctrl+P Project   Ctrl+O Model   Ctrl+S Send   Tab Inbox   Esc Sent   /skill:<name> for skills'
                : 'p Project   / Filter   Tab Switch   ↑↓ Select   Enter Open   r Reply   Esc Close'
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
  }
}
