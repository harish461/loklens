import { getPayload } from 'payload'

import config from '@payload-config'
import { chatFail, chatJson, chatPreflight, readJson, requireReader } from '@/lib/chat/http'
import { ChatError, MESSAGES } from '@/lib/chat/service'
import { chatStatus, recordConsent } from '@/lib/chat/status'

/**
 * POST /api/v1/chat/consent { confirmAdult: true } → ChatStatus (api-contract §10). Records once that the reader
 * confirmed being 18 or older (Google's Gemini API terms do not allow clients likely used by minors).
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: Request): Promise<Response> {
  try {
    const reader = await requireReader(request.headers)
    const body = (await readJson(request)) as { confirmAdult?: unknown } | null
    if (!body || body.confirmAdult !== true) throw new ChatError(400, 'BAD_REQUEST', MESSAGES.consent)
    const payload = await getPayload({ config })
    const doc = await recordConsent(payload, reader)
    return chatJson(200, await chatStatus(payload, { id: reader.id, doc }))
  } catch (err) {
    return chatFail(err)
  }
}

export const OPTIONS = chatPreflight
