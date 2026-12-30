import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ExtensionContext } from '@earendil-works/pi-coding-agent'
import { configuredLLM, memoryDownloads, settings, service } from './hindsight.js'
import { indexFor, scopes } from './lineage.js'
import { applyMemorySettings } from './memory-settings.js'
import { inventory, applyMemoryAction } from './memory-manager.js'
import { embeddingProviders, levels } from './providers.js'
import { history, reviewer, audit } from './promotion.js'
import { preferences, repo, type Repo } from './repository.js'
import type { Config } from './home.js'
import type {
  MemoryConfig,
  MemoryProblem,
  MemoryRequest,
  MemoryResponses,
  MemoryAudit,
} from './memory-contract.js'

function events(r: Repo, owner?: string): MemoryAudit[] {
  return history(r, owner)
    .split('\n')
    .flatMap((line) => {
      try {
        const row = JSON.parse(line)
        return row?.event && typeof row.time === 'string' ? [row] : []
      } catch {
        // No records, or an interrupted final JSONL line.
        return []
      }
    })
    .reverse()
}

function publicConfiguration(
  ctx: ExtensionContext,
  initial: ReturnType<typeof settings>,
  revision: string,
): MemoryConfig {
  const { llm, embeddings, reranker } = initial.cfg
  const legacy = llm.provider !== 'pi'
  return {
    revision,
    legacy,
    initialized: existsSync(join(initial.home, 'postgres')),
    draft: {
      model: legacy ? '' : llm.model,
      effort: llm.effort || 'default',
      source: embeddings.provider === 'local' ? '' : embeddings.source || '',
      embedding: embeddings.model,
      reranker: reranker.provider,
      remote: embeddings.provider !== 'local' && !embeddings.source,
    },
    models: ctx.modelRegistry.getAvailable().map((model) => {
      const id = model.provider + '/' + model.id
      return { id, efforts: levels(ctx, id) }
    }),
    providers: embeddingProviders().map(([name, p]) => ({ name, ids: (p.models || []).map((m) => m.id) })),
  }
}

type Views = Awaited<ReturnType<typeof scopes>>
type Problem = { problem: MemoryProblem }
type Result = MemoryResponses[keyof MemoryResponses] | Problem
// The panel holds references only to an inventory the session actually loaded. Re-reading
// in a different browser tab invalidates earlier selections, never retargets a deletion.
export function createMemoryPanel(
  cfg: Config,
  toggle: (ctx: ExtensionContext) => void,
  connect: (r: Repo) => Promise<Views>,
  invalidate: () => void,
) {
  let draft: { revision: string; initial: ReturnType<typeof settings> } | undefined
  let snapshot: { revision: string; owner: string; view: Awaited<ReturnType<typeof inventory>> } | undefined
  return async (ctx: ExtensionContext, input: unknown): Promise<Result> => {
    const req = input as MemoryRequest
    if (!req || typeof req !== 'object') return { problem: 'invalid' }
    if (req.kind === 'downloads') return memoryDownloads()
    if (req.kind === 'config') {
      const initial = settings()
      if (!draft || JSON.stringify(initial) !== JSON.stringify(draft.initial))
        draft = { initial, revision: randomUUID() }
      return publicConfiguration(ctx, initial, draft.revision)
    }
    if (req.kind === 'configure') {
      if (
        !draft ||
        draft.revision !== req.revision ||
        JSON.stringify(draft.initial) !== JSON.stringify(settings())
      )
        return { problem: 'stale' }
      const { initial, revision } = draft
      const options = publicConfiguration(ctx, initial, revision)
      const d = req.draft
      if (
        !d ||
        typeof req.test !== 'boolean' ||
        typeof d.source !== 'string' ||
        typeof d.embedding !== 'string' ||
        typeof d.remote !== 'boolean' ||
        !['local', 'rrf'].includes(d.reranker)
      )
        return { problem: 'invalid' }
      const next = structuredClone(initial.cfg)
      if (d.model || !options.legacy) {
        const model = options.models.find((m) => m.id === d.model)
        if (!model || !['default', ...model.efforts].includes(d.effort)) return { problem: 'model' }
        Object.assign(next.llm, { provider: 'pi', model: d.model, effort: d.effort })
      }
      if (d.remote && (!options.draft.remote || d.source !== '' || d.embedding !== options.draft.embedding))
        return { problem: 'invalid' }
      const keepRemote = d.remote && options.draft.remote
      const before = options.draft.remote ? '__remote__' : options.draft.source
      const after = d.remote ? '__remote__' : d.source
      if (!keepRemote && (after !== before || d.embedding !== options.draft.embedding)) {
        if (
          d.source &&
          (next.llm.provider !== 'pi' ||
            !options.providers.some((p) => p.name === d.source) ||
            !/^\S+$/.test(d.embedding))
        )
          return { problem: 'invalid' }
        Object.assign(next.embeddings, {
          provider: d.source ? 'openai' : 'local',
          source: d.source,
          model: d.source ? d.embedding : '',
        })
      }
      next.reranker.provider = d.reranker
      try {
        const problem = await applyMemorySettings(ctx, initial, next, req.test)
        if (problem) return { problem }
      } catch {
        return { problem: req.test ? 'testFailed' : 'unavailable' }
      }
      if (!req.test) {
        draft = undefined
        snapshot = undefined
        invalidate()
      }
      return true
    }

    const r = repo(ctx.cwd)
    const prefs = r ? preferences(r, cfg) : { enabled: false, auto: false }
    const { llm, embeddings, reranker } = settings().cfg
    const configured = configuredLLM(llm)
    if (req.kind === 'overview')
      return {
        branch: r?.branch,
        owner: r?.local,
        enabled: prefs.enabled,
        auto: prefs.auto,
        configured,
        model: llm.model,
        embeddings: [embeddings.source || embeddings.provider, embeddings.model].filter(Boolean).join(' / '),
        reranker: reranker.provider,
      }
    if (!r) return { problem: 'branch' }
    const valid = () => repo(ctx.cwd)?.local === r.local && req.owner === r.local
    if (req.owner !== r.local) return { problem: 'stale' }
    if (req.kind === 'enable') {
      if (typeof req.value !== 'boolean') return { problem: 'invalid' }
      if (req.value && !configured) return { problem: 'model' }
      preferences(r, cfg, { enabled: req.value })
      toggle(ctx)
      return true
    }
    if (req.kind === 'audit') {
      const owner = (await indexFor(r)).branches.find((b) => b.name === r.branch && !b.archived)?.id
      return events(r, owner)
    }
    if (!configured) return { problem: 'model' }
    if (req.kind === 'inventory') {
      if (prefs.enabled) await connect(r)
      const view = await inventory(r, await service())
      if (!valid()) return { problem: 'stale' }
      const revision = randomUUID()
      snapshot = { owner: r.local, view, revision }
      return {
        revision,
        shared: view.shared.length,
        branches: view.rows.map(({ bank, r, ids, count, updated, deleted, unfinished }) => ({
          key: bank.owner!,
          branch: r.branch,
          documents: ids.length,
          pending: count,
          updated,
          deleted,
          unfinished,
        })),
      }
    }
    if (req.kind === 'details' || req.kind === 'document' || req.kind === 'perform') {
      if (!snapshot || snapshot.owner !== r.local || req.revision !== snapshot.revision)
        return { problem: 'stale' }
      const { view } = snapshot
      const row = view.rows.find((t) => t.bank.owner === req.key)
      if (!row && req.key !== '') return { problem: 'invalid' }
      const bank = row?.bank ?? view.global
      if (req.kind === 'details') {
        const documents = await bank.documents()
        return {
          documents: documents.map(({ id, tags, updated_at, document_metadata: m }) => ({
            id,
            updated: updated_at,
            branch: m?.branch,
            file: m?.file,
            head: m?.head,
            source: m?.source,
            inherited: !!row && !bank.owned.includes(tags![0]),
          })),
          audit: row ? events(row.r, bank.owner) : [],
        }
      }
      if (req.kind === 'document') {
        if (typeof req.id !== 'string' || !(await bank.ids()).includes(req.id)) return { problem: 'stale' }
        return (await bank.document(req.id)).original_text
      }
      if (!row || !['delete', 'promote', 'consolidate'].includes(req.action)) return { problem: 'invalid' }
      const result = await applyMemoryAction(row, view, req.action, valid, invalidate, reviewer(ctx))
      return result.startsWith('Skipped') ? 'skipped' : result === 'No new branch memories' ? 'empty' : 'done'
    }
    // These actions require active memory, unlike the repository manager above.
    if (req.kind === 'activity') return (await scopes(await service(), r)).global.operations()
    if (!prefs.enabled) return { problem: 'notReady' }
    if (req.kind === 'auto') {
      if (typeof req.value !== 'boolean') return { problem: 'invalid' }
      const previous = prefs.auto
      preferences(r, cfg, { auto: req.value })
      try {
        await connect(r)
      } catch (e) {
        preferences(r, cfg, { auto: previous })
        throw e
      }
      return true
    }
    if (req.kind !== 'search' && req.kind !== 'dream') return { problem: 'invalid' }
    const views = await connect(r)
    if (!valid()) return { problem: 'stale' }
    if (req.kind === 'dream') {
      if (typeof req.shared !== 'boolean') return { problem: 'invalid' }
      const operation = await (req.shared ? views.global : views.local).consolidate()
      audit(r, { operation, scope: req.shared ? 'global' : 'branch' }, views.local.owner)
      return operation
    }
    if (
      typeof req.query !== 'string' ||
      !req.query.trim() ||
      !['branch', 'global', 'all', 'visible'].includes(req.scope)
    )
      return { problem: 'invalid' }
    const bank =
      req.scope === 'global'
        ? views.global
        : req.scope === 'branch'
          ? views.local
          : views.search(undefined, req.scope === 'all')
    const hits = await bank.recall(req.query)
    if (!valid()) return { problem: 'stale' }
    const seen = new Set<string>()
    return hits
      .flatMap(({ id, text, tags, type }) => {
        if (seen.has(text.trim())) return []
        seen.add(text.trim())
        return [{ id, text, type, scope: views.origin(tags![0]) }]
      })
      .slice(0, 10)
  }
}
