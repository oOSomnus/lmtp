'use client'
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
  metrics?: { tokens: number; cost: number; cached?: number; checks?: { passed: number; failed: number } }
  trace: EventRow[]
  current?: string
  models: string[]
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
  linked,
  refresh,
  t,
}: {
  navHost: HTMLElement | null
  session: string
  cwd: string
  projects: string[]
  linked?: boolean
  refresh: () => void
  t: T
}) {
  const [data, set] = useState<BoardData>(),
    [error, fail] = useState(''),
    [busy, working] = useState(false)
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
        const result: BoardData = await call({ id, ...input })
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
  const jobs = (data?.jobs || []).filter(
    (j) =>
      (!status || j.status === status) &&
      (!unread || data?.mail.some((m) => m.job === j.id && m.unread)) &&
      (!filter || j.cwd === filter) &&
      (!branch || j.branch === branch) &&
      [j.cwd, j.status, j.branch, j.prompt].join(' ').toLowerCase().includes(query.toLowerCase()),
  )
  const paths = [
    ...new Set(
      [cwd, ...projects, ...(data?.projects || []), ...targets.map((v) => v.path), target].filter(Boolean),
    ),
  ]
  const current = resolvedFor === target ? targets[0] : undefined
  const job = data?.jobs.find((j) => j.id === id)
  const filters = data && (
    <div className="lm-row lm-filters">
      <select aria-label={t('lmtp.Status')} value={status} onChange={(e) => chooseStatus(e.target.value)}>
        <option value="">{t('lmtp.Status')}</option>
        {groups.flat().map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
      <button aria-pressed={unread} onClick={() => unreadOnly(!unread)}>
        {t('lmtp.Inbox')}
      </button>
      <select aria-label={t('lmtp.AllProjects')} value={filter} onChange={(e) => select(e.target.value)}>
        <option value="">{t('lmtp.AllProjects')}</option>
        {paths.map((p) => (
          <option key={p}>{p}</option>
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
  function card(j: Job) {
    return (
      <button
        className="lm-card"
        aria-current={id === j.id ? true : undefined}
        key={j.id}
        onClick={() => {
          navigate(j.id)
        }}
      >
        <small title={j.cwd}>
          {j.cwd.split('/').pop()} / {shortBranch(j.branch)}
        </small>
        <strong>{j.prompt}</strong>
        <small>
          {data?.mail.some((m) => m.job === j.id && m.unread) ? t('lmtp.Inbox') + ' / ' : ''}
          {j.status} /{' '}
          {j.running ? duration(Date.now() - (j.started || j.updated)) : new Date(j.updated).toLocaleString()}
        </small>
      </button>
    )
  }
  return (
    <>
      {error && (
        <p role="alert">
          {error} <button onClick={() => run()}>{t('lmtp.Retry')}</button>
        </p>
      )}
      <fieldset disabled={busy}>
        <div className="lm-row">
          {['board', 'list', 'inbox'].map((v, i) => (
            <button
              key={v}
              aria-pressed={!id && mode === v}
              onClick={() => {
                navigate('')
                change(v)
              }}
            >
              {
                [
                  t('lmtp.Board'),
                  t('lmtp.List'),
                  t('lmtp.Inbox') + ' ' + (data?.mail.filter((m) => m.unread).length || 0),
                ][i]
              }
            </button>
          ))}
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
            {data?.jobs.filter((j) => j.running).length || 0} {t('lmtp.Running')} / {data?.jobs.length || 0}{' '}
            {t('lmtp.Tasks')}
          </small>
        </div>
        {!data ? (
          t('lmtp.Loading')
        ) : id ? (
          job && data.id === id ? (
            <div className="workspace-detail">
              <div className="workspace-job-list">{jobs.map(card)}</div>
              <RunView key={id} {...{ job, data, session, run, call, t }} />
            </div>
          ) : (
            t('lmtp.Loading')
          )
        ) : (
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
              <select aria-label={t('lmtp.Project')} value={target} onChange={(e) => pick(e.target.value)}>
                {paths.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
              <button type="button" onClick={() => (folder ? browse(undefined) : directory(target))}>
                {t('lmtp.Browse')}
              </button>
              <small>{current ? shortBranch(current.branch) : targetError ? '—' : t('lmtp.Loading')}</small>
              <select name="model" aria-label={t('lmtp.Defaultagentmodel')} defaultValue={data.current}>
                {[...new Set([data.current, ...data.models])].filter(Boolean).map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </Compose>
            {targetError ? (
              <div role="alert">
                {targetError} <button onClick={() => reloadTargets((n) => n + 1)}>{t('lmtp.Retry')}</button>
              </div>
            ) : (
              current && (
                <small className="lm-target" dir="ltr">
                  {current.path} / {shortBranch(current.branch)}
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
                  {folder.parentPath && <button onClick={() => directory(folder.parentPath!)}>↑ ..</button>}
                  {folder.directories.map((f) => (
                    <button key={f.path} onClick={() => directory(f.path)}>
                      {f.name}
                    </button>
                  ))}
                </div>
              </article>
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
                      {rows.map(card)}
                    </section>
                  )
                })}
              </div>
            ) : mode === 'list' ? (
              jobs.map(card)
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
function RunView({
  job: j,
  data,
  session,
  run,
  call,
  t,
}: {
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
          {j.cwd} / {shortBranch(j.branch)} / {j.model} / {t('lmtp.Round')} {j.run || 0}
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
            <Compose draftKey={j.id} label={t('lmtp.Reply')} send={reply} />
          )}
        </div>
        <aside>
          <b>{t('lmtp.Activity')}</b>
          {j.waiting && <small role="status">{j.waiting}</small>}
          <small>
            {j.started ? duration((j.running ? Date.now() : j.updated) - j.started) : ''} / Σ{' '}
            {usage.toLocaleString()} tokens{' '}
            {data.metrics?.cached != null ? ' / cache ' + data.metrics.cached.toLocaleString() : ''}{' '}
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
          {['Failed', 'Cancelled'].includes(j.status) ? (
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
