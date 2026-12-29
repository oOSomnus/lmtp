import { hasJsonContentType } from '@/lib/request-security'
import { runtime } from '@/lib/lmtp'
import { getLiveRpcSession, startRpcSession } from '@/lib/rpc-manager'
import { resolveSessionPath } from '@/lib/session-reader'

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
    const data = await (await runtime()).dispatch(session, name, input)
    return Response.json({ data })
  } catch (error) {
    return Response.json({ error: String(error) }, { status: 400 })
  }
}
