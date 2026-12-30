'use client'
import { useState, useRef, useEffect, useCallback, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Kanban } from './Kanban'
import { PiWebTitle } from './PiWebTitle'
import { NativeSettings } from './NativeSettings'
import { MemoryPanel } from './MemoryPanel'
import { ProgressBar } from './ProgressBar'
import {
  RuntimePanel,
  Compose,
  Questions,
  post,
  duration,
  type Q,
  type Data,
  type T,
  TaskDetails,
  type Input,
} from './LmtpForms'
import { useI18n } from '@/hooks/useI18n'
import type { LmtpPanelRequest } from '@/lib/lmtp-command'

const tabs = ['board', 'agents', 'tasks', 'questions', 'loops', 'memory', 'git', 'settings'] as const
type Tab = (typeof tabs)[number]
const icons = [
  'M4 5h16v14H4z M9 5v14m6-14v14M5 9h3m3 4h3m2-5h3',
  'M9 3h6v5H9zM3 16h6v5H3zm12 0h6v5h-6zM12 8v4m-6 4v-4h12v4',
  'M4 6l2 2 3-4m3 3h8M4 13l2 2 3-4m3 3h8M5 20h15',
  'M4 4h16v13H9l-5 4zM10 9a2 2 0 1 1 3 2l-1 1m0 2v.1',
  'M4 12a8 8 0 1 0 2-5L4 9m0-5v5h5m3-1v5l3 2',
  'M4 6c0-5 16-5 16 0s-16 5-16 0v12c0 5 16 5 16 0V6M4 12c0 5 16 5 16 0',
  'M6 8v8m0-3q12 0 12-5M3 5a3 3 0 1 0 6 0 3 3 0 1 0-6 0m12 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0M3 19a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  'M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10M7 4h4v4H7zm6 6h4v4h-4zm-6 6h4v4H7z',
]
type Batch = { id: string; questions: Q[] }
type Loop = {
  due: number
  history?: { time: number; failed: boolean }[]
  id: string
  prompt: string
  interval: string
  status: string
  runs: number
  note: string
}
export function Lmtp({
  navHost,
  toggleSidebar,
  sidebarOpen,
  onNavigate,
  settings,
  session,
  cwd,
  projectName,
  ensure,
  projects,
  aliases,
  homeDir,
  linked,
  refresh,
  request,
  onRequestHandled,
}: {
  navHost: HTMLElement | null
  toggleSidebar: () => void
  sidebarOpen: boolean
  onNavigate: () => void
  settings: () => void
  projects: string[]
  aliases?: ReadonlyMap<string, string>
  homeDir?: string
  linked?: boolean
  refresh: () => void
  request?: LmtpPanelRequest | null
  onRequestHandled?: () => void
  ensure: () => Promise<string | null | undefined> | undefined
  session?: string
  projectName?: string
  cwd?: string | null
}) {
  const { t } = useI18n()
  const labels = [
    t('lmtp.Kanban'),
    t('lmtp.Subagents'),
    t('lmtp.Tasks'),
    t('lmtp.Questions'),
    t('lmtp.Loops'),
    t('lmtp.Memory'),
    'Git',
    t('lmtp.Extensions'),
  ]
  const [tab, setTab] = useState<Tab | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [memoryView, setMemoryView] = useState<'overview' | 'settings' | 'dream'>('overview')
  const [settingsGroup, setSettingsGroup] = useState('plugins')
  const [epoch, setEpoch] = useState(0)
  const creating = useRef(false)
  const [starter, start] = useState('')
  async function openProject(path: string) {
    if (creating.current) return
    creating.current = true
    try {
      const result = await post('/api/agent/new', { cwd: path, type: 'ensure_session' })
      setDraft(result.sessionId)
      start(path)
      setError('')
    } catch (e) {
      setError(String(e))
    } finally {
      creating.current = false
    }
  }
  async function open(key: Tab) {
    sessionStorage.setItem('lmtp.workspace', key === 'board' ? 'board' : 'chat')
    if (key === 'board') sessionStorage.setItem('lmtp.boardSession', session || '')
    else if (location.hash.startsWith('#kanban='))
      history.replaceState(history.state, '', location.pathname + location.search)
    setTab(key)
    if (!dialog.current?.open) dialog.current?.show()
    if (!session && !draft && cwd && !creating.current) {
      creating.current = true
      setError('')
      try {
        const sid = await ensure()
        if (!sid) throw Error(t('lmtp.Openaprojectfirst'))
        setDraft(sid)
      } catch (e) {
        setError(String(e))
      } finally {
        creating.current = false
      }
    }
  }
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    if (!request) return
    setEpoch((value) => value + 1)
    if (request.tab === 'memory') {
      setMemoryView(
        request.group === 'settings' ? 'settings' : request.group === 'dream' ? 'dream' : 'overview',
      )
    }
    if (request.tab === 'settings') setSettingsGroup(request.group || 'plugins')
    void open(request.tab).then(() => {
      if (mounted.current) onRequestHandled?.()
    })
    // The request carries its own sequence; the handler may change identity each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request])
  useEffect(() => {
    if (tab) return
    if (
      location.hash.startsWith('#kanban=') ||
      (linked && sessionStorage.getItem('lmtp.chatSession') !== session) ||
      (sessionStorage.getItem('lmtp.workspace') === 'board' &&
        !location.hash &&
        (!new URLSearchParams(location.search).has('session') ||
          (!!session && sessionStorage.getItem('lmtp.boardSession') === session)))
    )
      void open('board')
  }, [linked, cwd])
  useEffect(() => {
    if (!tab) return
    const escape = (e: KeyboardEvent) => {
      if (
        !(e.target as Element)?.closest?.('details[open]') &&
        e.key === 'Escape' &&
        !e.defaultPrevented &&
        !e.isComposing &&
        (dialog.current?.contains(e.target as Node) ||
          e.target === document.body ||
          (e.target as Element)?.closest?.('.lm-rail'))
      ) {
        e.preventDefault()
        dialog.current?.close()
      }
    }
    document.addEventListener('keydown', escape, true)
    return () => document.removeEventListener('keydown', escape, true)
  }, [tab])
  function chat() {
    if (session) sessionStorage.setItem('lmtp.chatSession', session)
    sessionStorage.setItem('lmtp.workspace', 'chat')
    dialog.current?.close()
    onNavigate()
  }
  function choose(key: Tab) {
    if (key === 'memory') setMemoryView('overview')
    if (key === 'settings') setSettingsGroup('plugins')
    onNavigate()
    void open(key)
  }
  const tools = tabs.slice(1).map((key, i) => (
    <button
      type="button"
      key={key}
      data-tool={key}
      aria-pressed={tab === key}
      onClick={(e) => {
        e.currentTarget.closest('details')?.removeAttribute('open')
        choose(key)
      }}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        width="17"
        height="17"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
      >
        <path d={icons[i + 1]} />
      </svg>
      {labels[i + 1]}
    </button>
  ))
  return (
    <>
      {navHost &&
        createPortal(
          <nav className="lm-rail" aria-label="lmtp">
            <PiWebTitle />
            <button type="button" data-workspace="chat" aria-pressed={!tab} onClick={chat}>
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
              >
                <path d="M4 4h16v13H9l-5 4zM8 9h8m-8 4h5" />
              </svg>
              {t('settings.chat')}
            </button>
            <button
              type="button"
              data-workspace="board"
              aria-pressed={tab === 'board'}
              onClick={() => choose('board')}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
              >
                <path d={icons[0]} />
              </svg>
              {labels[0]}
            </button>
            <details
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.currentTarget.open = false
                  e.currentTarget.querySelector('summary')?.focus()
                }
              }}
            >
              <summary>{tab && tab !== 'board' ? labels[tabs.indexOf(tab)] : t('tools.label')}</summary>
              {tools}
            </details>
          </nav>,
          navHost,
        )}
      <dialog
        className="lm"
        data-workspace={tab}
        aria-label={tab ? labels[tabs.indexOf(tab)] : 'lmtp'}
        ref={dialog}
        onClose={() => {
          sessionStorage.setItem('lmtp.workspace', 'chat')
          setTab(null)
          if (session) sessionStorage.setItem('lmtp.chatSession', session)
          if (location.hash.startsWith('#kanban='))
            history.replaceState(history.state, '', location.pathname + location.search)
        }}
      >
        {tab && (
          <>
            <header>
              <button
                type="button"
                onClick={toggleSidebar}
                aria-label={sidebarOpen ? t('sidebar.hide') : t('sidebar.show')}
              >
                <svg
                  aria-hidden="true"
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                >
                  <path d="M3 4h18v16H3zM9 4v16" />
                </svg>
              </button>
              <b>{labels[tabs.indexOf(tab)]}</b>
              <span dir="ltr" title={cwd ?? undefined}>
                {projectName ?? cwd}
              </span>
              <button type="button" onClick={chat}>
                {t('settings.chat')}
              </button>
            </header>
            {navHost &&
              createPortal(
                <button className="workspace-settings" onClick={settings}>
                  {t('settings.title')}
                </button>,
                navHost,
              )}
            <main>
              {!cwd && !starter ? (
                <form
                  className="lm-row"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void openProject(String(new FormData(e.currentTarget).get('path')))
                  }}
                >
                  <input name="path" required list="lm-project-list" placeholder={t('lmtp.Project')} />
                  <datalist id="lm-project-list">
                    {[...new Set(projects)].map((path) => (
                      <option key={path}>{path}</option>
                    ))}
                  </datalist>
                  <button>{t('lmtp.Project')}</button>
                  {error && <p role="alert">{error}</p>}
                </form>
              ) : error ? (
                <p role="alert">{error}</p>
              ) : session || draft ? (
                <Pane
                  navHost={sidebarOpen ? navHost : null}
                  cwd={cwd || starter}
                  projects={projects}
                  aliases={aliases}
                  homeDir={homeDir}
                  linked={linked}
                  refresh={refresh}
                  key={
                    tab +
                    (session || draft) +
                    ':' +
                    epoch +
                    (tab === 'settings' ? ':' + settingsGroup : tab === 'memory' ? ':' + memoryView : '')
                  }
                  session={session || draft}
                  tab={tab}
                  t={t}
                  memoryTab={memoryView}
                  settingsGroup={settingsGroup}
                  onMemory={(next) => {
                    setMemoryView(next)
                    setTab('memory')
                  }}
                  onModels={() => {
                    setSettingsGroup('models')
                    setTab('settings')
                  }}
                />
              ) : (
                t('lmtp.Opening')
              )}
            </main>
          </>
        )}
      </dialog>
    </>
  )
}
function Pane({
  navHost,
  session,
  tab,
  t,
  cwd,
  projects,
  aliases,
  homeDir,
  linked,
  refresh,
  memoryTab,
  settingsGroup,
  onMemory,
  onModels,
}: {
  navHost: HTMLElement | null
  session: string
  tab: Tab
  t: T
  memoryTab: string
  settingsGroup: string
  onMemory: (next: 'overview' | 'settings' | 'dream') => void
  onModels: () => void
  cwd: string
  projects: string[]
  aliases?: ReadonlyMap<string, string>
  homeDir?: string
  linked?: boolean
  refresh: () => void
}) {
  const [data, setData] = useState<unknown>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [filter, search] = useState(''),
    [saved, save] = useState('')
  const lock = useRef(false)
  const generation = useRef(0)
  const run = useCallback(
    async (input: Input = {}, poll = false) => {
      if (lock.current) return false
      if (!poll) lock.current = true
      const request = ++generation.current
      if (!poll) setBusy(true)
      try {
        const result = await post('/api/v1/lmtp', {
          session,
          name: tab === 'tasks' ? 'agents' : tab,
          ...input,
        })
        if (request !== generation.current) return false
        setData(result.data)
        if (input.action && !poll) save(t('lmtp.Saved'))
        setError('')
        return true
      } catch (e) {
        if (request === generation.current) setError(String(e))
        return false
      } finally {
        if (!poll) lock.current = false
        setBusy(false)
      }
    },
    [session, tab],
  )
  useEffect(() => {
    if (tab === 'memory' || tab === 'board' || tab === 'settings') return
    void run({})
    if (tab === 'git') return
    const handle = setInterval(() => {
      if (!document.hidden) void run({}, true)
    }, 2500)
    return () => clearInterval(handle)
  }, [run, tab])
  const d = data as Data
  const send = t('lmtp.Send')
  let view: ReactNode
  if (tab === 'board')
    return <Kanban {...{ navHost, cwd, session, projects, aliases, homeDir, linked, refresh, t }} />
  if (tab === 'memory')
    return <MemoryPanel session={session} t={t} initialTab={memoryTab} onModels={onModels} />
  if (tab === 'settings')
    return <NativeSettings session={session} t={t} initialGroup={settingsGroup} onMemory={onMemory} onModels={onModels} />
  if (!data)
    view = error ? <button onClick={() => run({})}>{t('lmtp.Retry')}</button> : t('lmtp.Loading')
  else if (tab === 'agents')
    view = (
      <>
        <Compose
          label={t('lmtp.Spawnagent')}
          send={(text, fields) => run({ action: 'spawn', text, ...fields })}
        >
          <select name="role">
            {d.roles.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
          <select name="isolation">
            <option value="">{t('lmtp.Roledefault')}</option>
            {['shared', 'readonly', 'worktree'].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </Compose>
        <b>
          {t('lmtp.Running')} · {d.agents.filter((a) => a.status === 'running').length}/{d.agents.length}
        </b>
        {d.agents.map((a) => (
          <article key={a.id}>
            <b>
              {a.role} · {a.status}
            </b>
            <small>{[a.id, a.model, a.isolation, a.cwd, a.task_id].filter(Boolean).join(' · ')}</small>
            {a.started && <small>{duration((a.ended || Date.now()) - a.started)}</small>}
            <p>{a.prompt}</p>
            <pre>{a.output}</pre>
            {!!a.activity?.length && (
              <details>
                <summary>{t('lmtp.Activity')}</summary>
                <pre>{a.activity.join('\n')}</pre>
              </details>
            )}
            {(a.live || a.file) && (
              <Compose
                label={a.live ? send : t('lmtp.Resume')}
                send={(text) => run({ action: a.live ? 'send' : 'resume', id: a.id, text })}
              />
            )}
            {a.live && (
              <button onClick={() => confirm(t('lmtp.Stopthisagent')) && run({ action: 'close', id: a.id })}>
                {t('lmtp.Closeagent')}
              </button>
            )}
          </article>
        ))}
      </>
    )
  else if (tab === 'tasks')
    view = (
      <>
        <RuntimePanel runtime={d.runtime} />
        <Compose label={t('lmtp.Createtask')} send={(text) => run({ action: 'createTask', text })} />
        <div className="lm-row">
          <ProgressBar
            label={t('lmtp.Tasks')}
            value={d.tasks.filter((a) => a.status === 'completed').length}
            max={d.tasks.length}
          />
          <select value={filter} onChange={(e) => search(e.target.value)} aria-label={t('lmtp.Status')}>
            <option value="">
              {t('lmtp.Tasks')} · {d.tasks.length}
            </option>
            {[...new Set(d.tasks.map((a) => a.status))].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </div>
        {d.tasks
          .filter((a) => !filter || a.status === filter)
          .map((a) => (
            <article key={a.id}>
              <b>
                {a.id} · {a.title}
              </b>
              <small>
                {a.owner} {a.depends.length ? ' ← ' + a.depends.join(', ') : ''}{' '}
                {d.agents.filter((w) => w.task_id === a.id).map((w) => ' · ' + w.role + ' ' + w.status)}
              </small>
              <TaskDetails task={a} t={t} />
              <select
                value={a.status}
                onChange={(e) => run({ action: 'updateTask', id: a.id, text: e.target.value })}
              >
                {[
                  'pending',
                  'running',
                  'waiting_input',
                  'awaiting_review',
                  'blocked',
                  'completed',
                  'failed',
                  'cancelled',
                ].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </article>
          ))}
      </>
    )
  else if (tab === 'questions')
    view = (data as Batch[]).length
      ? (data as Batch[]).map((b) => (
          <Questions
            key={b.id}
            batchId={session + ':' + b.id}
            t={t}
            questions={b.questions}
            onAnswer={(answers) => run({ action: 'answer', id: b.id, answers })}
          />
        ))
      : t('lmtp.Noquestionspending')
  else if (tab === 'loops')
    view = (
      <>
        <Compose
          label={t('lmtp.Schedule')}
          placeholder={t('lmtp.5mChecktestresults')}
          send={(text) => run({ action: 'create', text })}
        />
        {(data as Loop[]).map((l) => (
          <article key={l.id}>
            <b>
              {l.interval} · {l.prompt}
            </b>
            <small>
              {l.status} · {l.runs} {l.note}
            </small>
            {l.status === 'active' && (
              <small>
                {t('lmtp.NextRun')} · {new Date(l.due).toLocaleString()}
              </small>
            )}
            {!!l.history?.length && (
              <details>
                <summary>
                  {t('lmtp.LastRun')} · {new Date(l.history.at(-1)!.time).toLocaleString()}
                </summary>
                {l.history
                  .slice()
                  .reverse()
                  .map((h) => (
                    <div key={h.time}>
                      {h.failed ? '✗' : '✓'} {new Date(h.time).toLocaleString()}
                    </div>
                  ))}
              </details>
            )}
            {['paused', 'active'].includes(l.status) &&
              [l.status === 'paused' ? 'resume' : 'pause', 'cancel'].map((action) => (
                <button key={action} onClick={() => run({ action, id: l.id })}>
                  {action}
                </button>
              ))}
          </article>
        ))}
      </>
    )
  else if (tab === 'git')
    view = (
      <>
        <div className="lm-row">
          <b>{d.branch || 'HEAD'}</b>
          <button onClick={() => run({})}>{t('lmtp.Refresh')}</button>
          <input
            type="search"
            value={filter}
            onChange={(e) => search(e.target.value)}
            placeholder={t('lmtp.BranchFilter')}
          />
          {d.branches
            .filter((b) => b !== d.branch && b.includes(filter))
            .map((b) => (
              <button
                key={b}
                onClick={() => confirm(t('lmtp.Switchto') + b + '?') && run({ action: 'switch', text: b })}
              >
                {b}
              </button>
            ))}
        </div>
        <Compose label={t('lmtp.Newbranch')} send={(text) => run({ action: 'branch', text })} />
        <small>{t('lmtp.SharedDiff')}</small>
        <b>
          {t('lmtp.Files')} · {d.files.length}
        </b>
        {d.files
          .slice()
          .sort((a, b) => a.index.localeCompare(b.index))
          .map((f) => (
            <section className="lm-row" key={f.path}>
              <code>
                {f.index}
                {f.worktree} {f.path}
              </code>
              {f.worktree !== ' ' && f.index !== '?' && (
                <button onClick={() => run({ action: 'diff', id: f.path })}>Diff</button>
              )}
              {f.index !== ' ' && f.index !== '?' && (
                <button onClick={() => run({ action: 'cached', id: f.path })}>Staged diff</button>
              )}
              {d.preview?.path === f.path && (
                <pre>
                  {d.preview.patch}
                  {d.preview.truncated ? '…' : ''}
                </pre>
              )}
              {f.worktree !== ' ' && (
                <button onClick={() => run({ action: 'stage', id: f.path })}>{t('lmtp.Stage')}</button>
              )}
              {f.index !== ' ' && f.index !== '?' && (
                <button onClick={() => run({ action: 'unstage', id: f.path })}>{t('lmtp.Unstage')}</button>
              )}
            </section>
          ))}
        {d.files.some((f) => f.index !== ' ' && f.index !== '?') && (
          <Compose
            label={t('lmtp.Commitstaged')}
            send={(text) =>
              confirm(t('lmtp.Commitallstagedfiles'))
                ? run({ action: 'commit', text, id: d.tree })
                : Promise.resolve(false)
            }
          />
        )}
      </>
    )
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {saved && !error && <small role="status">{saved}</small>}
      <fieldset disabled={busy}>{view}</fieldset>
    </>
  )
}
