'use client'

import { useEffect, useRef, useState } from 'react'
import { useI18n } from '@/hooks/useI18n'
import { post, type T } from './LmtpForms'
import { ProgressBar } from './ProgressBar'
import { memoryLabels } from './memory-labels'
import type {
  MemoryAction,MemoryActivity,MemoryAudit,MemoryConfig,MemoryDocument,MemoryHit,MemoryIndex,
  MemoryOverview,MemoryProblem,MemoryRequests,MemoryResponses,
} from '../../src/memory-contract'

const tabs=['overview','branch','shared','search','dream','audit','settings'] as const
type Tab=typeof tabs[number]
type PanelProps={session:string;t:T;initialTab?:string;onModels?:()=>void}
type Labels = ReturnType<typeof memoryLabels>
type PanelIssue = {problem:MemoryProblem}
function problem(error:unknown):MemoryProblem {
  return error && typeof error==='object' && 'problem' in error ? (error as PanelIssue).problem:'unavailable'
}
function date(value?:string) {
  return value && Number.isFinite(Date.parse(value))?new Date(value).toLocaleString():'—'
}
function History({events,l,t}:{events:MemoryAudit[];l:Labels;t:T}){
  return events.length ? <ul className="memory-records">
    {events.map(({time,branch,event:e},i)=><li key={time+i}>
      <div className="lm-row">
        <strong>{e.cleared!=null?t('lmtp.Clearbranchmemory'):e.accepted!=null?l('evidence'):e.count!=null?t('lmtp.Promote'):t('lmtp.Consolidate')}</strong>
        <span>{branch}</span>
        <time dateTime={time}>{date(time)}</time>
      </div>
      {e.cleared!=null&&<p>{l('documents')} {e.cleared} / {l('pending')} {e.remaining}</p>}
      {e.accepted!=null&&<p>{l(e.accepted?'accepted':'rejected')} {e.score}/5　{e.reason}</p>}
      {e.count!=null&&<p>{l('documents')} {e.count}</p>}
      {e.scope&&<p>{e.scope==='global'?l('shared'):t('lmtp.Branch')}</p>}
      {[e.source,e.head,e.operation,...(e.documents??[])].map((id,index)=>id&&<code key={index}>{id}</code>)}
    </li>)}
  </ul>:<p className="lm-empty">{t('lmtp.EmptyFeed')}</p>
}
function DocumentList({documents,load,opened,t,l}:{documents: MemoryDocument[];load:(id:string)=>void;opened?:{id:string;text:string};t:T;l:Labels}){
  return documents.length?<ul className="memory-records">
    {documents.map(d=>{
      const expanded=d.id===opened?.id
      return <li key={d.id}>
        <button type="button" className="memory-filename" aria-expanded={expanded} onClick={()=>load(d.id)}>
          <span>{d.file||d.id}</span>
          {d.inherited&&<small>{l('inherited')}</small>}
          {d.branch&&<small>{d.branch}</small>}
          {d.updated&&<time dateTime={d.updated}>{date(d.updated)}</time>}
        </button>
        {expanded&&<div className="memory-reading">
          <p>{opened.text}</p>
          <details><summary>{l('evidence')}</summary>
            {d.file&&<code>{d.file}</code>}
            {d.head&&<code>{d.head}</code>}
            {d.source&&<code>{d.source}</code>}
            <code>{d.id}</code>
          </details>
        </div>}
      </li>
    })}
  </ul>:<p className="lm-empty">{t('lmtp.EmptyFeed')}</p>
}

export function MemoryPanel(props:PanelProps){
  return <MemoryWorkspace {...props} key={props.session}/>
}

function MemoryWorkspace({session,t,initialTab,onModels}:PanelProps){
  const {locale}=useI18n()
  const l=memoryLabels(locale)
  const [tab,setTab]=useState<Tab>(()=>tabs.find(x=>x===initialTab)??'overview')
  const [overview,setOverview]=useState<MemoryOverview>()
  const [index,setIndex]=useState<MemoryIndex>()
  const [config,setConfig]=useState<MemoryConfig>()
  const [selected,setSelected]=useState<string[]>([])
  const [filter,setFilter]=useState('')
  const [sort,setSort]=useState<'branch'|'pending'|'updated'>('branch')
  const [details,setDetails]=useState<MemoryResponses['details']&{key:string}>()
  const [opened,setOpened]=useState<{id:string;text:string}>()
  const [events,setEvents]=useState<MemoryAudit[]>([])
  const [operations,setOperations]=useState<MemoryActivity[]>([])
  const [hits,setHits]=useState<MemoryHit[]>()
  const [query,setQuery]=useState('')
  const [scope,setScope]=useState<MemoryRequests['search']['scope']>('visible')
  const [error,setError]=useState<MemoryProblem>()
  const [saved,setSaved]=useState('')
  const [pending,setPending]=useState<MemoryAction>()
  const [batch,setBatch]=useState<{name:string;result:string}[]>([])
  const [batchSize,setBatchSize]=useState(0)
  const [busy,setBusy]=useState(false)
  const [downloads,setDownloads]=useState<MemoryResponses['downloads']>([])
  const stop=useRef(false)
  const running=useRef(false)

  async function call<K extends keyof MemoryRequests>(kind:K,args:MemoryRequests[K],owner=overview?.owner):Promise<MemoryResponses[K]>{
    const {data}=await post('/api/v1/lmtp',{session,name:'memory',action:'panel',memory:{kind,owner,...args}})
    if(data?.problem)throw data
    return data
  }

  async function perform(work:()=>Promise<void>){
    if (running.current)return
    running.current=true
    setBusy(true)
    setError(undefined)
    setSaved('')
    try{await work()}
    catch(e){setError(problem(e))}
    finally{running.current=false;setBusy(false);setBatchSize(0);setDownloads([])}
  }

  async function loadDetails(revision:string,key:string,owner=overview?.owner){
    setOpened(undefined)
    setDetails(undefined)
    setDetails({...await call('details',{revision,key},owner),key})
  }
  async function loadIndex(status:MemoryOverview,next:Tab){
    setIndex(undefined)
    setDetails(undefined)
    setOpened(undefined)
    setSelected([])
    const fresh=await call('inventory',{},status.owner)
    setIndex(fresh)
    if(next==='shared')await loadDetails(fresh.revision,'',status.owner)
    if(next==='branch'&&fresh.branches.length){
      const current=fresh.branches.find(row=>!row.deleted&&row.branch===status.branch)??fresh.branches[0]
      await loadDetails(fresh.revision,current.key,status.owner)
    }
  }

  async function refresh(next:Tab,force=false){
    const status=await call('overview',{})
    setOverview(status)
    const changed=status.owner!==overview?.owner
    if(changed){
      setIndex(undefined)
      setDetails(undefined)
      setSelected([])
      setEvents([])
      setHits(undefined)
      setOperations([])
      setBatch([])
      setOpened(undefined)
    }
    if(next==='settings'){
      if(!config||force)setConfig(await call('config',{}))
      return
    }
    if(!status.owner)return
    if(next==='audit')setEvents(await call('audit',{},status.owner))
    if(!status.configured)return
    if(next==='dream')setOperations(await call('activity',{},status.owner))
    if(next==='branch'||next==='shared'||(next==='overview'&&status.enabled)){
      if(changed||!index||force)await loadIndex(status,next)
      else if(next==='shared' && details?.key!=='')await loadDetails(index.revision,'',status.owner)
      else if(next==='branch' && !details?.key && index.branches.length){
        const current=index.branches.find(row=>!row.deleted&&row.branch===status.branch)??index.branches[0]
        await loadDetails(index.revision,current.key,status.owner)
      }
    }
  }

  useEffect(()=>{
    stop.current=false
    void perform(()=>refresh(tab))
    return ()=>{stop.current=true}
    // The keyed workspace reads its initial tab once and handles subsequent navigation explicitly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[])
  useEffect(()=>{
    if(!busy)return
    let active=true
    const timer=setInterval(()=>{
      if(!document.hidden)void call('downloads',{}).then(rows=>{if(active)setDownloads(rows)}).catch(()=>{})
    },2500)
    return ()=>{active=false;clearInterval(timer)}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[busy,session])
  const labels={overview:l('overview'),branch:t('lmtp.Branch'),shared:l('shared'),search:l('search'),dream:l('dream'),audit:t('lmtp.Audit'),settings:t('common.settings')}
  const actions={promote:t('lmtp.Promote'),consolidate:t('lmtp.Consolidate'),delete:t('lmtp.Clearbranchmemory')}
  const rows=index?.branches??[]
  const current=rows.find(r=>r.branch===overview?.branch&&!r.deleted)
  const visible=rows.filter(row=>row.branch.toLowerCase().includes(filter.toLowerCase())).sort((a,b)=>sort==='pending'?b.pending-a.pending:sort==='updated'?b.updated.localeCompare(a.updated):a.branch.localeCompare(b.branch))
  const picked=rows.filter(row=>selected.includes(row.key))
  const ready=!!overview?.owner&&overview.configured
  const enabled=ready&&overview.enabled

  function navigate(next:Tab){
    setPending(undefined)
    setTab(next)
    void perform(()=>refresh(next))
  }
  function startBatch(action:MemoryAction){
    if(!index)return
    stop.current=false
    setPending(undefined)
    setBatch([])
    setBatchSize(picked.length)
    void perform(async()=>{
      for(const row of picked){
        if(stop.current)break
        let result:string
        try{
          result=l(await call('perform',{key:row.key,revision:index.revision,action}))
        }catch(e){
          const code=problem(e)
          result=l(code)
          if(code==='stale')stop.current=true
        }
        setBatch(prev=>[...prev,{name:row.branch,result}])
      }
      await refresh('branch',true)
    })
  }
  const form=config?.draft
  const source=config?.providers.find(p=>p.name===form?.source)
  const selectedModel=config?.models.find(m=>m.id===form?.model)
  function save(test:boolean){
    if(!config)return
    void perform(async()=>{
      await call('configure',{draft:config.draft,revision:config.revision,test})
      if(!test){
        setIndex(undefined)
        await refresh('settings',true)
      }
      setSaved(test?l('tested'):t('lmtp.Saved'))
    })
  }
  function updateDraft(change:Partial<MemoryConfig['draft']>){
    if(config)setConfig({...config,draft:{...config.draft,...change}})
    setSaved('')
  }
  function dream(shared:boolean){
    void perform(async()=>{
      const id=await call('dream',{shared})
      setOperations(await call('activity',{}))
      setSaved(t('lmtp.Queued')+' '+id)
    })
  }
  const message=!overview?.owner?l('branch'):!ready?l('model'):!enabled?l('disabledNote'):null

  function openDocument(id: string) {
    if (!index || !details) return
    if (opened?.id === id) {
      setOpened(undefined)
      return
    }
    void perform(async () => {
      const text = await call('document', { revision: index.revision, key: details.key, id }, overview?.owner)
      setOpened({ id, text })
    })
  }
  function toggleAuto(value: boolean) {
    if (!overview) return
    void perform(async () => {
      await call('auto', { value })
      setOverview({ ...overview, auto: value })
      setSaved(t('lmtp.Saved'))
    })
  }
  function searchMemory(query: string) {
    const text = query.trim()
    if (!text) return
    void perform(async () => {
      setHits(undefined)
      setHits(await call('search', { query: text, scope }, overview?.owner))
    })
  }
  const detailBranch = details ? rows.find(row => row.key === details.key) : undefined

  return <div className="lm-memory" aria-busy={busy}>
    <div className="lm-row memory-top">
      <nav className="lm-tabs" aria-label={t('lmtp.Memory')}>
        {tabs.map(key => <button type="button" key={key} disabled={busy} aria-pressed={key === tab} onClick={() => navigate(key)}>{labels[key]}</button>)}
      </nav>
      <button type="button" disabled={busy} onClick={() => void perform(() => refresh(tab, true))}>{t('lmtp.Refresh')}</button>
    </div>
    {error && <div role="alert" className="memory-error">
      <span>{l(error)}</span>
      <button type="button" disabled={busy} onClick={() => void perform(() => refresh(tab, true))}>{t('lmtp.Retry')}</button>
    </div>}
    {saved && <p role="status" className="memory-saved">{saved}</p>}
    {busy && <div className="memory-loading">
      <ProgressBar label={t('lmtp.Loading')} compact value={batchSize ? batch.length : undefined} max={batchSize || undefined}/>
      <span role="status">{batchSize ? batch.length + ' / ' + batchSize : t('lmtp.Loading')}</span>
      {downloads.map((item, i) => <span key={i} className="memory-download">
        <ProgressBar label={item.model} compact />
        <span>{item.model} {(item.size / 1048576).toFixed(1)} MiB</span>
      </span>)}
      {batchSize > 0 && <button type="button" onClick={() => { stop.current = true }}>{l('stop')}</button>}
    </div>}
    {overview && <fieldset disabled={busy}>
      {tab !== 'settings' && <div className="memory-status" data-memory-state={overview.configured ? 'configured' : 'setup'}>
        <strong>Hindsight</strong>
        <span>{!overview.configured ? l('setup') : index ? l('ready') : l('configured')}</span>
        {overview.branch && <code>{overview.branch}</code>}
        {tab === 'overview' && overview.owner && <button type="button" className={enabled ? '' : 'lm-primary'} onClick={() => {
          if (!ready && !overview.enabled) return navigate('settings')
          void perform(async () => { await call('enable', { value: !overview.enabled }); await refresh('overview', true) })
        }}>{overview.enabled ? t('lmtp.Disable') : ready ? t('lmtp.Enable') : t('common.settings')}</button>}
      </div>}
      {message && tab !== 'settings' && <p className="memory-note">{message}</p>}
      {tab === 'overview' && <>
        <dl className="memory-stats">
          <div><dt>{t('lmtp.Memory')}</dt><dd>{l(overview.enabled ? 'enabled' : 'disabled')}</dd></div>
          <div><dt>{l('auto')}</dt><dd>{l(overview.auto ? 'enabled' : 'disabled')}</dd></div>
          <div><dt>{l('modelLabel')}</dt><dd>{overview.model || '—'}</dd></div>
          <div><dt>{l('embeddings')}</dt><dd>{overview.embeddings}</dd></div>
          <div><dt>{l('reranker')}</dt><dd>{overview.reranker}</dd></div>
          <div><dt>{t('lmtp.Branch')} / {l('documents')}</dt><dd>{index ? current?.documents ?? 0 : '—'}</dd></div>
          <div><dt>{t('lmtp.Shareddocuments')}</dt><dd>{index?.shared ?? '—'}</dd></div>
          <div><dt>{l('pending')}</dt><dd>{index ? current?.pending ?? 0 : '—'}</dd></div>
        </dl>
        <div className="lm-row">
          {ready && <button type="button" onClick={() => navigate('branch')}>{t('lmtp.Loadbranches')}</button>}
          {(ready || !overview.owner || overview.enabled) && <button type="button" onClick={() => navigate('settings')}>Hindsight {t('common.settings')}</button>}
        </div>
        <p className="memory-note">{l('consent')}</p>
      </>}
      {tab === 'branch' && <>
        {index ? <>
          <div className="lm-row memory-filters">
            <input type="search" value={filter} onChange={e => setFilter(e.target.value)} aria-label={t('lmtp.Filterbranches')} placeholder={t('lmtp.Filterbranches')}/>
            <label>{l('sort')}
              <select value={sort} onChange={e => setSort(e.target.value as typeof sort)}>
                <option value="branch">{t('lmtp.Branch')}</option>
                <option value="pending">{l('pending')}</option>
                <option value="updated">{l('updated')}</option>
              </select>
            </label>
            <button type="button" disabled={!visible.length} onClick={() => setSelected([...new Set([...selected, ...visible.map(row => row.key)])])}>{t('lmtp.Selectvisible')}</button>
            <button type="button" disabled={!selected.length} onClick={() => setSelected([])}>{t('lmtp.Clearselection')}</button>
          </div>
          {visible.length ? <ul className="memory-records memory-branches">
            {visible.map(row => {
              const active = current?.key === row.key
              const expanded = details?.key === row.key
              return <li key={row.key} data-current={active}>
                <div className="lm-row">
                  <input type="checkbox" aria-label={row.branch} checked={selected.includes(row.key)} onChange={e => setSelected(e.target.checked ? [...selected, row.key] : selected.filter(key => key !== row.key))}/>
                  <button type="button" className="memory-filename" aria-expanded={expanded} disabled={row.unfinished} onClick={() => void perform(() => loadDetails(index.revision, row.key, overview.owner))}>
                    <span>{row.branch}</span>
                    {active && <small>{l('current')}</small>}
                    {row.deleted && <small>{l('deleted')}</small>}
                    {row.unfinished && <small>{l('unfinished')}</small>}
                  </button>
                  <span className="memory-counts">{row.documents} {l('documents')} · {row.pending} {l('pending')}</span>
                  {row.updated && <time dateTime={row.updated}>{date(row.updated)}</time>}
                </div>
              </li>
            })}
          </ul> : <p className="lm-empty">{t('lmtp.NoResults')}</p>}
          {picked.length > 0 && <div className="lm-row memory-batch" role="group" aria-label={t('lmtp.Branch')}>
            {(['promote', 'consolidate', 'delete'] as MemoryAction[]).map(action => <button key={action} type="button" className={action === 'delete' ? 'lm-danger' : undefined} onClick={() => {
              const prompt = [actions[action] + ' · ' + picked.length, ...picked.map(row => row.branch), action === 'delete' ? t('lmtp.PermanentSharedmemoryispreserved') : ''].filter(Boolean).join('\n')
              if (confirm(prompt)) startBatch(action)
            }}>{actions[action]} ({picked.length})</button>)}
          </div>}
          {batch.length > 0 && <section className="memory-batch-results" aria-live="polite">
            <b>{batch.length} / {batchSize}</b>
            <ul>{batch.map((item, i) => <li key={item.name + i}><span>{item.name}</span><span>{item.result}</span></li>)}</ul>
          </section>}
          {details && <section className="memory-detail">
            <div className="lm-row">
              <b>{details.key ? detailBranch?.branch ?? details.key : l('shared')}</b>
              <small>{details.documents.length} {l('documents')}</small>
            </div>
            <DocumentList documents={details.documents} load={openDocument} opened={opened} t={t} l={l}/>
            {details.audit.length > 0 && <details><summary>{l('evidence')}</summary><History events={details.audit} l={l} t={t}/></details>}
          </section>}
        </> : <p className="lm-empty">{t('lmtp.Loading')}</p>}
      </>}
      {tab === 'shared' && <>
        {details ? <>
          <div className="lm-row">
            <b>{l('shared')}</b>
            <small>{details.documents.length} {l('documents')}</small>
            {enabled && <button type="button" onClick={() => dream(true)}>{t('lmtp.Consolidate')}</button>}
          </div>
          <DocumentList documents={details.documents} load={openDocument} opened={opened} t={t} l={l}/>
          {details.audit.length > 0 && <details><summary>{l('evidence')}</summary><History events={details.audit} l={l} t={t}/></details>}
        </> : <p className="lm-empty">{ready ? t('lmtp.Loading') : t('lmtp.EmptyFeed')}</p>}
        {!enabled && ready && <p className="memory-note">{l('disabledNote')}</p>}
      </>}
      {tab === 'search' && <>
        {enabled ? <>
          <form className="lm-row memory-search" onSubmit={e => { e.preventDefault(); searchMemory(query) }}>
            <input type="search" value={query} onChange={e => setQuery(e.target.value)} aria-label={t('lmtp.Searchmemory')} placeholder={t('lmtp.Searchmemory')} required/>
            <select aria-label={l('scope')} value={scope} onChange={e => setScope(e.target.value as typeof scope)}>
              <option value="visible">{l('visible')}</option>
              <option value="branch">{t('lmtp.Branch')}</option>
              <option value="global">{l('shared')}</option>
              <option value="all">{l('all')}</option>
            </select>
            <button type="submit" className="lm-primary" disabled={!query.trim()}>{l('search')}</button>
          </form>
          {hits === undefined ? <p className="lm-empty">{t('lmtp.Searchmemory')}</p>
            : hits.length ? <ul className="memory-records">
              {hits.map(hit => <li key={hit.id}>
                <div className="lm-row">
                  {hit.type && <small>{hit.type}</small>}
                  <small>{hit.scope === 'global' ? l('shared') : hit.scope}</small>
                </div>
                <p className="lm-prose">{hit.text}</p>
                <details><summary>{l('evidence')}</summary><code>{hit.id}</code></details>
              </li>)}
            </ul> : <p className="lm-empty">{t('lmtp.NoResults')}</p>}
        </> : <p className="memory-note">{l('notReady')}</p>}
      </>}
      {tab === 'dream' && <>
        {ready ? <>
          <div className="lm-row memory-auto">
            <span>{l('auto')}</span>
            <label className="native-switch">
              <span>{l(overview.auto ? 'enabled' : 'disabled')}</span>
              <input type="checkbox" role="switch" checked={overview.auto} disabled={!enabled} onChange={e => toggleAuto(e.target.checked)}/>
            </label>
          </div>
          {!enabled && <p className="memory-note">{l('disabledNote')}</p>}
          <div className="lm-row">
            <button type="button" className="lm-primary" disabled={!enabled} onClick={() => dream(false)}>{t('lmtp.Consolidate')} · {t('lmtp.Branch')}</button>
            <button type="button" disabled={!enabled} onClick={() => dream(true)}>{t('lmtp.Consolidate')} · {l('shared')}</button>
            {enabled && <button type="button" onClick={() => void perform(async () => setOperations(await call('activity', {}, overview.owner)))}>{t('lmtp.Refresh')}</button>}
          </div>
          {operations.length ? <ul className="memory-records">
            {operations.map(op => <li key={op.id}>
              <div className="lm-row"><code>{op.id}</code><span>{op.operation_type}</span><span>{op.status}</span></div>
            </li>)}
          </ul> : <p className="lm-empty">{t('lmtp.EmptyFeed')}</p>}
          <p className="memory-note">{l('consent')}</p>
        </> : <p className="memory-note">{message ?? l('model')}</p>}
      </>}
      {tab === 'audit' && <>
        {ready ? <History events={events} l={l} t={t}/> : <p className="memory-note">{message ?? l('unavailable')}</p>}
      </>}
      {tab === 'settings' && <>
        {form && config ? <>
          <p>Hindsight / {l('configScope')}</p>
          <div className="lm-fields">
            <label className="lm-form-row">{l('modelLabel')}
              <select value={form.model} onChange={e => updateDraft({ model: e.target.value, effort: 'default' })}>
                <option value="">{config.legacy ? l('legacy') : t('chat.selectModel')}</option>
                {form.model && !selectedModel && <option disabled value={form.model}>{form.model}</option>}
                {config.models.map(m => <option key={m.id}>{m.id}</option>)}
              </select>
            </label>
            <label className="lm-form-row">{t('lmtp.Effort')}
              <select value={form.effort} disabled={!selectedModel} onChange={e => updateDraft({ effort: e.target.value })}>
                <option value="default">{t('lmtp.ModelDefault')}</option>
                {selectedModel?.efforts.map(e => <option key={e}>{e}</option>)}
              </select>
            </label>
            <label className="lm-form-row">{l('embeddings')}
              <select value={form.remote ? '__remote__' : form.source} disabled={config.initialized} onChange={e => {
                const value = e.target.value
                if (value === '__remote__') return
                updateDraft({ remote: false, source: value, embedding: '' })
              }}>
                {form.remote && <option value="__remote__">{l('legacyEmbeddings')}</option>}
                <option value="">{l('local')} ONNX</option>
                {config.providers.map(p => <option key={p.name}>{p.name}</option>)}
              </select>
            </label>
            {form.source && <label className="lm-form-row">{l('embeddings')} ID
              <input disabled={config.initialized} value={form.embedding} list="lm-embedding-models" onChange={e => updateDraft({ embedding: e.target.value })}/>
              <datalist id="lm-embedding-models">{source?.ids.map(id => <option key={id} value={id}/>)}</datalist>
            </label>}
            <label className="lm-form-row">{l('reranker')}
              <select value={form.reranker} onChange={e => updateDraft({ reranker: e.target.value })}>
                <option value="local">{l('local')}</option>
                <option value="rrf">RRF</option>
              </select>
            </label>
          </div>
          {config.initialized && <p className="memory-note">{l('migration')}</p>}
          <div className="lm-row">
            <button type="button" className="lm-primary" onClick={() => save(false)}>{t('lmtp.Save')}</button>
            <button type="button" onClick={() => save(true)}>{t('i18n.testConnection')}</button>
            {onModels && <button type="button" onClick={onModels}>{t('common.models')}</button>}
          </div>
          <p className="memory-note">{l('consent')}</p>
        </> : <p className="lm-empty">{t('lmtp.Loading')}</p>}
      </>}
    </fieldset>}
  </div>
}
