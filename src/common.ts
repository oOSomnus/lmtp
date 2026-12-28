import type { ExtensionContext } from '@earendil-works/pi-coding-agent'
import { completeSimple, getSupportedThinkingLevels } from '@earendil-works/pi-ai/compat'
import { modelFetch } from './network.js'

export class SearchTimeout extends Error {}

export function result(text: string) {
  return { content: [{ type: 'text' as const, text }], details: {} }
}
export function model(ctx: ExtensionContext, name: string) {
  const i = name.indexOf('/')
  const m = name ? ctx.modelRegistry.find(name.slice(0, i), name.slice(i + 1)) : ctx.model
  if (!m || (name && i < 1)) throw Error('Unknown model. Use provider/model in lmtp config.json')
  return m
}
export async function ask(
  ctx: ExtensionContext,
  name: string,
  systemPrompt: string,
  text: string,
  signal: AbortSignal,
  search = false,
  effort = 'default',
) {
  const m = model(ctx, name)
  const auth = await ctx.modelRegistry.getApiKeyAndHeaders(m)
  if (!auth.ok) throw Error(auth.error)
  const level = getSupportedThinkingLevels(m).find((value) => value === effort)
  let responding = false
  const reply = await completeSimple(
    { ...m, baseUrl: auth.baseUrl || m.baseUrl },
    {
      systemPrompt,
      messages: [{ role: 'user', content: text, timestamp: Date.now() }],
    },
    {
      apiKey: auth.apiKey,
      headers: auth.headers,
      signal,
      fetch: modelFetch,
      ...(search
        ? {
            maxRetries: 1,
            maxRetryDelayMs: 5000,
            onResponse: ({ status }) => {
              responding = status >= 200 && status < 300
            },
          }
        : {}),
      reasoning: level === 'off' ? undefined : level,
      onPayload:
        search && m.api === 'openai-responses'
          ? (payload) => ({
              ...(payload as object),
              tools: [{ type: 'web_search' }],
              tool_choice: 'required',
            })
          : undefined,
    },
  )
  if (search && signal.aborted && signal.reason?.name === 'TimeoutError')
    throw new SearchTimeout(
      responding
        ? 'Timed out while receiving the model response'
        : 'Timed out waiting for the provider to respond',
    )
  if (reply.stopReason === 'error' || reply.stopReason === 'aborted')
    throw Error(reply.errorMessage || reply.stopReason)
  return reply.content
    .map((x) => (x.type === 'text' ? x.text : ''))
    .join('\n')
    .trim()
}
