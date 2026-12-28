import undici from 'undici'
import { appendFileSync } from 'node:fs'
const send = (data) =>
  'data: ' +
  JSON.stringify({
    id: 'chatcmpl-mock',
    object: 'chat.completion.chunk',
    created: 1,
    model: 'test',
    choices: [{ index: 0, ...data }],
  }) +
  '\n\n'
globalThis.fetch = async (input, options) => {
  const req = new Request(input, options)
  if (!req.url.startsWith('https://mock.invalid/')) throw Error('Offline')
  const body = await req.json()
  const names = body.tools?.map((t) => t.function?.name)
  appendFileSync(
    process.env.LMTP_HOME + '/requests',
    JSON.stringify({ names, messages: body.messages }) + '\n',
  )
  const child = !names?.includes('spawn_agent') && names?.includes('send_message')
  const tools = body.messages.filter((m) => m.role === 'tool')
  const parallel = body.messages.some((m) => m.role === 'user' && m.content?.[0]?.text === 'parallel')
  const call = (name, args, index = 0) => ({
    index,
    id: 'call_' + index,
    type: 'function',
    function: { name, arguments: JSON.stringify(args) },
  })
  const lookup = body.messages.some((m) => m.content?.[0]?.text === 'lookup')
  const calls =
    tools.length || !names
      ? []
      : lookup
        ? [call('web_search', { query: 'test' })]
        : parallel
          ? [
              call('bash', {
                command:
                  'touch ready1; for i in {1..30}; do if test -f ready2; then echo concurrent1; exit 0; fi; sleep .05; done; exit 1',
              }),
              call(
                'bash',
                {
                  command:
                    'touch ready2; for i in {1..30}; do if test -f ready1; then echo concurrent2; exit 0; fi; sleep .05; done; exit 1',
                },
                1,
              ),
            ]
          : child
            ? [call('send_message', { message: 'progress' })]
            : [call('spawn_agent', { prompt: 'child task' })]
  if (!lookup && !child && !parallel && tools.length === 1)
    calls.push(call('wait_agent', { timeout: 5000 }, 1))
  const delta = calls.length
    ? { role: 'assistant', tool_calls: calls }
    : {
        role: 'assistant',
        content: !names ? 'source https://example.com' : child ? 'child done' : 'master done',
      }
  return new Response(
    send({ delta, finish_reason: null }) +
      send({ delta: {}, finish_reason: calls.length ? 'tool_calls' : 'stop' }) +
      'data: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream' } },
  )
}
undici.fetch = globalThis.fetch
const mock = globalThis.fetch
Object.defineProperty(globalThis, 'fetch', { configurable: true, get: () => mock, set: () => {} })
