'use client'
import { SystemUsageBar, ProgressBar, TimelineBar, UsageMeter, type SystemUsage } from './ProgressBar'
import { MarkdownBody } from './MarkdownBody'
import { TaskDetails } from './LmtpForms'
import { projectLabels } from '@/lib/project-label'
import { createdAt, jobGroups } from '@/lib/job-groups'
import { hitRate } from '@/lib/usage-display'
import { createPortal } from 'react-dom'
import type { SkillsResponse } from '@/lib/api-types'
import { sessionDeepLink } from '@/lib/session-links'
import { useState, useCallback, useEffect, useRef } from 'react'
import {
  RuntimePanel,
  Questions,
  post,
  duration,
  type Job,
  type Mail,
  type Data,
  type T,
  type Input,
} from './LmtpForms'
type EventRow = {
  id: number
  time: number
  run: number
  kind: string
  agent?: string
  body: string
  call?: string
  tool?: string
  elapsed?: number
  failed?: boolean
  tokens?: number
  cost?: number
  context?: number
}
type BoardData = Data & {
  id?: string
  thread?: Mail[]
  sent?: Pick<Mail, 'job' | 'time' | 'body'>[]
  homeDir?: string
  system?: SystemUsage
  metrics?: {
    inputTokens?: number
    tokens: number
    cost: number
    cached?: number
    checks?: { passed: number; failed: number }
  }
  reports?: EventRow[]
  trace: EventRow[]
  current?: string
  models: string[]
  efforts?: Record<string, string[]>
  projects: string[]
}
type Target = { path: string; branch: string }
const shortBranch = (b: string) => b.replace(/^refs\/heads\//, '') || '—'
const clock = (time: number) => new Date(time).toLocaleTimeString()
function mailTitle(prompt: string) {
  const firstLine = prompt.trim().split(/\r?\n/, 1)[0]
  const sentence = firstLine.split(/(?<=[。！？])|(?<=[.!?])\s/, 1)[0]
  const chars = Array.from(sentence)
  return chars.length > 60 ? chars.slice(0, 59).join('') + '…' : sentence
}

function MailEditor({
  draft,
  send,
  close,
  t,
  children,
  replyTo,
  disabled,
  cwd,
}: {
  draft: string
  send: (text: string, fields: Input) => Promise<boolean>
  close: () => void
  t: T
  children?: React.ReactNode
  replyTo?: string
  disabled?: boolean
  cwd?: string
}) {
  const key = 'kb:' + draft
  const textarea = useRef<HTMLTextAreaElement>(null)
  const [skills, setSkills] = useState<string[]>([])
  const pending = useRef<AbortController | null>(null)
  const refreshSkills = useCallback(async () => {
    if (!cwd || pending.current) return
    const request = new AbortController()
    pending.current = request
    try {
      const response = await fetch('/api/skills?cwd=' + encodeURIComponent(cwd), {
        signal: request.signal,
        cache: 'no-store',
      })
      if (!response.ok) return
      const { skills } = (await response.json()) as SkillsResponse
      if (!request.signal.aborted) setSkills([...new Set(skills.map((skill) => skill.name))].sort())
    } catch {
      if (!request.signal.aborted) setSkills([])
    } finally {
      if (pending.current === request) pending.current = null
    }
  }, [cwd])
  useEffect(() => {
    setSkills([])
    void refreshSkills()
    return () => {
      pending.current?.abort()
      pending.current = null
    }
  }, [refreshSkills])
  const insertSkill = (name: string) => {
    const area = textarea.current
    if (!area) return
    const start = area.selectionStart ?? area.value.length
    const end = area.selectionEnd ?? start
    const before = area.value.slice(0, start)
    const after = area.value.slice(end)
    const lead = before && !/\s$/.test(before) ? ' ' : ''
    const token = lead + '/skill:' + name + ' '
    const value = before + token + after
    area.value = value
    sessionStorage.setItem(key, value)
    const cursor = before.length + token.length
    area.focus()
    area.setSelectionRange(cursor, cursor)
  }
  return (
    <form
      className="lm-write"
      onSubmit={async (event) => {
        event.preventDefault()
        const { message, ...fields } = Object.fromEntries(new FormData(event.currentTarget))
        const body = String(message).trim()
        if (!body || disabled) return
        if (await send(body, fields)) {
          sessionStorage.removeItem(key)
          close()
        }
      }}
    >
      <div className="lm-write-title">
        <b>{replyTo ? '↩ ' + t('lmtp.MailReply') + ' · ' + replyTo : t('lmtp.Write')}</b>
        <button type="button" aria-label={t('lmtp.Close')} onClick={close}>
          ×
        </button>
      </div>
      {children}
      <div className="lm-address">
        <span>Skill</span>
        <select
          aria-label="Skill reference"
          onFocus={refreshSkills}
          value=""
          onChange={(event) => {
            const select = event.currentTarget
            const name = select.value
            if (name) insertSkill(name)
            select.value = ''
          }}
        >
          <option value="">{skills.length ? 'Insert skill…' : 'No skills found'}</option>
          {skills.map((name) => (
            <option key={name} value={name}>
              /skill:{name}
            </option>
          ))}
        </select>
        <small style={{ color: 'var(--text-muted)' }}>
          <code>/skill:&lt;name&gt;</code> inserts skill instructions
        </small>
      </div>
      <textarea
        ref={textarea}
        name="message"
        required
        rows={replyTo ? 4 : 12}
        autoFocus={!!replyTo}
        aria-label={t('lmtp.Body')}
        placeholder={t('lmtp.Body')}
        defaultValue={sessionStorage.getItem(key) ?? ''}
        onChange={(e) => sessionStorage.setItem(key, e.target.value)}
      />
      <div className="lm-row">
        <button className="lm-primary" disabled={disabled}>
          {t('lmtp.Send')}　➤
        </button>
      </div>
    </form>
  )
}

export function Kanban({
  navHost,
  session,
  cwd,
  projects,
  aliases,
  homeDir,
  linked,
  refresh,
  t,
}: {
  navHost: HTMLElement | null
  session: string
  cwd: string
  projects: string[]
  aliases?: ReadonlyMap<string, string>
  homeDir?: string
  linked?: boolean
  refresh: () => void
  t: T
}) {
  const [data, set] = useState<BoardData>(),
    [error, fail] = useState(''),
    [busy, working] = useState(false)
  const [model, setModel] = useState('')
  const [effort, setEffort] = useState('')
  const selected = model && data?.models.includes(model) ? model : data?.current || data?.models[0] || ''
  const levels = data?.efforts?.[selected] ?? []
  const supportsEffort = levels.some((level) => level !== 'off')
  const [unread, unreadOnly] = useState(false)
  const [status, chooseStatus] = useState('')
  const [composing, compose] = useState(false)
  const [mode, change] = useState('inbox'),
    [filter, select] = useState(''),
    [query, search] = useState(''),
    [branch, byBranch] = useState('')
  const [id, choose] = useState(() =>
    !linked && location.hash.startsWith('#kanban=') ? location.hash.slice(8) : '',
  )
  const [targetError, setTargetError] = useState('')
  const [retryTargets, reloadTargets] = useState(0)
  const [resolvedFor, resolveTarget] = useState('')
  const [target, pick] = useState(cwd),
    [targets, options] = useState<Target[]>([]),
    [folder, browse] = useState<{
      path: string
      parentPath?: string
      directories: { path: string; name: string }[]
    }>()
  const seq = useRef(0),
    locked = useRef(false),
    initial = useRef(linked && !id)
  const call = useCallback(
    async (input: Input) => (await post('/api/v1/lmtp', { session, name: 'board', ...input })).data,
    [session],
  )
  function navigate(value: string) {
    initial.current = false
    choose(value)
    history.replaceState(
      history.state,
      '',
      location.pathname + location.search + (value ? '#kanban=' + value : ''),
    )
  }
  const run = useCallback(
    async (input: Input = {}, poll = false) => {
      if (locked.current) return false
      const n = ++seq.current
      if (!poll) {
        locked.current = true
        working(true)
      }
      try {
        const result: BoardData = await call({ id, includeArchived: true, ...input })
        if (n !== seq.current) return false
        set(result)
        if (!poll) fail('')
        if (input.action === 'send' && result.id) {
          compose(false)
          change('sent')
          unreadOnly(false)
          navigate(result.id)
          refresh()
        } else if (initial.current) {
          initial.current = false
          const match = result.jobs.find((j) => j.sessionId === session)
          if (match) navigate(match.id)
        }
        return true
      } catch (e) {
        if (n === seq.current) fail(String(e))
        return false
      } finally {
        if (!poll) {
          locked.current = false
          working(false)
        }
      }
    },
    [call, id, session],
  )
  useEffect(() => {
    const snapshot = () => (id && !document.hidden ? { action: 'read' } : {})
    void run(snapshot())
    const visible = () => {
      if (!document.hidden) void run(snapshot(), true)
    }
    document.addEventListener('visibilitychange', visible)
    const timer = setInterval(() => {
      visible()
    }, 3500)
    return () => {
      document.removeEventListener('visibilitychange', visible)
      clearInterval(timer)
      seq.current++
    }
  }, [run])
  useEffect(() => {
    let stale = false
    resolveTarget('')
    setTargetError('')
    options([])
    void call({ action: 'projects', cwd: target })
      .then((r) => {
        if (stale) return
        if (!r.targets?.[0]?.path) throw Error(t('lmtp.Selectaprojectfirst'))
        options(r.targets)
        resolveTarget(target)
      })
      .catch((e) => {
        if (!stale) setTargetError(String(e))
      })
    return () => {
      stale = true
    }
  }, [target, call, retryTargets])
  async function directory(path: string) {
    try {
      const r = await fetch('/api/cwd/browse?path=' + encodeURIComponent(path))
      const result = await r.json()
      if (!r.ok) throw Error(result.error)
      browse(result)
    } catch (e) {
      fail(String(e))
    }
  }
  const groups = [
    ['Queued', 'Paused'],
    ['Planning', 'Working', 'Reviewing'],
    ['Waiting reply'],
    ['Completed'],
    ['Failed', 'Cancelled'],
  ]
  const labels = [
    t('lmtp.Queued'),
    t('lmtp.Running'),
    t('lmtp.Waiting'),
    t('lmtp.Completed'),
    t('lmtp.Stopped'),
  ]
  const archived = mode === 'archive'
  const archiveCount = data?.jobs.filter((j) => j.archivedAt).length ?? 0
  const sent = new Map(data?.sent?.map((mail) => [mail.job, mail]))
  const latestMail = new Map<string, Mail>()
  const unreadJobs = new Set<string>()
  for (const mail of data?.mail ?? []) {
    if (!latestMail.has(mail.job)) latestMail.set(mail.job, mail)
    if (mail.unread) unreadJobs.add(mail.job)
  }
  const jobs = (data?.jobs || []).filter(
    (j) =>
      Boolean(j.archivedAt) === archived &&
      (!status || j.status === status) &&
      (mode !== 'inbox' || latestMail.has(j.id)) &&
      (!unread || unreadJobs.has(j.id)) &&
      (!filter || j.cwd === filter) &&
      (!branch || j.branch === branch) &&
      [
        j.cwd,
        aliases?.get(j.cwd),
        j.status,
        j.branch,
        j.prompt,
        latestMail.get(j.id)?.body,
        sent.get(j.id)?.body,
      ]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase()),
  )
  const paths = [
    ...new Set(
      [cwd, ...projects, ...(data?.projects || []), ...targets.map((v) => v.path), target].filter(Boolean),
    ),
  ]
  const label = projectLabels(
    [...paths, ...(data?.jobs.map((j) => j.cwd) ?? [])],
    data?.homeDir ?? homeDir,
    aliases,
  )
  const current = resolvedFor === target ? targets[0] : undefined
  const system = data?.system
  const job = data?.jobs.find((j) => j.id === id)
  const filters = data && (
    <div className="lm-row lm-filters">
      <select aria-label={t('lmtp.Status')} value={status} onChange={(e) => chooseStatus(e.target.value)}>
        <option value="">{t('lmtp.Status')}</option>
        {groups.flat().map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
      {!archived && (
        <button aria-pressed={unread} onClick={() => unreadOnly(!unread)}>
          {t('lmtp.Unread')}
        </button>
      )}
      <select aria-label={t('lmtp.AllProjects')} value={filter} onChange={(e) => select(e.target.value)}>
        <option value="">{t('lmtp.AllProjects')}</option>
        {paths.map((p) => (
          <option key={p} value={p} title={p}>
            {label(p)}
          </option>
        ))}
      </select>
      <select aria-label={t('lmtp.BranchFilter')} value={branch} onChange={(e) => byBranch(e.target.value)}>
        <option value="">{t('lmtp.BranchFilter')}</option>
        {[...new Set(data.jobs.map((j) => j.branch))].map((v) => (
          <option key={v} value={v}>
            {shortBranch(v)}
          </option>
        ))}
      </select>
      <input
        aria-label={t('lmtp.FilterJobs')}
        type="search"
        placeholder={t('lmtp.FilterJobs')}
        value={query}
        onChange={(e) => search(e.target.value)}
      />
    </div>
  )
  function grouped(rows: Job[], column: string) {
    const names = [t('lmtp.Today'), t('lmtp.Yesterday'), t('lmtp.Earlier')]
    return jobGroups(rows).map((items, index) => {
      if (!items.length) return null
      const key = 'lmtp.kanban.' + column + '.' + index
      return (
        <JobGroup
          key={key}
          storageKey={key}
          expanded={index === 0}
          title={names[index]}
          rows={items}
          card={card}
        />
      )
    })
  }
  function canArchive(j: Job) {
    return !j.running && ['Completed', 'Failed', 'Cancelled'].includes(j.status)
  }
  function archiveLabel(j: Job) {
    return j.archivedAt ? t('lmtp.Restore') : t('lmtp.Archive')
  }
  async function toggleArchive(j: Job) {
    if (await run({ action: j.archivedAt ? 'restore' : 'archive', id: j.id, revision: j.revision })) {
      if (id === j.id) navigate('')
      else if (id) await run({ id })
    }
  }
  function mailTime(j: Job) {
    return mode === 'sent' ? sent.get(j.id)?.time || createdAt(j) : (latestMail.get(j.id)?.time ?? j.updated)
  }
  function mailbox() {
    return (
      <div className="lm-mailbox">
        {jobs.length ? (
          jobs.sort((a, b) => mailTime(b) - mailTime(a)).map(card)
        ) : (
          <p className="lm-empty">{t('lmtp.NoResults')}</p>
        )}
      </div>
    )
  }
  function card(j: Job) {
    const mail = latestMail.get(j.id)
    const date = new Date(mailTime(j))
    const outgoing = mode === 'sent' || !mail
    return (
      <div className="lm-card-wrap lm-thread" key={j.id} data-unread={unreadJobs.has(j.id) || undefined}>
        <button className="lm-card" aria-current={id === j.id || undefined} onClick={() => navigate(j.id)}>
          <span className="lm-sender" title={j.cwd}>
            {unreadJobs.has(j.id) && <i aria-label={t('lmtp.Unread')} />}
            {outgoing && t('lmtp.To') + ' · '}Operator · {label(j.cwd)} / {shortBranch(j.branch)}
          </span>
          <strong>{mailTitle(j.prompt)}</strong>
          <span className="lm-preview">{outgoing ? sent.get(j.id)?.body || j.prompt : mail.body}</span>
          <span className="lm-state" data-running={j.running || undefined}>
            {j.status}
          </span>
          <time dateTime={date.toISOString()} title={date.toLocaleString()}>
            {date.toDateString() === new Date().toDateString()
              ? date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
              : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
          </time>
        </button>
        {archiveAction(j)}
      </div>
    )
  }
  function archiveAction(j: Job) {
    return (
      canArchive(j) && (
        <button
          type="button"
          className="lm-card-action"
          aria-label={archiveLabel(j)}
          title={archiveLabel(j)}
          onClick={() => toggleArchive(j)}
        >
          <svg
            aria-hidden="true"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="3" y="3" width="18" height="4" rx="1" />
            <path d="M5 7v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7" />
            <path d={j.archivedAt ? 'M12 17v-7m-3 3 3-3 3 3' : 'M12 10v7m-3-3 3 3 3-3'} />
          </svg>
        </button>
      )
    )
  }
  const folders = [
    {
      key: 'inbox',
      title: t('lmtp.Inbox'),
      count: data?.mail.filter((mail) => mail.unread).length ?? 0,
      path: 'M3 13l3-9h12l3 9v7H3z M3 13h5l2 3h4l2-3h5',
    },
    { key: 'sent', title: t('lmtp.Sent'), path: 'M3 3l18 9-18 9 3-9z M6 12h15' },
    { key: 'board', title: t('lmtp.Board'), path: 'M3 4h18v16H3z M7 8h10M7 12h10M7 16h10' },
    {
      key: 'archive',
      title: t('lmtp.Archived'),
      count: archiveCount,
      path: 'M3 4h18v4H3z M5 8v12h14V8M10 12h4',
    },
  ]
  const folderTitle = folders.find((item) => item.key === mode)?.title
  const navigation = (
    <div className="lm-folders">
      <button
        className="lm-new-job"
        onClick={() => {
          navigate('')
          compose(true)
        }}
      >
        <svg
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <path d="M14 5l5 5M4 20l5-1L21 7l-5-5L4 14z" />
        </svg>
        {t('lmtp.Write')}
      </button>
      {folders.map((item) => (
        <button
          key={item.key}
          className="lm-view"
          data-folder={item.key}
          aria-pressed={!composing && item.key === mode}
          onClick={() => {
            compose(false)
            navigate('')
            unreadOnly(false)
            change(item.key)
          }}
        >
          <svg
            width="17"
            height="17"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d={item.path} />
          </svg>
          {item.title}
          {item.count != null && <span>{item.count}</span>}
        </button>
      ))}
    </div>
  )
  return (
    <>
      {error && (
        <p role="alert">
          {error} <button onClick={() => run()}>{t('lmtp.Retry')}</button>
        </p>
      )}
      <fieldset className="lm-board-shell" disabled={busy}>
        {!navHost && !id && !composing && navigation}
        {id && (
          <div className="lm-row lm-tabs lm-views">
            <button className="lm-back" onClick={() => navigate('')}>
              ← {folderTitle}
            </button>
            {job && canArchive(job) && (
              <button onClick={() => toggleArchive(job)}>{archiveLabel(job)}</button>
            )}
            {job?.sessionId && (
              <a
                className="workspace-chat-link"
                href={sessionDeepLink(job.sessionId)}
                onClick={() => {
                  sessionStorage.setItem('lmtp.chatSession', job.sessionId!)
                  sessionStorage.setItem('lmtp.workspace', 'chat')
                }}
              >
                {t('agentSwitcher.openInMainChat')}
              </a>
            )}
          </div>
        )}
        {navHost
          ? createPortal(
              <fieldset disabled={busy} className="workspace-filters">
                {navigation}
                {!composing && filters}
              </fieldset>,
              navHost,
            )
          : !id &&
            !composing && (
              <details className="workspace-filter-menu">
                <summary>
                  {t('lmtp.FilterJobs')}
                  {status || branch || filter || query || unread
                    ? ' (' + [status, branch, filter, query, unread].filter(Boolean).length + ')'
                    : ''}
                </summary>
                {filters}
              </details>
            )}
        {!data ? (
          t('lmtp.Loading')
        ) : id ? (
          job && data.id === id ? (
            <div className="workspace-detail">
              <div className="workspace-job-list">{mailbox()}</div>
              <RunView projectLabel={label(job.cwd)} key={id} {...{ job, data, session, run, call, t }} />
            </div>
          ) : (
            t('lmtp.Loading')
          )
        ) : (
          <>
            {composing ? (
              <MailEditor
                draft={'create:' + session}
                close={() => compose(false)}
                t={t}
                disabled={!current}
                cwd={current?.path ?? target}
                send={(text, fields) =>
                  current
                    ? run({ action: 'send', text, cwd: current.path, branch: current.branch, ...fields })
                    : Promise.resolve(false)
                }
              >
                <div className="lm-address">
                  <span>{t('lmtp.To')}</span>
                  <select
                    name="model"
                    aria-label={t('lmtp.Defaultagentmodel')}
                    value={selected}
                    onChange={(e) => {
                      setModel(e.target.value)
                      setEffort('')
                    }}
                  >
                    {[...new Set([data.current, ...data.models])].filter(Boolean).map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                  <select
                    name="effort"
                    aria-label={t('lmtp.Effort')}
                    disabled={!supportsEffort}
                    value={levels.includes(effort) ? effort : ''}
                    onChange={(e) => setEffort(e.target.value)}
                  >
                    <option value="">
                      {t('lmtp.Effort')} ({supportsEffort ? t('lmtp.ModelDefault') : 'off'})
                    </option>
                    {levels.map((level) => (
                      <option key={level} value={level}>
                        {level}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="lm-address">
                  <span>{t('lmtp.Project')}</span>
                  <select
                    aria-label={t('lmtp.Project')}
                    value={target}
                    onChange={(e) => pick(e.target.value)}
                  >
                    {paths.map((p) => (
                      <option key={p} value={p} title={p}>
                        {label(p)}
                      </option>
                    ))}
                  </select>
                  <button type="button" onClick={() => (folder ? browse(undefined) : directory(target))}>
                    {t('lmtp.Browse')}
                  </button>

                  {targetError ? (
                    <div role="alert">
                      {targetError}{' '}
                      <button type="button" onClick={() => reloadTargets((n) => n + 1)}>
                        {t('lmtp.Retry')}
                      </button>
                    </div>
                  ) : (
                    current && (
                      <small className="lm-target" dir="ltr">
                        <span title={current.path}>{label(current.path)}</span> /{' '}
                        {shortBranch(current.branch)}
                      </small>
                    )
                  )}
                  {folder && (
                    <article>
                      <b>{folder.path}</b>
                      <div className="lm-row">
                        <button
                          type="button"
                          onClick={() => {
                            pick(folder.path)
                            browse(undefined)
                          }}
                        >
                          {t('lmtp.Project')} ✓
                        </button>
                        {folder.parentPath && (
                          <button type="button" onClick={() => directory(folder.parentPath!)}>
                            ↑ ..
                          </button>
                        )}
                        {folder.directories.map((f) => (
                          <button type="button" key={f.path} onClick={() => directory(f.path)}>
                            {f.name}
                          </button>
                        ))}
                      </div>
                    </article>
                  )}
                </div>
              </MailEditor>
            ) : (
              <>
                <div className="lm-mail-heading">
                  <h2>{folderTitle}</h2>
                  <small>{jobs.length}</small>
                </div>
                {mode === 'board' ? (
                  <div className="lm-board">
                    {groups.map((g, i) => {
                      const rows = jobs.filter((j) => g.includes(j.status))
                      return (
                        <section key={i} data-empty={!rows.length || undefined}>
                          <h3>
                            {labels[i]} <span>{rows.length}</span>
                          </h3>
                          {grouped(rows, 'board-' + i)}
                        </section>
                      )
                    })}
                  </div>
                ) : archived && jobs.length ? (
                  grouped(jobs, mode)
                ) : (
                  mailbox()
                )}
                {mode === 'board' && !jobs.length && <p className="lm-empty">{t('lmtp.NoResults')}</p>}
              </>
            )}
          </>
        )}
      </fieldset>
      {system && <SystemUsageBar label={t('lmtp.System')} system={system} />}
    </>
  )
}
function JobGroup({
  storageKey,
  expanded,
  title,
  rows,
  card,
}: {
  storageKey: string
  expanded: boolean
  title: string
  rows: Job[]
  card: (job: Job) => React.ReactNode
}) {
  const [open, toggle] = useState(() => {
    try {
      return (localStorage.getItem(storageKey) ?? String(expanded)) === 'true'
    } catch {
      return expanded
    }
  })
  return (
    <div className="lm-day">
      <button
        aria-expanded={open}
        onClick={() => {
          toggle(!open)
          try {
            localStorage.setItem(storageKey, String(!open))
          } catch {
            /* Storage disabled */
          }
        }}
      >
        {open ? '▾' : '▸'} {title} ({rows.length})
      </button>
      {open && rows.map(card)}
    </div>
  )
}
function RunView({
  projectLabel,
  job: j,
  data,
  session,
  run,
  call,
  t,
}: {
  projectLabel: string
  job: Job
  data: BoardData
  session: string
  run: (v: Input, poll?: boolean) => Promise<boolean>
  call: (v: Input) => Promise<EventRow[]>
  t: T
}) {
  const [view, tab] = useState(() => Number(sessionStorage.getItem('kb-view:' + j.id)) || 0),
    [agent, focus] = useState(''),
    [errors, only] = useState(false),
    [follow, track] = useState(true)
  const [events, update] = useState(data.trace),
    [slow, offline] = useState(false),
    [older, more] = useState(data.trace.length === 100)
  const [loadingOlder, loading] = useState(false),
    [pageError, setPageError] = useState(''),
    [activity, showActivity] = useState(false)
  useEffect(() => sessionStorage.setItem('kb-view:' + j.id, String(view)), [view, j.id])
  const [historyReports, setHistoryReports] = useState<EventRow[]>(data.reports ?? [])
  useEffect(() => {
    const rows = data.reports ?? []
    setHistoryReports((prev) => {
      const newer = rows.filter((row) => row.id > (prev.at(-1)?.id ?? 0))
      return newer.length ? [...prev, ...newer] : prev
    })
  }, [data.reports])
  const [reportEnd, setReportEnd] = useState(false)
  const reportCursor = historyReports[0]?.id
  const olderReports = !reportEnd && historyReports.length >= 50
  const list = useRef<HTMLDivElement>(null)
  const followMail = useRef(true)
  const merge = useCallback(
    (rows: EventRow[]) =>
      update((prev) =>
        [...new Map([...prev, ...rows].map((r) => [r.id, r])).values()].sort((a, b) => a.id - b.id),
      ),
    [],
  )
  useEffect(() => merge(data.trace), [data.trace, merge])
  useEffect(() => {
    const stream = new EventSource(
      '/api/v1/lmtp?' + new URLSearchParams({ session, id: j.id, after: String(events.at(-1)?.id || 0) }),
    )
    stream.onmessage = (e) => {
      const rows: EventRow[] = JSON.parse(e.data)
      merge(rows)
      if (rows.some((row) => row.kind === 'mail'))
        void run({ action: document.hidden ? 'snapshot' : 'read' }, true)
    }
    stream.onopen = () => offline(false)
    stream.onerror = () => offline(true)
    return () => stream.close()
  }, [session, j.id, merge, run])
  const tasks = data.tasks || [],
    agents = data.agents || [],
    thread = data.thread || [],
    done = tasks.filter((a) => a.status === 'completed').length
  const usage = data.metrics?.tokens || 0
  const cost = data.metrics?.cost || 0
  const context = events.findLast(
    (e) => e.kind === 'assistant' && e.agent === 'Operator' && e.tokens != null && e.context,
  )
  const start = Math.min(...agents.map((a) => a.started ?? Infinity))
  const span = Math.max(1, ...agents.map((a) => (a.ended || Date.now()) - start))
  const checks = data.metrics?.checks
  const files = events.filter((e) => e.kind === 'file')
  const callKey = (e: EventRow) => [e.run, e.agent, e.call].join(':')
  const latest = new Map(events.filter((e) => e.call).map((e) => [callKey(e), e.id]))
  const feed: EventRow[] = []
  if (view === 0) {
    // The snapshot includes earlier reports. SSE can be ahead of the next poll.
    const reports = new Map(historyReports.map((e) => [e.id, e]))
    for (const e of events) {
      if (e.kind === 'assistant' && e.agent === 'Operator' && !e.failed && e.body.trim()) reports.set(e.id, e)
    }
    feed.push({
      id: 0,
      run: 0,
      time: createdAt(j),
      kind: 'mail',
      agent: 'Reply',
      body: j.prompt,
    })
    for (const report of reports.values()) feed.push(report)
    for (const m of thread)
      feed.push({ id: -m.id, run: 0, time: m.time || 0, kind: 'mail', agent: m.kind, body: m.body })
  } else {
    for (const e of events) {
      if (agent && agent !== e.agent) continue
      if (errors && !e.failed) continue
      if (view === 4 && e.kind !== 'file') continue
      if (view === 5 && e.kind !== 'check') continue
      if (e.call && !(view === 1 && e.kind === 'start') && latest.get(callKey(e)) !== e.id) continue
      feed.push(e)
    }
  }
  feed.sort((a, b) => a.time - b.time)
  const lastId = feed.at(-1)?.id
  useEffect(() => {
    const el = list.current
    if (!el || !(view === 0 ? followMail.current : follow)) return
    const last = el.lastElementChild
    // Start long letters at their header, keeping short updates in context.
    el.scrollTop =
      view === 0 && last && last.clientHeight > el.clientHeight
        ? el.scrollTop + last.getBoundingClientRect().top - el.getBoundingClientRect().top
        : el.scrollHeight
  }, [follow, lastId, view])
  const titles = [
    t('lmtp.Progress'),
    t('lmtp.Timeline'),
    t('lmtp.Subagents'),
    t('lmtp.Tasks'),
    t('lmtp.Files'),
    t('lmtp.Checks'),
  ]
  const [replying, setReplying] = useState(false)
  const [defer, setDefer] = useState(false)
  const reply = (text: string) =>
    run({ action: defer && j.running ? 'supplement' : 'reply', id: j.id, text, revision: j.revision })
  return (
    <div className="lm-run">
      <div className="lm-row">
        <b>{j.status}</b>
        {slow && <small role="status">{t('lmtp.Slow')}</small>}
        <button className="lm-info" aria-pressed={activity} onClick={() => showActivity(!activity)}>
          {t('lmtp.Activity')}
        </button>
        <small>
          <span title={j.cwd}>{projectLabel}</span> / {shortBranch(j.branch)} / {j.model}
          {j.effort && ' / ' + j.effort} / {t('lmtp.Round')} {j.run || 0}
        </small>
      </div>
      <h2>{mailTitle(j.prompt)}</h2>
      <div className="lm-row lm-tabs">
        {titles.map((title, i) => (
          <button
            key={title}
            aria-pressed={i === view}
            onClick={() => {
              tab(i)
              if (i === 0) followMail.current = true
              focus('')
              only(false)
            }}
          >
            {title}
          </button>
        ))}
      </div>
      <div className="lm-split" data-activity={activity}>
        <div>
          {view !== 0 && view !== 2 && view !== 3 && (
            <div className="lm-row">
              <select value={agent} onChange={(e) => focus(e.target.value)} aria-label={t('lmtp.AllAgents')}>
                <option value="">{t('lmtp.AllAgents')}</option>
                {[...new Set(events.map((e) => e.agent).filter(Boolean))].map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </select>
              <label>
                <input type="checkbox" checked={errors} onChange={(e) => only(e.target.checked)} />
                {t('lmtp.ErrorsOnly')}
              </label>
              <label>
                <input type="checkbox" checked={follow} onChange={(e) => track(e.target.checked)} />
                {t('lmtp.Following')}
              </label>
            </div>
          )}
          <div
            ref={list}
            className="lm-feed"
            data-mail={view === 0 || undefined}
            onScroll={(e) => {
              const el = e.currentTarget
              const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight <= 30
              if (view === 0) followMail.current = atEnd
              else if (!atEnd) track(false)
            }}
          >
            {pageError && <p role="alert">{pageError}</p>}
            {(view === 0 ? olderReports : older && view !== 2 && view !== 3) && (
              <button
                disabled={loadingOlder}
                onClick={async () => {
                  if (loadingOlder) return
                  loading(true)
                  setPageError('')
                  try {
                    if (view === 0) {
                      followMail.current = false
                      const rows = await call({ action: 'reports', id: j.id, before: reportCursor })
                      setHistoryReports((prev) => [...rows, ...prev])
                      setReportEnd(rows.length < 50)
                    } else {
                      track(false)
                      const rows = await call({ action: 'events', id: j.id, before: events[0].id })
                      merge(rows)
                      more(rows.length === 100)
                    }
                  } catch (e) {
                    setPageError(String(e))
                  } finally {
                    loading(false)
                  }
                }}
              >
                {t('lmtp.Older')}
              </button>
            )}
            {view === 2
              ? agents.map((a) => (
                  <article key={a.id}>
                    <b>
                      {a.role} / {a.status}
                    </b>
                    <small>
                      {a.id} / {a.model} / {a.task_id} / {a.isolation}
                    </small>
                    <p>{a.prompt}</p>
                    <p className="lm-prose">{a.output}</p>
                  </article>
                ))
              : view === 3
                ? tasks.map((a) => (
                    <article key={a.id}>
                      <b>
                        {a.id} / {a.title}
                      </b>
                      <small>
                        {a.status} / {a.owner} ← {a.depends.join(', ')}
                      </small>
                      <TaskDetails task={a} t={t} />
                    </article>
                  ))
                : feed.map((e, i) => (
                    <div
                      key={e.id}
                      className={
                        'lm-event ' + (e.failed ? 'lm-failed' : e.kind === 'mail' ? 'lm-letter' : '')
                      }
                    >
                      {view === 1 && e.run !== feed[i - 1]?.run && (
                        <b>
                          {t('lmtp.Round')} {e.run}
                        </b>
                      )}
                      {view === 0 ? (
                        <div className="lm-envelope">
                          <b>{e.agent === 'Reply' ? t('lmtp.Me') : 'Operator'}</b>
                          <span>
                            {t('lmtp.To')}　{e.agent === 'Reply' ? 'Operator' : t('lmtp.Me')}
                          </span>
                          {e.agent !== 'Reply' && <em>{e.kind === 'mail' ? e.agent : t('lmtp.Progress')}</em>}
                          <time>{new Date(e.time).toLocaleString()}</time>
                        </div>
                      ) : (
                        <small>
                          {e.time ? clock(e.time) : ''} / {e.agent || 'Kanban'}{' '}
                          {e.elapsed != null ? ' / ' + e.elapsed + 'ms' : ''}{' '}
                          {e.tokens ? e.tokens + ' tokens' : ''}
                        </small>
                      )}
                      {e.tool ? (
                        <details>
                          <summary>
                            {e.kind === 'start' ? '◌' : e.failed ? '✗' : '✓'} {e.tool}　
                            {e.body.split('\n')[0].slice(0, 100)}
                          </summary>
                          <pre>{e.body}</pre>
                        </details>
                      ) : view === 0 && e.agent !== 'Reply' ? (
                        <MarkdownBody cwd={j.cwd} keepLineBreaks>
                          {e.body}
                        </MarkdownBody>
                      ) : (
                        <p className="lm-prose">{e.body}</p>
                      )}
                    </div>
                  ))}
            {!(view === 2 ? agents : view === 3 ? tasks : feed).length && (
              <small>{t('lmtp.EmptyFeed')}</small>
            )}
          </div>
          {replying && j.running && (
            <label>
              <input type="checkbox" checked={defer} onChange={(e) => setDefer(e.target.checked)} />
              {t('lmtp.Supplement')}
            </label>
          )}
          {replying && j.running && !defer && <small>{t('lmtp.Interrupted')}</small>}
          {j.status === 'Waiting reply' && thread[0]?.questions ? (
            <Questions
              key={thread[0].id}
              batchId={j.id + ':' + thread[0].id}
              t={t}
              questions={thread[0].questions}
              onAnswer={(answers) => reply(JSON.stringify(answers))}
            />
          ) : (
            !j.archivedAt &&
            (replying ? (
              <MailEditor
                draft={j.id}
                replyTo={'Operator · Re: ' + mailTitle(j.prompt)}
                t={t}
                close={() => setReplying(false)}
                send={reply}
                cwd={j.cwd}
              />
            ) : (
              <button className="lm-reply" onClick={() => setReplying(true)}>
                ↩　{t('lmtp.MailReply')}
              </button>
            ))
          )}
        </div>
        <aside>
          <b>{t('lmtp.Activity')}</b>
          {j.waiting && <small role="status">{j.waiting}</small>}
          <small>
            {j.started ? duration((j.running ? Date.now() : j.updated) - j.started) : ''} / Σ{' '}
            {usage.toLocaleString()} tokens{' '}
            {data.metrics?.cached != null ? ' / cache ' + data.metrics.cached.toLocaleString() : ''}{' '}
            {hitRate(data.metrics?.cached, data.metrics?.inputTokens)}
            {cost > 0 ? ' / $' + cost.toFixed(4) : ''}
          </small>
          <RuntimePanel runtime={data.runtime} />
          {context?.context && (
            <small>
              Operator / {Math.round((100 * (context.tokens || 0)) / context.context)}%{' '}
              <UsageMeter label={t('session.context')} max={context.context} value={context.tokens} />
            </small>
          )}
          {checks && checks.passed + checks.failed > 0 && (
            <button
              onClick={() => {
                tab(5)
                showActivity(false)
                focus('')
                only(false)
              }}
            >
              {t('lmtp.Checks')} / ✓ {checks.passed}　✗ {checks.failed}
            </button>
          )}
          {files.length > 0 && (
            <button
              onClick={() => {
                tab(4)
                showActivity(false)
                focus('')
                only(false)
              }}
            >
              {t('lmtp.Files')} / {new Set(files.map((e) => e.body.split('\n')[0])).size}
            </button>
          )}
          <b>
            {t('lmtp.Subagents')} / {agents.length}
          </b>
          {agents.map((a) => (
            <button
              key={a.id}
              className="lm-agent-row"
              onClick={() => {
                tab(1)
                focus(a.id)
                showActivity(false)
                only(false)
              }}
            >
              <span>
                ↳ {a.role} / {a.status}{' '}
                {a.started && <time>{duration((a.ended || Date.now()) - a.started)}</time>}
                {a.started && (
                  <TimelineBar
                    start={a.started - start}
                    duration={(a.ended || Date.now()) - a.started}
                    span={span}
                  />
                )}
              </span>
            </button>
          ))}
          <b>
            {t('lmtp.Tasks')} / {done}/{tasks.length}
          </b>
          {!!tasks.length && <ProgressBar label={t('lmtp.Tasks')} value={done} max={tasks.length} />}
          {tasks.map((a) => (
            <div key={a.id}>
              {a.status === 'completed' ? '✓' : a.status === 'running' ? '◉' : '○'} {a.title}
            </div>
          ))}
          {j.archivedAt ? null : ['Failed', 'Cancelled'].includes(j.status) ? (
            <button onClick={() => run({ action: 'retry', id: j.id, revision: j.revision })}>
              {t('lmtp.Retry')}
            </button>
          ) : (
            j.status !== 'Completed' && (
              <button
                onClick={() =>
                  confirm(t('lmtp.CancelthisjobChangeswillremain')) && run({ action: 'cancel', id: j.id })
                }
              >
                {t('lmtp.Canceljob')}
              </button>
            )
          )}
        </aside>
      </div>
    </div>
  )
}
