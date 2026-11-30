import { getPayload } from 'payload'

import config from '@payload-config'
import { SSE_HEADERS, chatFail, chatJson, chatPreflight, readJson, requireReader, sseStream } from '@/lib/chat/http'
import { collectAnswer, parseChatRequest, prepareChat } from '@/lib/chat/service'

/**
 * POST /api/v1/chat (api-contract §10): a signed-in reader who confirmed 18+ asks a question; the answer streams
 * as Server-Sent Events (`meta`, `delta`…, `done` | `error`). `?stream=0` returns one JSON body instead.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: Request): Promise<Response> {
  try {
    const reader = await requireReader(request.headers)
    const body = parseChatRequest(await readJson(request))
    const payload = await getPayload({ config })
    const prepared = await prepareChat({ payload, appUser: reader, request: body, signal: request.signal })

    if (new URL(request.url).searchParams.get('stream') === '0') {
      const result = await collectAnswer(prepared)
      if (!result.ok) return chatJson(503, { error: { code: result.code, message: result.message } })
      return chatJson(200, result.body)
    }
    return new Response(sseStream(prepared.events), { status: 200, headers: SSE_HEADERS })
  } catch (err) {
    return chatFail(err)
  }
}

export const OPTIONS = chatPreflight
