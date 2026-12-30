'use client'
import { projectLabels } from '@/lib/project-label'
import { createdAt, jobGroups } from '@/lib/job-groups'
import { hitRate } from '@/lib/usage-display'
import { createPortal } from 'react-dom'
import { sessionDeepLink } from '@/lib/session-links'
import { useState, useCallback, useEffect, useRef } from 'react'
import {
  RuntimePanel,
  Compose,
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
  homeDir?: string
  system?: { cpu?: number; total: number; available: number; swap?: number }
  metrics?: {
    inputTokens?: number
    tokens: number
    cost: number
    cached?: number
    checks?: { passed: number; failed: number }
  }
  trace: EventRow[]
  current?: string
  models: string[]
  efforts?: Record<string, string[]>
  projects: string[]
}
type Target = { path: string; branch: string }
const shortBranch = (b: string) => b.replace(/^refs\/heads\//, '') || '—'
const clock = (time: number) => new Date(time).toLocaleTimeString()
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
  system?: { cpu?: number; total: number; available: number; swap?: number }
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
  const [mode, change] = useState('board'),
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
  const jobs = (data?.jobs || []).filter(
    (j) =>
      Boolean(j.archivedAt) === archived &&
      (!status || j.status === status) &&
      (!unread || data?.mail.some((m) => m.job === j.id && m.unread)) &&
      (!filter || j.cwd === filter) &&
      (!branch || j.branch === branch) &&
      [j.cwd, aliases?.get(j.cwd), j.status, j.branch, j.prompt]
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
  const gib = (bytes: number) => (bytes / 2 ** 30).toFixed(1)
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
          {t('lmtp.Inbox')}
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
  function card(j: Job) {
    return (
      <div className="lm-card-wrap" key={j.id}>
        <button
          className="lm-card"
          aria-current={id === j.id ? true : undefined}
          onClick={() => {
            navigate(j.id)
          }}
        >
          <small title={j.cwd}>
            {label(j.cwd)} / {shortBranch(j.branch)}
          </small>
          <strong>{j.prompt}</strong>
          <small>
            {data?.mail.some((m) => m.job === j.id && m.unread) ? t('lmtp.Inbox') + ' / ' : ''}
            {j.status} / {new Date(createdAt(j)).toLocaleString()}{' '}
            {j.running && duration(Date.now() - (j.started || j.updated))}
          </small>
        </button>
        {canArchive(j) && (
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
        )}
      </div>
    )
  }
  return (
    <>
      {error && (
        <p role="alert">
          {error} <button onClick={() => run()}>{t('lmtp.Retry')}</button>
        </p>
      )}
      {system && (
        <small className="lm-row">
          {t('lmtp.System')}
          <span>CPU {system.cpu == null ? '…' : system.cpu + '%'}</span>
          <span>
            RAM {gib(system.total - system.available)} / {gib(system.total)} GiB
          </span>
          <meter
            aria-label="RAM"
            min={0}
            max={system.total}
            low={system.total * 0.7}
            high={system.total * 0.85}
            optimum={0}
            value={system.total - system.available}
          />
          {system.swap != null && <span>Swap {gib(system.swap)} GiB</span>}
        </small>
      )}
      <fieldset disabled={busy}>
        <div className="lm-row">
          {['board', 'list', 'inbox', 'archive'].map((v, i) => (
            <button
              key={v}
              aria-pressed={!id && mode === v}
              onClick={() => {
                navigate('')
                if (v === 'archive') unreadOnly(false)
                change(v)
              }}
            >
              {
                [
                  t('lmtp.Board'),
                  t('lmtp.List'),
                  t('lmtp.Inbox') + ' ' + (data?.mail.filter((m) => m.unread).length || 0),
                  t('lmtp.Archived') + ' ' + archiveCount,
                ][i]
              }
            </button>
          ))}
          {job && canArchive(job) && <button onClick={() => toggleArchive(job)}>{archiveLabel(job)}</button>}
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
          <small>
            {data?.jobs.filter((j) => j.running).length || 0} {t('lmtp.Running')} /{' '}
            {(data?.jobs.length || 0) - archiveCount} {t('lmtp.Tasks')}
          </small>
        </div>
        {!data ? (
          t('lmtp.Loading')
        ) : id ? (
          job && data.id === id ? (
            <div className="workspace-detail">
              <div className="workspace-job-list">{grouped(jobs, 'detail')}</div>
              <RunView projectLabel={label(job.cwd)} key={id} {...{ job, data, session, run, call, t }} />
            </div>
          ) : (
            t('lmtp.Loading')
          )
        ) : (
          <>
            {!archived && (
              <>
                <Compose
                  label={t('lmtp.Send')}
                  disabled={!current}
                  draftKey={'create:' + session}
                  placeholder={t('lmtp.Describeanewrequest')}
                  send={(text, fields) =>
                    current
                      ? run({ action: 'send', text, cwd: current.path, branch: current.branch, ...fields })
                      : Promise.resolve(false)
                  }
                >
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
                  <small>
                    {current ? shortBranch(current.branch) : targetError ? '—' : t('lmtp.Loading')}
                  </small>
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
                      {t('lmtp.Effort')} · {supportsEffort ? t('lmtp.ModelDefault') : 'off'}
                    </option>
                    {levels.map((level) => (
                      <option key={level} value={level}>
                        {level}
                      </option>
                    ))}
                  </select>
                </Compose>
                {targetError ? (
                  <div role="alert">
                    {targetError}{' '}
                    <button onClick={() => reloadTargets((n) => n + 1)}>{t('lmtp.Retry')}</button>
                  </div>
                ) : (
                  current && (
                    <small className="lm-target" dir="ltr">
                      <span title={current.path}>{label(current.path)}</span> / {shortBranch(current.branch)}
                    </small>
                  )
                )}
                {folder && (
                  <article>
                    <b>{folder.path}</b>
                    <div className="lm-row">
                      <button
                        onClick={() => {
                          pick(folder.path)
                          browse(undefined)
                        }}
                      >
                        {t('lmtp.Project')} ✓
                      </button>
                      {folder.parentPath && (
                        <button onClick={() => directory(folder.parentPath!)}>↑ ..</button>
                      )}
                      {folder.directories.map((f) => (
                        <button key={f.path} onClick={() => directory(f.path)}>
                          {f.name}
                        </button>
                      ))}
                    </div>
                  </article>
                )}
              </>
            )}
            {navHost ? (
              createPortal(
                <fieldset disabled={busy} className="workspace-filters">
                  {filters}
                </fieldset>,
                navHost,
              )
            ) : (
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
            {mode === 'board' ? (
              <div className="lm-board">
                {groups.map((g, i) => {
                  const rows = jobs.filter((j) => g.includes(j.status))
                  return (
                    <section key={i}>
                      <b>
                        {labels[i]} / {rows.length}
                      </b>
                      {grouped(rows, 'board-' + i)}
                    </section>
                  )
                })}
              </div>
            ) : mode === 'list' || archived ? (
              jobs.length ? (
                grouped(jobs, mode)
              ) : (
                <small>{t('lmtp.EmptyFeed')}</small>
              )
            ) : (
              data.mail
                .filter((m) => jobs.some((j) => j.id === m.job))
                .map((m) => (
                  <button
                    key={m.job + m.id}
                    className="lm-card"
                    onClick={() => {
                      navigate(m.job)
                    }}
                  >
                    {m.unread ? t('lmtp.Inbox') + ' / ' : ''}
                    {m.kind} / {m.body}
                  </button>
                ))
            )}
            {!jobs.length && <small>{t('lmtp.NoResults')}</small>}
          </>
        )}
      </fieldset>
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
        {open ? '▾' : '▸'} {title} · {rows.length}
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
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => sessionStorage.setItem('kb-view:' + j.id, String(view)), [view, j.id])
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
  useEffect(() => {
    if (follow && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [follow, activity, events.length, view, data.thread?.length])
  const tasks = data.tasks || [],
    agents = data.agents || [],
    thread = data.thread || [],
    done = tasks.filter((a) => a.status === 'completed').length
  const usage = data.metrics?.tokens || 0
  const cost = data.metrics?.cost || 0
  const context = events.findLast((e) => e.kind === 'assistant' && e.agent === 'Operator' && e.tokens)
  const start = Math.min(...agents.map((a) => a.started ?? Infinity))
  const span = Math.max(1, ...agents.map((a) => (a.ended || Date.now()) - start))
  const checks = data.metrics?.checks
  const files = events.filter((e) => e.kind === 'file')
  const callKey = (e: EventRow) => [e.run, e.agent, e.call].join(':')
  const latest = new Map(events.filter((e) => e.call).map((e) => [callKey(e), e.id]))
  const feed = events.filter(
    (e) =>
      (!agent || agent === e.agent) &&
      (!errors || e.failed) &&
      (!e.call || (view === 1 && e.kind === 'start') || latest.get(callKey(e)) === e.id) &&
      (view === 0
        ? ['stream', 'assistant', 'start', 'result', 'file', 'check'].includes(e.kind) && !!(e.body || e.tool)
        : view === 4
          ? e.kind === 'file'
          : view === 5
            ? e.kind === 'check'
            : true),
  )
  if (view === 0 && !agent && !errors)
    for (const m of thread)
      feed.push({ id: -m.id, run: 0, time: m.time || 0, kind: 'mail', agent: m.kind, body: m.body })
  const titles = [
    t('lmtp.Conversation'),
    t('lmtp.Timeline'),
    t('lmtp.Subagents'),
    t('lmtp.Tasks'),
    t('lmtp.Files'),
    t('lmtp.Checks'),
  ]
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
          {j.effort && ' · ' + j.effort} / {t('lmtp.Round')} {j.run || 0}
        </small>
      </div>
      <h2>{j.prompt}</h2>
      <div className="lm-row">
        {titles.map((title, i) => (
          <button
            key={title}
            aria-pressed={i === view}
            onClick={() => {
              tab(i)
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
          {view !== 2 && view !== 3 && (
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
            onScroll={(e) => {
              const el = e.currentTarget
              if (el.scrollHeight - el.scrollTop - el.clientHeight > 30) track(false)
            }}
          >
            {pageError && <p role="alert">{pageError}</p>}
            {older && (
              <button
                disabled={loadingOlder}
                onClick={async () => {
                  if (loadingOlder) return
                  loading(true)
                  setPageError('')
                  try {
                    track(false)
                    const rows = await call({ action: 'events', id: j.id, before: events[0].id })
                    merge(rows)
                    more(rows.length === 100)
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
                    <pre>{a.output}</pre>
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
                      <pre>{a.progress || a.result}</pre>
                    </article>
                  ))
                : feed
                    .sort((a, b) => a.time - b.time)
                    .map((e, i) => (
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
                        <small>
                          {e.time ? clock(e.time) : ''} / {e.agent || 'Kanban'}{' '}
                          {e.elapsed != null ? ' / ' + e.elapsed + 'ms' : ''}{' '}
                          {e.tokens ? e.tokens + ' tokens' : ''}
                        </small>
                        {e.tool ? (
                          <details>
                            <summary>
                              {e.kind === 'start' ? '◌' : e.failed ? '✗' : '✓'} {e.tool}　
                              {e.body.split('\n')[0].slice(0, 100)}
                            </summary>
                            <pre>{e.body}</pre>
                          </details>
                        ) : (
                          <pre>{e.body}</pre>
                        )}
                      </div>
                    ))}
            {!(view === 2 ? agents : view === 3 ? tasks : feed).length && (
              <small>{t('lmtp.EmptyFeed')}</small>
            )}
          </div>
          {j.running && (
            <label>
              <input type="checkbox" checked={defer} onChange={(e) => setDefer(e.target.checked)} />
              {t('lmtp.Supplement')}
            </label>
          )}
          {j.running && !defer && <small>{t('lmtp.Interrupted')}</small>}
          {j.status === 'Waiting reply' && thread[0]?.questions ? (
            <Questions
              key={thread[0].id}
              batchId={j.id + ':' + thread[0].id}
              t={t}
              questions={thread[0].questions}
              onAnswer={(answers) => reply(JSON.stringify(answers))}
            />
          ) : (
            !j.archivedAt && <Compose draftKey={j.id} label={t('lmtp.Reply')} send={reply} />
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
              <progress max={context.context} value={context.tokens} />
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
              onClick={() => {
                tab(1)
                focus(a.id)
                showActivity(false)
                only(false)
              }}
            >
              <span style={{ width: '100%' }}>
                ↳ {a.role} / {a.status} {a.started && duration((a.ended || Date.now()) - a.started)}
                {a.started && (
                  <span className="lm-bar">
                    <i
                      style={{
                        marginLeft: ((a.started - start) * 100) / span + '%',
                        width: Math.min(100, (((a.ended || Date.now()) - a.started) * 100) / span) + '%',
                      }}
                    />
                  </span>
                )}
              </span>
            </button>
          ))}
          <b>
            {t('lmtp.Tasks')} / {done}/{tasks.length}
          </b>
          {!!tasks.length && <progress value={done} max={tasks.length} />}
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
