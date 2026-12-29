import type { ExtensionContext } from '@earendil-works/pi-coding-agent'
import {
  getSupportedThinkingLevels,
  type Context,
  type ModelsSimpleStreamOptions,
  type Model,
  type Api,
} from '@earendil-works/pi-ai'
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
export type ModelSession = Pick<ExtensionContext, 'modelRegistry'> &
  Partial<Pick<ExtensionContext, 'sessionManager'>>

// Delegate authentication, endpoint selection and provider-specific session headers to Pi.
export function completeModel(
  ctx: ModelSession,
  m: Model<Api>,
  input: Context,
  effort: string | undefined,
  options: ModelsSimpleStreamOptions,
) {
  const level = getSupportedThinkingLevels(m).find((value) => value === effort)
  return ctx.modelRegistry
    .streamSimple(m, input, {
      ...options,
      sessionId: ctx.sessionManager?.getSessionId() ?? crypto.randomUUID(),
      reasoning: level === 'off' ? undefined : level,
      fetch: modelFetch,
    })
    .result()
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
  let responding = false
  const reply = await completeModel(
    ctx,
    m,
    {
      systemPrompt,
      messages: [{ role: 'user', content: text, timestamp: Date.now() }],
    },
    effort,
    {
      signal,
      ...(search
        ? {
            maxRetries: 1,
            maxRetryDelayMs: 5000,
            onResponse: ({ status }) => {
              responding = status >= 200 && status < 300
            },
          }
        : {}),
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
