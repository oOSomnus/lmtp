import { ModelRegistry, ModelRuntime } from '@earendil-works/pi-coding-agent'
import { completeModel, type ModelSession } from './common.js'
import { type Context, type Model, type Api } from '@earendil-works/pi-ai'
import { embeddingProviders } from './providers.js'
import { endpoint } from './settings-ui.js'
import { join } from 'node:path'
import { modelFetch } from './network.js'

export class MemoryModelError extends Error {}

type Call = { id: string; function: { name: string; arguments: string } }
type Completion = {
  messages: { role: string; content?: string | null; tool_calls?: Call[]; tool_call_id?: string }[]
  tools?: { function: ContextTool }[]
  tool_choice?: string | { function: { name: string } }
  response_format?: { type: string; json_schema?: { name: string; schema: object } }
  max_tokens?: number
  max_completion_tokens?: number
}
type ContextTool = { name: string; description?: string; parameters: object }
// Hindsight uses non-streaming Chat Completions, including multi-turn tool calls.
function context(body: Completion, model: Model<Api>): Context {
  const messages: Context['messages'] = []
  const system: string[] = []
  const names = new Map<string, string>()
  for (const m of body.messages) {
    const timestamp = Date.now()
    const text = m.content ?? ''
    if (typeof text !== 'string') throw Error('Expected text memory input')
    if (m.role === 'system' || m.role === 'developer') system.push(text)
    else if (m.role === 'user') messages.push({ role: 'user', content: text, timestamp })
    else if (m.role === 'tool' && m.tool_call_id)
      messages.push({
        role: 'toolResult',
        toolCallId: m.tool_call_id,
        toolName: names.get(m.tool_call_id) || '',
        isError: false,
        content: [{ type: 'text', text }],
        timestamp,
      })
    else if (m.role === 'assistant') {
      const calls = (m.tool_calls || []).map((c) => {
        names.set(c.id, c.function.name)
        return {
          type: 'toolCall' as const,
          id: c.id,
          name: c.function.name,
          arguments: JSON.parse(c.function.arguments),
        }
      })
      messages.push({
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        timestamp,
        stopReason: calls.length ? 'toolUse' : 'stop',
        content: [...(text ? [{ type: 'text' as const, text }] : []), ...calls],
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      })
    } else throw Error('Unsupported memory message')
  }
  const format = body.response_format
  if (format && format.type !== 'text')
    system.push(
      'Respond with JSON only. ' +
        (format.json_schema
          ? 'Use this schema: ' + JSON.stringify(format.json_schema.schema)
          : 'Return one JSON object.'),
    )
  const choice = body.tool_choice
  if (choice === 'required' || typeof choice === 'object')
    system.push(
      'You must call ' +
        (typeof choice === 'object' ? choice.function.name : 'one of the supplied tools') +
        '.',
    )
  const tools =
    choice === 'none'
      ? undefined
      : body.tools?.map(({ function: f }) => ({ ...f, description: f.description || '' }))
  return { systemPrompt: system.join('\n'), messages, tools }
}

export async function memoryCompletion(
  source: string | ModelSession,
  key: string,
  effort: string | undefined,
  body: Completion,
) {
  // Only the detached Hindsight bridge lacks an active extension context.
  if (typeof source === 'string') {
    const runtime = await ModelRuntime.create({
      authPath: join(source, 'auth.json'),
      modelsPath: join(source, 'models.json'),
    })
    try {
      return await runMemory({ modelRegistry: new ModelRegistry(runtime) }, key, effort, body)
    } finally {
      await runtime.dispose()
    }
  }
  return runMemory(source, key, effort, body)
}

async function runMemory(ctx: ModelSession, key: string, effort: string | undefined, body: Completion) {
  const slash = key.indexOf('/')
  const m = ctx.modelRegistry.find(key.slice(0, slash), key.slice(slash + 1))
  if (!m || slash < 1) throw new MemoryModelError('Unknown Pi memory model. Select another model in Memory.')
  const budget = body.max_completion_tokens || body.max_tokens
  const reply = await completeModel(ctx, m, context(body, m), effort, {
    signal: AbortSignal.timeout(120000),
    ...(budget ? { maxTokens: Math.min(budget, m.maxTokens) } : {}),
    onPayload: (raw) => {
      const payload = raw as Record<string, unknown>
      const format = body.response_format
      if (m.api === 'openai-completions' || m.api === 'openai-responses') {
        if (format && format.type !== 'text') {
          if (m.api === 'openai-completions') payload.response_format = format
          else
            payload.text = {
              ...(payload.text as object),
              format: { type: format.type, ...format.json_schema },
            }
        }
        const choice = body.tool_choice
        if (choice)
          payload.tool_choice =
            m.api === 'openai-responses' && typeof choice === 'object'
              ? { type: 'function', name: choice.function.name }
              : choice
      }
    },
  })
  if (reply.stopReason === 'error' || reply.stopReason === 'aborted') {
    const reason = reply.errorMessage || ''
    if (/unsupported_country_region_territory/.test(reason))
      throw new MemoryModelError('The provider rejected this region (403). Select an available Pi provider.')
    if (/OAuth|401|403|API key/i.test(reason))
      throw new MemoryModelError('Pi authentication failed. Check /login and model access.')
    if (/MissingSessionID|missing x-opencode-session/i.test(reason))
      throw new MemoryModelError('OpenCode requires a session ID (400). Restart lmtp and retry.')
    const status = reason.match(/^(?:HTTP )?([45]\d{2})\b/)?.[1]
    throw new MemoryModelError(
      'Pi memory model request failed' +
        (status ? ' (HTTP ' + status + ')' : '') +
        '. Check model and structured output support.',
    )
  }
  const content = reply.content.map((x) => (x.type === 'text' ? x.text : '')).join('')
  const tool_calls = reply.content.flatMap((x) =>
    x.type === 'toolCall'
      ? [{ id: x.id, type: 'function', function: { name: x.name, arguments: JSON.stringify(x.arguments) } }]
      : [],
  )
  const { input, output, totalTokens } = reply.usage
  return {
    id: reply.responseId || 'chatcmpl-' + crypto.randomUUID(),
    model: m.id,
    created: Math.floor(Date.now() / 1000),
    object: 'chat.completion',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content, ...(tool_calls.length ? { tool_calls } : {}) },
        finish_reason: tool_calls.length ? 'tool_calls' : reply.stopReason === 'length' ? 'length' : 'stop',
      },
    ],
    usage: { prompt_tokens: input, completion_tokens: output, total_tokens: totalTokens },
  }
}

// Pi's chat catalog does not enumerate embedding models. Resolve the selected
// compatible provider on every call so key rotation also reaches the worker.
export async function memoryEmbeddings(agent: string, source: string, model: string, body: object) {
  const provider = embeddingProviders(join(agent, 'models.json')).find(([name]) => name === source)?.[1]
  if (!provider) throw Error('Unknown embedding provider')
  const response = await modelFetch(endpoint(provider.baseUrl) + '/embeddings', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(60000),
    headers: {
      'Content-Type': 'application/json',
      ...(provider.apiKey ? { Authorization: 'Bearer ' + provider.apiKey } : {}),
    },
    body: JSON.stringify({ ...body, model }),
  })
  if (!response.ok) throw Error('Embedding provider HTTP ' + response.status)
  return response.json()
}
