'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useI18n } from '@/hooks/useI18n'
import { post, type T } from './LmtpForms'
import type { NativeSettingsData, PluginKey } from '../../src/web-settings-types'
import { settingsLabel } from './NativeSettingsLabels'

type Props = {
  session: string
  t: T
  onMemory: (tab: 'settings' | 'dream') => void
  onModels: () => void
  initialGroup?: string
}

export function NativeSettings({ session, t, onMemory, onModels, initialGroup }: Props) {
  const { locale } = useI18n()
  const label = settingsLabel(locale)
  const groups = {
    plugins: t('common.plugins'),
    models: t('common.models'),
    search: label('search'),
    agents: t('lmtp.Subagents'),
    context: label('context'),
    gortex: t('lmtp.Codeindex'),
  }
  type Group = keyof typeof groups
  const [group, choose] = useState<Group>(
    initialGroup && Object.hasOwn(groups, initialGroup) ? (initialGroup as Group) : 'plugins',
  )
  const [data, setData] = useState<NativeSettingsData>()
  const [status, setStatus] = useState<'loading' | 'error' | 'saved' | 'idle'>('loading')
  const [roleName, chooseRole] = useState('')
  const [override, chooseOverride] = useState('')
  const [keyValue, changeKey] = useState('')
  const seq = useRef(0)
  const run = useCallback(
    async (id?: string, text?: string, fields?: Record<string, string>) => {
      const n = ++seq.current
      setStatus('loading')
      try {
        const result = await post('/api/v1/lmtp', {
          session,
          name: 'settings',
          action: 'preferences',
          id,
          text,
          ...fields,
        })
        if (n !== seq.current) return
        if (!result.data?.plugins) throw Error('Extension settings unavailable')
        setData(result.data)
        setStatus(id && !result.data.result ? 'saved' : 'idle')
        if (id === 'braveKey') changeKey('')
      } catch {
        if (n === seq.current) setStatus('error')
      }
    },
    [session],
  )
  useEffect(() => {
    setData(undefined)
    changeKey('')
    void run()
    return () => {
      seq.current++
    }
  }, [run])
  if (!data)
    return status === 'error' ? (
      <p role="alert">
        {label('failed')}{' '}
        <button type="button" onClick={() => run()}>
          {t('lmtp.Retry')}
        </button>
      </p>
    ) : (
      <p role="status">{t('lmtp.Loading')}</p>
    )
  const { agents, search, models, main, compression, running } = data
  const result = status === 'idle' ? data.result : undefined
  const busy = status === 'loading'
  const modelNames = Object.keys(models).sort()
  const defaultLabel = t('lmtp.ModelDefault')
  const parent = t('agents.inherit')
  const role = Object.hasOwn(agents.roles, roleName) ? roleName : Object.keys(agents.roles)[0]
  const profile = agents.roles[role]
  const editModel =
    Object.hasOwn(compression.models, override) || Object.hasOwn(models, override) ? override : ''
  const rule = compression.models[editModel] ?? compression.default
  const pluginNames: Record<PluginKey, string> = {
    askUser: t('lmtp.Questions'),
    loop: t('lmtp.Loops'),
    teamKit: 'TeamKit',
    skillCreator: t('lmtp.Skillcreator'),
    pstack: 'pstack',
  }
  const modeNames: Record<string, string> = {
    shared: t('lmtp.Shared'),
    readonly: label('readonly'),
    worktree: t('session.gitWorktree'),
  }
  const modeKeys = Object.keys(modeNames)
  const levels = (model?: string) => models[model || main] ?? []
  const row = (name: string, node: ReactNode) => (
    <div className="lm-form-row native-field">
      <span>{name}</span>
      <div>{node}</div>
    </div>
  )
  const toggle = (name: string, id: string, checked: boolean, note?: string) => (
    <label className="native-switch" key={id}>
      <span>
        {name}
        {note && <small>{note}</small>}
      </span>
      <input type="checkbox" checked={checked} onChange={(e) => run(id, String(e.target.checked))} />
    </label>
  )
  const menu = (
    name: string,
    value: string,
    options: string[],
    change: (v: string) => void,
    names: Record<string, string> = {},
  ) => (
    <select aria-label={name} value={value} onChange={(e) => change(e.target.value)}>
      {!options.includes(value) && (
        <option disabled value={value}>
          {value ? t('agents.modelUnavailable', { model: value }) : '—'}
        </option>
      )}
      {options.map((key) => (
        <option key={key} value={key}>
          {names[key] ?? key}
        </option>
      ))}
    </select>
  )
  const select = (
    name: string,
    id: string,
    value: string,
    options: string[],
    names?: Record<string, string>,
  ) =>
    row(
      name,
      menu(name, value, options, (v) => run(id, v, { role }), names),
    )
  const effort = t('lmtp.Effort')
  const scalar = (name: string, id: string, value: string, type: 'url' | 'number', hint?: string) =>
    row(
      name,
      <form
        key={id + value}
        onSubmit={(e) => {
          e.preventDefault()
          void run(id, String(new FormData(e.currentTarget).get('value')).trim())
        }}
      >
        <input
          name="value"
          aria-label={name}
          type={type}
          defaultValue={value}
          placeholder={hint}
          required={type === 'number'}
          min={type === 'number' ? 1 : undefined}
          max={type === 'number' ? 64 : undefined}
        />
        <button type="submit">{t('lmtp.Save')}</button>
      </form>,
    )
  const enabled = t('agents.codemode.on')
  return (
    <div className="native-settings">
      <div className="native-categories" role="navigation" aria-label={t('lmtp.Extensions')}>
        {(Object.keys(groups) as Group[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-current={key === group ? 'page' : undefined}
            disabled={busy}
            onClick={() => {
              choose(key)
              setStatus('idle')
              changeKey('')
              setData({ ...data, result: undefined })
            }}
          >
            {groups[key]}
          </button>
        ))}
        <button type="button" disabled={busy} onClick={() => onMemory('settings')}>
          {t('lmtp.Memory')}
        </button>
        <button type="button" disabled={busy} onClick={() => onMemory('dream')}>
          {label('dream')}
        </button>
      </div>
      <div className="native-page">
        <div className="native-heading">
          <h2>{groups[group]}</h2>
          <span role="status">{busy ? t('lmtp.Loading') : status === 'saved' ? t('lmtp.Saved') : ''}</span>
          <button type="button" onClick={() => run()} disabled={busy}>
            {t('lmtp.Refresh')}
          </button>
        </div>
        {status === 'error' && <p role="alert">{label('failed')}</p>}
        {result?.source && (
          <p role="status">
            {result.fallback ? label('engine') + ' / ' : ''}
            {result.source}, {result.empty ? label('empty') : label('testOk')}
          </p>
        )}
        <fieldset disabled={busy} className="lm-fields">
          {group === 'plugins' && (
            <>
              <small>{label('restart')}</small>
              {(Object.keys(pluginNames) as PluginKey[]).map((key) =>
                toggle(
                  pluginNames[key],
                  key,
                  data.plugins[key],
                  data.restart.includes(key)
                    ? label('active') +
                        ' / ' +
                        t(data.loaded[key] ? 'agents.codemode.on' : 'agents.codemode.off')
                    : undefined,
                ),
              )}
            </>
          )}
          {group === 'models' && (
            <>
              {select(t('i18n.model'), 'main', main, modelNames)}
              {main && select(effort, 'mainEffort', data.effort, levels(main))}
              {row(
                t('i18n.provider'),
                <button type="button" onClick={onModels}>
                  {t('common.models')}
                </button>,
              )}
              <small>{label('testCost')}</small>
              <div className="lm-row">
                <button type="button" disabled={!main} onClick={() => run('testModel', main)}>
                  {label('testModel')}
                </button>
              </div>
            </>
          )}
          {group === 'search' && (
            <>
              {toggle(enabled, 'searchEnabled', search.enabled)}
              {select(t('i18n.model'), 'searchModel', search.model, ['', ...modelNames], {
                '': label('engineOnly'),
              })}
              {search.model &&
                select(effort, 'searchEffort', search.effort, ['default', ...levels(search.model)], {
                  default: defaultLabel,
                })}
              {select(label('engine'), 'searchEngine', search.engine, ['searxng', 'brave'], {
                searxng: 'SearXNG',
                brave: 'Brave',
              })}
              {search.engine === 'searxng'
                ? scalar('SearXNG URL', 'searchUrl', search.searxngUrl, 'url', label('builtin'))
                : row(
                    'Brave API key',
                    <form
                      onSubmit={(e) => {
                        e.preventDefault()
                        void run('braveKey', keyValue.trim())
                      }}
                    >
                      <input
                        type="password"
                        autoComplete="new-password"
                        aria-label="Brave API key"
                        value={keyValue}
                        required
                        pattern="\S+"
                        onChange={(e) => changeKey(e.target.value)}
                        placeholder={search.hasKey ? t('models.replaceApiKey') : ''}
                      />
                      <button type="submit">{t('lmtp.Save')}</button>
                      {search.hasKey && (
                        <button
                          type="button"
                          onClick={() => {
                            if (confirm(label('removeKey'))) void run('braveKey', '')
                          }}
                        >
                          {t('agents.delete')}
                        </button>
                      )}
                    </form>,
                  )}
              <small>
                {label('testCost')} {search.engine === 'searxng' && !search.searxngUrl && label('download')}
              </small>
              <div className="lm-row">
                <button type="button" onClick={() => run('testSearch')}>
                  {label('searchTest')}
                </button>
                <button type="button" onClick={() => run('testEngine')}>
                  {label('engineTest')}
                </button>
              </div>
            </>
          )}
          {group === 'agents' && (
            <>
              {toggle(enabled, 'enabled', agents.enabled)}
              {select(t('lmtp.Defaultagentmodel'), 'model', agents.model, ['', ...modelNames], {
                '': parent,
              })}
              {select(effort, 'effort', agents.effort, ['inherit', ...levels(agents.model)], {
                inherit: parent,
              })}
              {scalar(t('lmtp.Agentlimit'), 'max', String(agents.max), 'number')}
              {select(label('isolation'), 'isolation', agents.isolation, modeKeys, modeNames)}
              {toggle(label('cleanup'), 'autoCleanup', agents.autoCleanup)}
              {toggle(label('tasks'), 'showTasks', agents.showTasks)}
              {profile && (
                <>
                  <h3>{label('role')}</h3>
                  {row(t('agents.name'), menu(t('agents.name'), role, Object.keys(agents.roles), chooseRole))}
                  {select(t('i18n.model'), 'roleModel', profile.model ?? '', ['', ...modelNames], {
                    '': defaultLabel,
                  })}
                  {select(
                    effort,
                    'roleEffort',
                    profile.effort ?? '',
                    ['', 'inherit', ...levels(profile.model || agents.model)],
                    { '': defaultLabel, inherit: parent },
                  )}
                  {select(
                    label('isolation'),
                    'roleIsolation',
                    profile.isolation ?? agents.isolation,
                    modeKeys,
                    modeNames,
                  )}
                  <div>
                    <button
                      type="button"
                      disabled={!agents.overridden.includes(role)}
                      onClick={() => run('roleReset', '', { role })}
                    >
                      {t('lmtp.Restore')}
                    </button>
                  </div>
                </>
              )}
            </>
          )}
          {group === 'context' && (
            <>
              {row(
                label('active'),
                <span>
                  {running.engine === 'pi'
                    ? 'Pi'
                    : 'Bili / ' +
                      running.threshold.value +
                      (running.threshold.type === 'percent' ? '%' : ' tokens')}
                </span>,
              )}
              {data.restart.includes('context') && <small>{label('restart')}</small>}
              {select(label('context'), 'compaction', data.compaction, ['pi', 'billion'], {
                pi: 'Pi',
                billion: 'Bili',
              })}
              {row(
                t('i18n.model'),
                menu(
                  t('i18n.model'),
                  editModel,
                  [...new Set(['', ...Object.keys(compression.models), ...modelNames])],
                  chooseOverride,
                  { '': defaultLabel },
                ),
              )}
              <ThresholdEditor
                key={JSON.stringify([editModel, rule])}
                rule={rule}
                t={t}
                onSubmit={(value, unit) => run('threshold', value, { model: editModel, effort: unit })}
              />
              {compression.models[editModel] && (
                <div>
                  <button type="button" onClick={() => run('restore', '', { model: editModel })}>
                    {t('lmtp.Restore')}
                  </button>
                </div>
              )}
            </>
          )}
          {group === 'gortex' && (
            <>
              {toggle('Gortex', 'gortex', data.gortex)}
              <small>{label('download')}</small>
              <div className="lm-row">
                <button type="button" onClick={() => run('graphStatus')}>
                  {t('lmtp.Status')}
                </button>
                <button type="button" onClick={() => run('graphRefresh')}>
                  {label('index')}
                </button>
              </div>
              {result?.version && (
                <div className="native-result" role="status">
                  <b>Gortex {result.version}</b>
                  <p>{result.service}</p>
                  {result.repositories?.map((line, index) => (
                    <div key={index}>{line}</div>
                  ))}
                </div>
              )}
            </>
          )}
        </fieldset>
      </div>
    </div>
  )
}

function ThresholdEditor({
  rule,
  t,
  onSubmit,
}: {
  rule: NativeSettingsData['compression']['default']
  t: T
  onSubmit: (value: string, unit: string) => void
}) {
  const label = settingsLabel(useI18n().locale)
  const [unit, setUnit] = useState<string>(rule.type)
  return (
    <div className="native-field">
      <span>{label('threshold')}</span>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onSubmit(String(new FormData(e.currentTarget).get('value')), unit)
        }}
      >
        <input
          type="number"
          name="value"
          min={1}
          max={unit === 'percent' ? 90 : Number.MAX_SAFE_INTEGER}
          aria-label={label('threshold')}
          defaultValue={rule.value}
          required
        />
        <select aria-label={label('unit')} value={unit} onChange={(e) => setUnit(e.target.value)}>
          <option value="percent">%</option>
          <option value="tokens">tokens</option>
        </select>
        <button type="submit">{t('lmtp.Save')}</button>
      </form>
    </div>
  )
}
