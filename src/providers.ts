import type { ExtensionContext } from '@earendil-works/pi-coding-agent'
import { getSupportedThinkingLevels } from '@earendil-works/pi-ai'
import { join } from 'node:path'
import { readFileSync, existsSync } from 'node:fs'
import { root } from './home.js'
import { atomic } from './repository.js'
import { menu, field, keyField, numberIn, endpoint, pick, confirm, type UI } from './settings-ui.js'
import { ask } from './common.js'

type Model = {
  id: string
  name?: string
  reasoning?: boolean
  input?: string[]
  contextWindow?: number
  maxTokens?: number
}
type Provider = { baseUrl: string; api: string; apiKey?: string; models?: Model[] }
const file = join(root, 'agent', 'models.json')
export function providers(path = file) {
  const data = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
  data.providers ??= {}
  return data as { providers: Record<string, Provider> }
}
function literal(key = '') {
  if (/^[!$]/.test(key)) throw Error('Use a literal API key without command or environment references')
  return key
}
export function embeddingProviders(path = file) {
  return Object.entries(providers(path).providers).filter(
    ([, p]) =>
      ['openai-completions', 'openai-responses'].includes(p.api) &&
      !!p.baseUrl &&
      !/^[!$]/.test(p.apiKey || ''),
  )
}
export async function catalog(url: string, key: string, api = 'openai-completions') {
  const headers: Record<string, string> = {}
  if (api === 'anthropic-messages') {
    headers['anthropic-version'] = '2023-06-01'
    headers['x-api-key'] = literal(key)
  } else if (key) headers.Authorization = 'Bearer ' + literal(key)
  const res = await fetch(
    endpoint(url) + (api === 'anthropic-messages' && !url.endsWith('/v1') ? '/v1' : '') + '/models',
    { headers, redirect: 'error', signal: AbortSignal.timeout(15000) },
  )
  if (!res.ok) throw Error('Model list HTTP ' + res.status)
  const body = (await res.json()) as { data: { id: string }[] }
  const ids = body.data?.map((m) => m.id).filter((id) => typeof id === 'string' && /^[^\s\p{Cc}]+$/u.test(id))
  if (!ids?.length) throw Error('No model IDs returned. Add a model manually.')
  return ids.sort()
}
async function editModel(ui: UI, p: Provider, id: string) {
  const list = (p.models ??= [])
  const existing = list.find((m) => m.id === id)
  const m: Model = existing
    ? { ...existing }
    : { id, name: id, contextWindow: 128000, maxTokens: 8192, reasoning: false, input: ['text'] }
  for (;;) {
    const n = await menu(ui, id, [
      'Name · ' + (m.name || id),
      'Context window · ' + (m.contextWindow ?? 'Default'),
      'Max output · ' + (m.maxTokens ?? 'Default'),
      'Reasoning · ' + !!m.reasoning,
      'Images · ' + !!m.input?.includes('image'),
      'Apply to draft',
      ...(existing ? ['Remove from draft'] : []),
    ])
    if (n < 0) return
    if (n === 0) m.name = (await field(ui, 'Display name', m.name)) || m.name
    if (n === 1 || n === 2) {
      const k = n === 1 ? 'contextWindow' : 'maxTokens'
      const value = await field(ui, k, String(m[k] ?? ''))
      if (value !== undefined) m[k] = numberIn(value, 1, 100000000)
    }
    if (n === 3) m.reasoning = !m.reasoning
    if (n === 4) m.input = m.input?.includes('image') ? ['text'] : ['text', 'image']
    if (n === 5) {
      if (m.maxTokens && m.contextWindow && m.maxTokens > m.contextWindow) {
        ui.notify('Output exceeds context window', 'error')
        continue
      }
      if (existing) Object.assign(existing, m)
      else list.push(m)
      return
    }
    if (n === 6 && existing) {
      list.splice(list.indexOf(existing), 1)
      return
    }
  }
}
export async function manage(ctx: ExtensionContext, add = false) {
  const ui = ctx.ui
  const original = providers()
  const names = Object.keys(original.providers)
  const choice = add ? 0 : await menu(ui, 'Custom providers', ['Add provider', ...names])
  if (choice < 0) return
  const name = choice ? names[choice - 1] : await field(ui, 'New provider ID')
  if (!name) return
  if (
    !/^[a-z0-9][a-z0-9._-]*$/i.test(name) ||
    name in Object.prototype ||
    (!choice && (names.includes(name) || ctx.modelRegistry.getProvider(name)))
  )
    throw Error('Choose a unique provider ID')
  const p: Provider = structuredClone(
    original.providers[name] ?? { api: 'openai-completions', baseUrl: '', models: [] },
  )
  for (;;) {
    const models = p.models ?? []
    const index = await menu(ui, name + ' · Esc discards draft', [
      'Protocol · ' + (p.api || 'default'),
      'Base URL · ' + (p.baseUrl || 'Not set'),
      'API key · ' + (p.apiKey ? '••••••••' : 'Not set'),
      'Fetch models',
      'Add model manually',
      'Save provider',
      ...(choice ? ['Delete provider'] : []),
      ...models.map((m) => 'Edit · ' + m.id),
    ])
    if (index < 0) return
    if (index === 0)
      p.api =
        (await ui.select('Protocol', ['openai-completions', 'openai-responses', 'anthropic-messages'])) ||
        p.api
    if (index === 1) {
      const value = await field(ui, 'Base URL', p.baseUrl)
      if (value && endpoint(value) !== p.baseUrl) {
        p.baseUrl = endpoint(value)
        delete p.apiKey
      }
    }
    if (index === 2) {
      const key = await keyField(ui, p.apiKey || '')
      if (key !== undefined) {
        if (key) p.apiKey = literal(key)
        else delete p.apiKey
      }
    }
    if (index === 3 || index === 4 || index >= 6 + (choice ? 1 : 0)) {
      try {
        const id =
          index === 3
            ? await pick(ui, 'Add model', await catalog(p.baseUrl, p.apiKey || '', p.api))
            : index === 4
              ? await field(ui, 'Model ID')
              : models[index - 6 - (choice ? 1 : 0)]?.id
        if (id && /^[^\s\p{Cc}]+$/u.test(id)) await editModel(ui, p, id)
      } catch {
        ui.notify('Check connection or model values. You can add a model manually.', 'error')
      }
    }
    if (index === 5 || (index === 6 && choice)) {
      if (index === 6 && !(await confirm(ui, 'Remove custom provider ' + name + '?', 'Delete'))) continue
      if (index === 5 && !p.baseUrl) {
        ui.notify('Enter a base URL', 'error')
        continue
      }
      const latest = providers()
      if (JSON.stringify(latest.providers[name]) !== JSON.stringify(original.providers[name]))
        throw Error('Provider changed. Reopen settings.')
      const before = structuredClone(latest)
      if (index === 6) delete latest.providers[name]
      else latest.providers[name] = p
      atomic(file, latest)
      try {
        await ctx.modelRegistry.refresh()
        if (ctx.modelRegistry.getError()) throw Error()
      } catch {
        atomic(file, before)
        await ctx.modelRegistry.refresh()
        throw Error('Invalid provider. Changes reverted.')
      }
      ui.notify('Provider settings saved')
      return
    }
  }
}
export async function selectModel(ctx: ExtensionContext, value: string, reset?: string) {
  for (;;) {
    const models = ctx.modelRegistry
      .getAvailable()
      .map((m) => m.provider + '/' + m.id)
      .sort()
    const selected = await pick(
      ctx.ui,
      'Model',
      [...(reset ? [reset] : []), '＋ Add provider', ...models],
      value || reset,
    )
    if (selected === '＋ Add provider') {
      await manage(ctx, true)
      continue
    }
    return selected && selected === reset ? '' : selected
  }
}
export function levels(ctx: ExtensionContext, key: string) {
  const m = key ? ctx.modelRegistry.find(key.split('/')[0], key.slice(key.indexOf('/') + 1)) : ctx.model
  return m ? getSupportedThinkingLevels(m) : []
}
export async function testModel(ctx: ExtensionContext) {
  const key = await selectModel(ctx, '')
  if (!key) return
  await ask(ctx, key, 'Reply OK', 'ping', AbortSignal.timeout(25000))
  ctx.ui.notify('Model responded')
}
