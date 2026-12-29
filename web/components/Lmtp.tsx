'use client'
import { useState, useRef, useEffect, useCallback, type ReactNode } from 'react'
import { useI18n } from '@/hooks/useI18n'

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
type Q = {
  question: string
  type: string
  options?: { label: string; description?: string; recommended?: boolean }[]
}
type Job = { id: string; prompt: string; branch: string; status: string; revision: number; updated: number }
type Mail = { id: number; job: string; kind: string; body: string; unread: number; questions?: Q[] }
type Data = {
  files: { path: string; index: string; worktree: string }[]
  branches: string[]
  tree: string
  jobs: Job[]
  mail: Mail[]
  events: string[]
  branch: string
  agents: {
    id: string
    role: string
    status: string
    prompt: string
    output: string
    model: string
    cwd: string
    isolation: string
    live: boolean
    activity?: string[]
    task_id?: string
    file?: string
  }[]
  tasks: {
    id: string
    title: string
    status: string
    depends: string[]
    progress: string
    result: string
    owner: string
  }[]
  roles: string[]
}
type Batch = { id: string; questions: Q[] }
type Loop = { id: string; prompt: string; interval: string; status: string; runs: number; note: string }
type Input = Record<string, unknown>

type T = ReturnType<typeof useI18n>['t']
async function post(url: string, body: Input) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = await res.json()
  if (!res.ok || json.error) throw Error(json.error || res.statusText)
  return json
}
export function Lmtp({
  session,
  cwd,
  ensure,
}: {
  ensure: () => Promise<string | null | undefined> | undefined
  session?: string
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
  const creating = useRef(false)
  async function open(key: Tab) {
    setTab(key)
    dialog.current?.showModal()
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
  const nav = tabs.map((key, i) => (
    <button
      key={key}
      title={labels[i]}
      aria-label={labels[i]}
      aria-pressed={tab === key}
      onClick={() => open(key)}
    >
      <svg
        viewBox="0 0 24 24"
        width="21"
        height="21"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      >
        <path d={icons[i]} />
      </svg>
      <span>{labels[i]}</span>
    </button>
  ))
  return (
    <>
      <nav className="lm-rail" aria-label="LMTP">
        <strong>LM</strong>
        {nav}
      </nav>
      <dialog className="lm" ref={dialog} onClose={() => setTab(null)}>
        {tab && (
          <>
            <header>
              <b>LMTP</b>
              <span dir="ltr">{cwd}</span>
              <button onClick={() => dialog.current?.close()} aria-label={t('lmtp.Close')}>
                ×
              </button>
            </header>
            <nav>{nav}</nav>
            <main>
              {!cwd ? (
                t('lmtp.Selectaprojectfirst')
              ) : error ? (
                <p role="alert">{error}</p>
              ) : session || draft ? (
                <Pane key={tab + (session || draft)} session={session || draft} tab={tab} t={t} />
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
function Pane({ session, tab, t }: { session: string; tab: Tab; t: T }) {
  const [data, setData] = useState<unknown>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [id, choose] = useState('')
  const [mode, setMode] = useState('board')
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
    if (tab === 'memory') return
    void run({ id })
    if (tab === 'settings' || tab === 'git') return
    const handle = setInterval(() => {
      if (!document.hidden) void run({ id }, true)
    }, 2500)
    return () => clearInterval(handle)
  }, [run, id, tab])
  const d = data as Data
  const job = d?.jobs?.find((j) => j.id === id)
  const thread = d?.mail?.filter((m) => m.job === id)
  const send = t('lmtp.Send')
  function card(j: Job) {
    return (
      <button
        className="lm-card"
        key={j.id}
        onClick={() => {
          choose(j.id)
          void run({ action: 'read', id: j.id })
        }}
      >
        <small>
          {j.status} · {j.branch.replace('refs/heads/', '')}
        </small>
        <strong>{j.prompt}</strong>
        <small>{new Date(j.updated).toLocaleString()}</small>
      </button>
    )
  }
  const fields: Record<string, string> = {
    gortex: t('lmtp.Codeindex'),
    askUser: t('lmtp.Questions'),
    pstack: 'pstack',
    loop: t('lmtp.Loops'),
    teamKit: 'Team Kit',
    skillCreator: t('lmtp.Skillcreator'),
    max: t('lmtp.Agentlimit'),
    model: t('lmtp.Defaultagentmodel'),
  }
  let view: ReactNode
  if (tab === 'memory') view = <Memory session={session} t={t} />
  else if (!data)
    view = error ? <button onClick={() => run({})}>{t('lmtp.Retry')}</button> : t('lmtp.Loading')
  else if (tab === 'board') {
    const groups = [
      ['Queued', 'Paused'],
      ['Planning', 'Working', 'Reviewing'],
      ['Waiting reply'],
      ['Completed'],
      ['Failed', 'Cancelled'],
    ]
    view = (
      <>
        <div className="lm-row">
          {['board', 'list', 'inbox'].map((m, i) => (
            <button
              key={m}
              aria-pressed={mode === m && !job}
              onClick={() => {
                choose('')
                setMode(m)
              }}
            >
              {
                [
                  t('lmtp.Board'),
                  t('lmtp.List'),
                  t('lmtp.Inbox') + ' ' + d.mail.filter((m) => m.unread).length,
                ][i]
              }
            </button>
          ))}
          <small>{d.branch.replace('refs/heads/', '')}</small>
        </div>
        {job ? (
          <article>
            <h2>{job.prompt}</h2>
            <small>
              {job.status} · {job.branch}
            </small>
            {thread
              ?.slice()
              .reverse()
              .map((m) => (
                <section key={m.id}>
                  <b>{m.kind}</b>
                  <pre>{m.body}</pre>
                </section>
              ))}
            {job.status === 'Waiting reply' && thread?.[0]?.questions ? (
              <Questions
                questions={thread[0].questions}
                t={t}
                onAnswer={(answers) =>
                  run({ action: 'reply', text: JSON.stringify(answers), id, revision: job.revision })
                }
              />
            ) : (
              <Compose
                label={t('lmtp.Reply')}
                send={(text) => run({ action: 'reply', id, text, revision: job.revision })}
              />
            )}
            {['Failed', 'Cancelled'].includes(job.status) ? (
              <button
                onClick={() =>
                  run({
                    action: 'reply',
                    id,
                    text: 'Retry the original request after checking saved work.',
                    revision: job.revision,
                  })
                }
              >
                {t('lmtp.Retry')}
              </button>
            ) : (
              job.status !== 'Completed' && (
                <button
                  onClick={() =>
                    confirm(t('lmtp.CancelthisjobChangeswillremain')) && run({ action: 'cancel', id })
                  }
                >
                  {t('lmtp.Canceljob')}
                </button>
              )
            )}
            <details>
              <summary>{t('lmtp.Activity')}</summary>
              <pre>{d.events.join('\n')}</pre>
            </details>
          </article>
        ) : (
          <>
            <Compose
              label={send}
              placeholder={t('lmtp.Describeanewrequest')}
              send={(text) => run({ action: 'send', text })}
            />
            {mode === 'board' ? (
              <div className="lm-board">
                {groups.map((g, i) => {
                  const jobs = d.jobs.filter((j) => g.includes(j.status))
                  return (
                    <section key={i}>
                      <b>
                        {
                          [
                            t('lmtp.Queued'),
                            t('lmtp.Running'),
                            t('lmtp.Waiting'),
                            t('lmtp.Completed'),
                            t('lmtp.Stopped'),
                          ][i]
                        }{' '}
                        · {jobs.length}
                      </b>
                      {jobs.map(card)}
                    </section>
                  )
                })}
              </div>
            ) : mode === 'list' ? (
              d.jobs.map(card)
            ) : (
              d.mail
                .filter((m) => m.kind !== 'Reply')
                .map((m) => (
                  <button
                    key={m.id}
                    className="lm-card"
                    onClick={() => {
                      choose(m.job)
                      void run({ action: 'read', id: m.job })
                    }}
                  >
                    {m.unread ? '● ' : ''}
                    {m.kind} · {m.body}
                  </button>
                ))
            )}
          </>
        )}
      </>
    )
  } else if (tab === 'agents')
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
        {d.agents.map((a) => (
          <article key={a.id}>
            <b>
              {a.role} · {a.status}
            </b>
            <small>{[a.id, a.model, a.isolation, a.cwd, a.task_id].filter(Boolean).join(' · ')}</small>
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
        <Compose label={t('lmtp.Createtask')} send={(text) => run({ action: 'createTask', text })} />
        {d.tasks.map((a) => (
          <article key={a.id}>
            <b>
              {a.id} · {a.title}
            </b>
            <small>
              {a.owner} {a.depends.join(', ')}
            </small>
            <pre>{a.progress || a.result}</pre>
            <select
              value={a.status}
              onChange={(e) => run({ action: 'updateTask', id: a.id, text: e.target.value })}
            >
              {['pending', 'running', 'waiting_input', 'blocked', 'completed', 'failed', 'cancelled'].map(
                (v) => (
                  <option key={v}>{v}</option>
                ),
              )}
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
          {d.branches
            .filter((b) => b !== d.branch)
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
        {d.files.map((f) => (
          <section className="lm-row" key={f.path}>
            <code>
              {f.index}
              {f.worktree} {f.path}
            </code>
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
  else
    view = (
      <article>
        <p>{t('lmtp.Uselmtpsettingsinchatformodelsr')}</p>
        {Object.entries(data).map(([key, value]) => (
          <section className="lm-row" key={key}>
            <b>{fields[key]}</b>
            {typeof value === 'boolean' ? (
              <input
                type="checkbox"
                aria-label={fields[key]}
                checked={value}
                onChange={(e) => run({ action: key, text: String(e.target.checked) })}
              />
            ) : (
              <Compose
                label={t('lmtp.Save')}
                placeholder={fields[key]}
                initial={String(value)}
                send={(text) => run({ action: key, text })}
              />
            )}
          </section>
        ))}
      </article>
    )
  return (
    <>
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy}>{view}</fieldset>
    </>
  )
}
function Compose({
  label,
  send,
  placeholder,
  children,
  initial,
}: {
  label: string
  send: (text: string, fields: Input) => Promise<boolean>
  placeholder?: string
  children?: ReactNode
  initial?: string
}) {
  return (
    <form
      className="lm-compose"
      onSubmit={async (e) => {
        e.preventDefault()
        const form = e.currentTarget
        const { message, ...fields } = Object.fromEntries(new FormData(form))
        if ((await send(String(message).trim(), fields)) && initial === undefined) form.reset()
      }}
    >
      <textarea
        rows={initial === undefined ? 2 : 1}
        name="message"
        aria-label={placeholder || label}
        required={initial === undefined}
        defaultValue={initial}
        placeholder={placeholder || label}
      />
      <div className="lm-row">
        {children}
        <button className="lm-primary">{label}</button>
      </div>
    </form>
  )
}
function Questions({
  questions,
  onAnswer,
  t,
}: {
  questions: Q[]
  onAnswer: (a: Input[]) => Promise<boolean>
  t: T
}) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const f = new FormData(e.currentTarget)
        void onAnswer(
          questions.map((q, i) => ({
            question: q.question,
            selected: f.getAll(String(i)),
            custom: f.get('text' + i),
          })),
        )
      }}
    >
      {questions.map((q, i) => (
        <article key={i}>
          <b>{q.question}</b>
          {(q.type === 'confirm' ? [{ label: 'Yes' }, { label: 'No' }] : q.options || []).map((o) => (
            <label key={o.label}>
              <input type={q.type === 'multiple' ? 'checkbox' : 'radio'} value={o.label} name={String(i)} />
              {o.label} {'description' in o && o.description}
            </label>
          ))}
          <input name={'text' + i} placeholder={t('lmtp.Youranswer')} />
        </article>
      ))}
      <button className="lm-primary">{t('lmtp.Reply')}</button>
    </form>
  )
}
type Branch = { branch: string; ids: string[]; count: number; deleted: boolean; updated: string }
function Memory({ session, t }: { session: string; t: T }) {
  const [info, show] = useState('')
  const [busy, setBusy] = useState(false)
  const [rows, setRows] = useState<Branch[]>([])
  const [sel, select] = useState<string[]>([])
  const [filter, search] = useState('')
  const [sort, order] = useState('branch')
  const [docs, setDocs] = useState<{ branch: string; ids: string[] }>({ branch: '', ids: [] })
  const run = useCallback(
    async (input: Input) => {
      setBusy(true)
      try {
        const call = async (args: Input) =>
          (await post('/api/v1/lmtp', { session, name: 'memory', ...args })).data
        if (input.batch) {
          const results = []
          for (const id of input.batch as string[])
            results.push(id + ' · ' + (await call({ action: input.action, id })))
          show(results.join('\n'))
          select([])
          setRows([])
          setDocs({ branch: '', ids: [] })
        } else {
          const data = await call(input)
          if (input.action === 'inventory') {
            setRows(data.branches)
            select([])
            show(t('lmtp.Shareddocuments') + ' · ' + data.shared.length)
          } else {
            if (input.action === 'details')
              setDocs({ branch: String(input.id), ids: data.documents.map((d: { id: string }) => d.id) })
            show(typeof data === 'string' ? data : JSON.stringify(data, null, 2))
          }
        }
        return true
      } catch (e) {
        show(String(e))
        return false
      } finally {
        setBusy(false)
      }
    },
    [session, t],
  )
  useEffect(() => {
    void run({ text: 'status' })
  }, [session])
  const visible = rows
    .filter((r) => r.branch.includes(filter))
    .sort((a, b) =>
      sort === 'branch' ? a.branch.localeCompare(b.branch) : b.updated.localeCompare(a.updated),
    )
  return (
    <fieldset disabled={busy}>
      <div className="lm-row">
        {['status', 'on', 'off', 'audit', 'branch', 'global'].map((text, i) => (
          <button key={text} onClick={() => run({ text })}>
            {
              [
                t('lmtp.Status'),
                t('lmtp.Enable'),
                t('lmtp.Disable'),
                t('lmtp.Audit'),
                t('lmtp.Branch'),
                t('lmtp.Shared'),
              ][i]
            }
          </button>
        ))}
        <button onClick={() => run({ action: 'inventory' })}>{t('lmtp.Loadbranches')}</button>
      </div>
      <Compose label={t('lmtp.Searchmemory')} send={(text) => run({ text: 'search ' + text })} />
      {rows.length > 0 && (
        <>
          <div className="lm-row">
            <input
              placeholder={t('lmtp.Filterbranches')}
              value={filter}
              onChange={(e) => search(e.target.value)}
            />
            <select onChange={(e) => order(e.target.value)}>
              <option>branch</option>
              <option>updated</option>
            </select>
            <button onClick={() => select([...new Set([...sel, ...visible.map((r) => r.branch)])])}>
              {t('lmtp.Selectvisible')}
            </button>
            <button onClick={() => select([])}>{t('lmtp.Clearselection')}</button>
            <button onClick={() => run({ action: 'details', id: '' })}>{t('lmtp.Shareddocuments')}</button>
          </div>
          {visible.map((r) => (
            <section className="lm-row" key={r.branch}>
              <input
                type="checkbox"
                checked={sel.includes(r.branch)}
                onChange={(e) =>
                  select(e.target.checked ? [...sel, r.branch] : sel.filter((s) => s !== r.branch))
                }
              />
              <button onClick={() => run({ action: 'details', id: r.branch })}>{r.branch}</button>
              <small>
                {r.deleted ? '[deleted]' : ''} {r.ids.length} docs · {r.count} pending · {r.updated}
              </small>
            </section>
          ))}
          {sel.length > 0 && (
            <div className="lm-row">
              {['promote', 'consolidate', 'delete'].map((action, i) => (
                <button
                  key={action}
                  onClick={() =>
                    confirm(
                      [
                        action,
                        ...sel,
                        action === 'delete' ? t('lmtp.PermanentSharedmemoryispreserved') : '',
                      ].join('\n'),
                    ) && run({ action, batch: sel })
                  }
                >
                  {[t('lmtp.Promote'), t('lmtp.Consolidate'), t('lmtp.Clearbranchmemory')][i]} ({sel.length})
                </button>
              ))}
            </div>
          )}
        </>
      )}
      <div className="lm-row">
        {docs.ids.map((text) => (
          <button key={text} onClick={() => run({ action: 'document', id: docs.branch, text })}>
            {text}
          </button>
        ))}
      </div>
      <pre>{busy ? t('lmtp.Loading') : info}</pre>
    </fieldset>
  )
}
