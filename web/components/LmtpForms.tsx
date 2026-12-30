'use client'
import { hitRate } from '@/lib/usage-display'
import { ProgressBar } from './ProgressBar'
import { useRef, type ReactNode } from 'react'
import type { useI18n } from '@/hooks/useI18n'
export type Q = {
  question: string
  type: string
  options?: { label: string; description?: string; recommended?: boolean }[]
}
export type Job = {
  waiting?: string
  cwd: string
  sessionId?: string
  run?: number
  model?: string
  effort?: string
  running?: boolean
  started?: number
  archivedAt?: number
  created?: number
  id: string
  prompt: string
  branch: string
  status: string
  revision: number
  updated: number
}
export type Mail = {
  time?: number
  id: number
  job: string
  kind: string
  body: string
  unread: number
  questions?: Q[]
}
export type Data = {
  preview?: { path: string; patch: string; truncated: boolean }
  models: string[]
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
    started?: number
    ended?: number
    live: boolean
    activity?: string[]
    task_id?: string
    file?: string
  }[]
  runtime?: {
    runs: {
      id: string
      parent?: string
      agent?: string
      entry: string
      status: string
      started: number
      ended?: number
      tokens: number
      inputTokens?: number | null
      cached: number
      cost: number
    }[]
    evidence: { id: string; run: string; name: string; status: string; ms: number }[]
  }
  tasks: {
    goal?: string
    summary?: string
    acceptance?: string[]
    nextAction?: string
    blockedReason?: string
    evidenceIds?: string[]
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
export type Input = Record<string, unknown>

export type T = ReturnType<typeof useI18n>['t']
export async function post(url: string, body: Input) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = await res.json()
  if (!res.ok || json.error) throw Error(json.error || res.statusText)
  return json
}
export function Compose({
  disabled,
  draftKey,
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
  disabled?: boolean
  draftKey?: string
}) {
  return (
    <form
      className="lm-compose"
      onSubmit={async (e) => {
        e.preventDefault()
        if (disabled) return
        const form = e.currentTarget
        const { message, ...fields } = Object.fromEntries(new FormData(form))
        if ((await send(String(message).trim(), fields)) && initial === undefined) {
          if (draftKey) sessionStorage.removeItem('kb:' + draftKey)
          form.reset()
          ;(form.elements.namedItem('message') as HTMLTextAreaElement).value = ''
        }
      }}
    >
      <textarea
        rows={initial === undefined ? 2 : 1}
        name="message"
        aria-label={placeholder || label}
        required={initial === undefined}
        defaultValue={initial ?? (draftKey ? (sessionStorage.getItem('kb:' + draftKey) ?? '') : undefined)}
        onChange={(e) => {
          if (draftKey) sessionStorage.setItem('kb:' + draftKey, e.target.value)
        }}
        placeholder={placeholder || label}
      />
      <div className="lm-row">
        {children}
        <button className="lm-primary" disabled={disabled}>
          {label}
        </button>
      </div>
    </form>
  )
}
export function Questions({
  batchId,
  questions,
  onAnswer,
  t,
}: {
  batchId: string
  questions: Q[]
  onAnswer: (a: Input[]) => Promise<boolean>
  t: T
}) {
  const key = 'lm-questions:' + batchId
  const draft = useRef<Record<string, string[]>>(JSON.parse(sessionStorage.getItem(key) || '{}'))
  return (
    <form
      onChange={(e) => {
        const f = new FormData(e.currentTarget)
        const values: Record<string, string[]> = {}
        f.forEach((v, k) => (values[k] ??= []).push(String(v)))
        sessionStorage.setItem(key, JSON.stringify(values))
      }}
      onSubmit={async (e) => {
        e.preventDefault()
        const f = new FormData(e.currentTarget)
        if (
          await onAnswer(
            questions.map((q, i) => ({
              question: q.question,
              selected: f.getAll(String(i)),
              custom: f.get('text' + i),
            })),
          )
        )
          sessionStorage.removeItem(key)
      }}
    >
      {questions.map((q, i) => (
        <article key={i}>
          <b>{q.question}</b>
          {(q.type === 'confirm' ? [{ label: 'Yes' }, { label: 'No' }] : q.options || []).map((o) => (
            <label key={o.label}>
              <input
                type={q.type === 'multiple' ? 'checkbox' : 'radio'}
                value={o.label}
                name={String(i)}
                defaultChecked={draft.current[i]?.includes(o.label)}
              />
              {o.label} {'description' in o && o.description}
            </label>
          ))}
          <input
            name={'text' + i}
            defaultValue={draft.current['text' + i]?.[0]}
            placeholder={t('lmtp.Youranswer')}
          />
        </article>
      ))}
      <button className="lm-primary">{t('lmtp.Reply')}</button>
    </form>
  )
}
export const duration = (ms: number) => Math.floor(ms / 60000) + 'm ' + Math.floor((ms / 1000) % 60) + 's'

export function RuntimePanel({ runtime }: { runtime: Data['runtime'] }) {
  return runtime?.runs.length ? (
    <details>
      <summary>
        Runtime · {runtime.runs[0].entry} · {runtime.runs[0].status}
      </summary>
      {runtime.runs.map((r) => (
        <article key={r.id}>
          <b>
            {r.agent || r.entry} · {r.status} · {new Date(r.started).toLocaleString()}
          </b>
          <small>
            {r.tokens} tokens, {r.cached} cached {hitRate(r.cached, r.inputTokens)}, ${r.cost.toFixed(4)}
          </small>
          <small>
            {r.id} {r.parent && ' ← ' + r.parent}
          </small>
          {runtime?.evidence
            .filter((x) => x.run === r.id)
            .map((x) => (
              <div key={x.id} title={x.id}>
                {x.status === 'ok' ? '✓' : '!'} {x.name} · {x.status} · {x.ms}ms
              </div>
            ))}
        </article>
      ))}
    </details>
  ) : null
}

export function TaskDetails({ task, t }: { task: Data['tasks'][number]; t: T }) {
  const ratio = /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(task.progress || '')
  const rows: [string, ReactNode][] = ([
    ['lmtp.Goal', task.goal],
    ['lmtp.Summary', task.summary],
    ['lmtp.Acceptance', task.acceptance?.length ? <ul>{task.acceptance.map((x) => <li key={x}>{x}</li>)}</ul> : undefined],
    ['lmtp.Depends', task.depends.length ? task.depends.join(', ') : undefined],
    ['lmtp.Blocked', task.blockedReason],
    ['lmtp.Evidence', task.evidenceIds?.length ? task.evidenceIds.join(', ') : undefined],
    ['lmtp.NextAction', task.nextAction],
    ['lmtp.Result', task.result],
  ] as [string, ReactNode][]).filter(([, value]) => value !== undefined && value !== '')
  return (
    <div className="lm-task-detail">
      {(task.progress || rows.length > 0) && (
        <dl className="lm-fields">
          {task.progress && (
            <div className="lm-form-row">
              <dt>{t('lmtp.Progress')}</dt>
              <dd>
                {ratio && Number(ratio[2]) > 0 && (
                  <ProgressBar compact label={t('lmtp.Progress')} value={Number(ratio[1])} max={Number(ratio[2])} />
                )}
                <span>{task.progress}</span>
              </dd>
            </div>
          )}
          {rows.map(([key, value]) => (
            <div className="lm-form-row" key={key}>
              <dt>{t(key as Parameters<T>[0])}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}
