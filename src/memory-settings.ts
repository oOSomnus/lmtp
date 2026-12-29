import type { ExtensionContext } from '@earendil-works/pi-coding-agent'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { configuredLLM, settings } from './hindsight.js'
import { atomic } from './repository.js'
import { embeddingProviders, levels, manage, selectModel } from './providers.js'
import { field, menu, pick } from './settings-ui.js'
import { MemoryModelError } from './memory-model.js'
import { judge } from './promotion.js'

export async function configureMemory(ctx: ExtensionContext) {
  const { ui } = ctx
  const initial = settings()
  const { home } = initial
  const cfg = structuredClone(initial.cfg)
  const { llm, embeddings, reranker } = cfg
  for (;;) {
    const shared = llm.provider === 'pi'
    const n = await menu(ui, 'Hindsight · all repositories · Esc discards draft', [
      'Model · ' + (llm.model ? (shared ? '' : 'Legacy · ') + llm.model : 'Select from Pi'),
      'Effort · ' + (shared && llm.model ? llm.effort || 'default' : 'Select a Pi model first'),
      'Embeddings · ' + (embeddings.source || embeddings.provider) + ' ' + embeddings.model,
      'Reranker · ' + reranker.provider,
      'Test model',
      'Save',
    ])
    if (n < 0) return false
    try {
      if (n === 0) {
        const selected = await selectModel(ctx, shared ? llm.model : '')
        if (!selected) continue
        if (!shared || llm.model !== selected) llm.effort = 'default'
        llm.provider = 'pi'
        llm.model = selected
      }
      if (n === 1 && shared && llm.model)
        llm.effort = (await ui.select('Effort', ['default', ...levels(ctx, llm.model)])) || llm.effort
      if (n === 2) {
        const sources = embeddingProviders()
        const choice = await menu(ui, 'Embeddings', [
          'Local ONNX',
          ...sources.map(([name]) => 'Pi · ' + name),
          '＋ Add OpenAI-compatible provider',
        ])
        if (choice < 0) continue
        if (choice === 0) {
          if (embeddings.provider !== 'local')
            Object.assign(embeddings, { provider: 'local', model: '', source: '' })
          continue
        }
        const source = sources[choice - 1]
        if (!source) {
          await manage(ctx, true)
          continue
        }
        if (!shared) {
          ui.notify('Select a Pi memory model first.')
          continue
        }
        const [name, p] = source
        const manual = 'Enter model ID'
        let id = await pick(
          ui,
          'Embedding model',
          [manual, ...(p.models || []).map((m) => m.id)],
          embeddings.model,
        )
        if (id === manual) id = await field(ui, 'Embedding model ID', embeddings.model)
        if (id && !/\s/.test(id)) Object.assign(embeddings, { source: name, provider: 'openai', model: id })
      }
      if (n === 3) reranker.provider = (await ui.select('Reranker', ['local', 'rrf'])) || reranker.provider
      if (n === 4 || n === 5) {
        if (!configuredLLM(llm) || (shared && !levels(ctx, llm.model).length)) {
          ui.notify('Select an available Pi model', 'error')
          continue
        }
        if (n === 4) {
          await judge('Return an empty items array.', {}, { cfg, apiKey: initial.apiKey }, ctx)
          ui.notify('Memory model responded with valid JSON')
          continue
        }
        if (JSON.stringify(initial) !== JSON.stringify(settings())) {
          ui.notify('Settings changed. Reopen Memory.', 'error')
          return false
        }
        if (
          existsSync(join(home, 'postgres')) &&
          JSON.stringify(embeddings) !== JSON.stringify(initial.cfg.embeddings)
        ) {
          ui.notify('Embedding changes require migration of the existing database.', 'error')
          continue
        }
        // Legacy remote embeddings still need their original endpoint and key.
        const releaseLegacy = shared && (embeddings.provider === 'local' || embeddings.source)
        if (releaseLegacy) llm.baseUrl = ''
        atomic(join(home, 'config.json'), cfg)
        if (releaseLegacy && initial.apiKey) atomic(join(home, 'credentials.json'), { apiKey: '' })
        ui.notify('Hindsight saved. Service reloads on next use.')
        return true
      }
    } catch (error) {
      ui.notify(
        error instanceof MemoryModelError
          ? error.message
          : 'Check the Pi model, login and embedding settings.',
        'error',
      )
    }
  }
}
