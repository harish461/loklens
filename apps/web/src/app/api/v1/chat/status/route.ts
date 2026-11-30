import { getPayload } from 'payload'

import config from '@payload-config'
import { chatFail, chatJson, chatPreflight, requireReader } from '@/lib/chat/http'
import { chatStatus } from '@/lib/chat/status'

/** GET /api/v1/chat/status → ChatStatus for the signed-in reader (api-contract §10). */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: Request): Promise<Response> {
  try {
    const reader = await requireReader(request.headers)
    const payload = await getPayload({ config })
    return chatJson(200, await chatStatus(payload, reader))
  } catch (err) {
    return chatFail(err)
  }
}

export const OPTIONS = chatPreflight
