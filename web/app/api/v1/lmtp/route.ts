import { hasJsonContentType } from '@/lib/request-security'
import { runtime } from '@/lib/lmtp'
import { getLiveRpcSession, startRpcSession } from '@/lib/rpc-manager'
import { invalidateSessionListCache, resolveSessionPath } from '@/lib/session-reader'

export async function POST(req: Request) {
  if (!hasJsonContentType(req)) return new Response(null, { status: 415 })
  try {
    const { session, name, ...input } = await req.json()
    if (typeof session !== 'string' || !session || typeof name !== 'string') throw Error('Missing session')
    if (!getLiveRpcSession(session)) {
      const path = await resolveSessionPath(session)
      if (!path) throw Error('Session unavailable')
      await startRpcSession(session, path, undefined)
    }
    // Boards checks trust after resolving the actual target, including replies and retries.
    const data = await (await runtime()).dispatch(session, name, input)
    if (name === 'board' && input.action === 'send') invalidateSessionListCache()
    return Response.json({ data })
  } catch (error) {
    return Response.json({ error: String(error) }, { status: 400 })
  }
}

// Read-only tail. POST initializes the owning runtime and supplies the snapshot.
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams,
    session = q.get('session'),
    id = q.get('id')
  if (!session || !id || !getLiveRpcSession(session)) return new Response(null, { status: 404 })
  let after = Number(req.headers.get('last-event-id') || q.get('after') || 0)
  const api = await runtime(),
    encoder = new TextEncoder()
  let timer: ReturnType<typeof setTimeout> | undefined,
    closed = false
  function stop() {
    closed = true
    clearTimeout(timer)
  }
  req.signal.addEventListener('abort', stop, { once: true })
  return new Response(
    new ReadableStream({
      start(controller) {
        async function poll() {
          if (closed) return
          try {
            const rows = (await api.dispatch(session!, 'board', { action: 'events', id, after })) as {
              id: number
            }[]
            if (closed) return
            if (rows.length) {
              after = rows.at(-1)!.id
              controller.enqueue(encoder.encode('id: ' + after + '\ndata: ' + JSON.stringify(rows) + '\n\n'))
            } else controller.enqueue(encoder.encode(': live\n\n'))
            timer = setTimeout(poll, rows.length === 100 ? 20 : 900)
          } catch {
            if (!closed) controller.close()
            stop()
          }
        }
        void poll()
      },
      cancel: stop,
    }),
    {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      },
    },
  )
}
