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
    JSON.stringify({ names, model: body.model, messages: body.messages }) + '\n',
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
  const latest = body.messages.findLast((m) => m.role === 'user')?.content?.[0]?.text
  if (!child && body.messages.some((m) => m.role === 'user' && m.content?.[0]?.text === 'capacity-probe')) {
    calls.length = 0
    if (!tools.length) for (let i = 0; i < 9; i++) calls.push(call('spawn_agent', { prompt: 'slot ' + i }, i))
    if (tools.length === 9) calls.push(call('close_agent', { id: 'agent-1' }))
    if (tools.length === 10) calls.push(call('spawn_agent', { prompt: 'replacement' }))
  }
  if (!child && latest === 'role-probe') {
    calls.length = 0
    if (!tools.length) calls.push(call('task_create', { title: 'review candidate' }))
    if (tools.length === 1)
      calls.push(call('spawn_agent', { prompt: 'original review', role: 'reviewer', task_id: 'task-1' }))
    if (tools.length === 2) calls.push(call('wait_agent', { timeout: 5000 }))
  }
  if (!child && latest === 'resume-probe') {
    calls.length = 0
    if (!body.messages.some((m) => m.tool_calls?.some((c) => c.function.name === 'resume_agent')))
      calls.push(call('resume_agent', { id: 'agent-1', message: 'second review' }))
    else if (body.messages.at(-1)?.role === 'tool' && body.messages.at(-1)?.content === 'agent-1')
      calls.push(call('wait_agent', { timeout: 5000 }))
  }
  const panel = /^<skill name="(arena|swarm|interrogate)"/.exec(latest)
  if (!child && panel && !tools.length) {
    calls.length = 0
    for (const i of [0, 1])
      calls.push(
        call(
          'spawn_agent',
          {
            role: panel[1] === 'interrogate' ? 'reviewer' : 'worker',
            isolation: panel[1] === 'interrogate' ? 'readonly' : 'worktree',
            model: i ? 'mock/second' : 'mock/test',
            prompt: 'candidate ' + i,
          },
          i,
        ),
      )
  }
  if (!child && panel && tools.length === 2) calls.push(call('wait_agent', { timeout: 5000 }))
  if (latest === 'ask-probe') {
    calls.length = 0
    if (tools.length === 0)
      calls.push(
        call('ask_user', {
          questions: [
            {
              question: '选择数据库',
              type: 'single',
              options: [{ label: 'SQLite', recommended: true }, { label: 'Postgres' }],
            },
            { question: 'Features', type: 'multiple', options: [{ label: 'A' }, { label: 'B' }] },
            { question: 'Notes', type: 'text' },
          ],
        }),
      )
    if (tools.length === 1) calls.push(call('task_create', { title: 'independent work' }))
    if (tools.length === 2) calls.push(call('wait_for_answer', { id: 'q-1' }))
  }
  if (JSON.stringify(body.messages).includes('loop-probe')) calls.length = 0
  if (names?.includes('kanban_finish')) {
    calls.length = 0
    if (!tools.length)
      calls.push(call('ask_user', { questions: [{ type: 'text', question: 'Board preference?' }] }))
    const plan = {
      title: 'Board task',
      required: true,
      summary: 'Investigation using a reviewer',
      acceptance: ['Cite findings'],
    }
    const boardAnswer = latest?.includes('board-answer')
    if (boardAnswer && tools.length === 1) calls.push(call('task_create', plan))
    if (boardAnswer && tools.length === 2)
      calls.push(call('spawn_agent', { role: 'general', task_id: 'task-1', prompt: 'board worker' }))
    if (boardAnswer && tools.length === 3) calls.push(call('wait_agent', { timeout: 5000 }))
    if (boardAnswer && tools.length === 4) calls.push(call('wait_agent', { timeout: 5000 }))
    if (boardAnswer && tools.length === 5)
      calls.push(
        call('task_update', {
          id: 'task-1',
          status: 'completed',
          progress: 'Board worker verified',
          result: 'Board verified delivery',
        }),
      )
    if (boardAnswer && tools.length === 6)
      calls.push(call('kanban_finish', { kind: 'Delivery', body: 'Board verified delivery' }))
    if (latest?.includes('board-followup')) {
      if (tools.length === 7) calls.push(call('kanban_finish', { kind: 'Delivery', body: 'Stale result' }))
      if (tools.length === 8) calls.push(call('task_update', { id: 'task-1', progress: 'Rechecking' }))
      if (tools.length === 9) calls.push(call('kanban_finish', { kind: 'Delivery', body: 'Progress only' }))
      if (tools.length === 10)
        calls.push(call('task_update', { id: 'task-1', status: 'completed', result: 'Follow-up verified' }))
      if (tools.length === 11)
        calls.push(call('kanban_finish', { kind: 'Delivery', body: 'Board revised delivery' }))
    }
    const schema = body.tools.find((t) => t.function.name === 'spawn_agent').function.parameters
    if ('model' in schema.properties) throw Error('Operator can select a model')
    if (latest?.includes('board-failure')) {
      calls.length = 0
      if (!tools.length) calls.push(call('write', { path: 'premature.txt', content: 'unplanned' }))
      else if (tools.length === 1) calls.push(call('task_create', plan))
      else if (tools.length === 2)
        calls.push(
          call('spawn_agent', {
            role: 'reviewer',
            task_id: 'task-1',
            model: 'mock/test',
            prompt: 'fail-review',
          }),
        )
      else if (tools.length === 3) calls.push(call('wait_agent', { timeout: 5000 }))
    }
  }
  if (child && latest?.includes('fail-review')) {
    return new Response(JSON.stringify({ error: { message: 'review endpoint offline' } }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    })
  }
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
