/** `ChatStatus` for GET /api/v1/chat/status and POST /api/v1/chat/consent (api-contract §10). */
import { getPayload, type Payload } from 'payload'

import config from '@payload-config'
import { isAiConfigured } from '@/lib/ai'

import { getChatSettings, questionsToday } from './limits'
import { chatEnabled, type ChatStatus } from './service'

/**
 * Is the chat available on this site (admin switch on AND a Gemini key here)? Used by the website to show the
 * header link and the /ask page. Dev and production share the switch, so production stays hidden without a key.
 * Never throws: any problem means "not available".
 */
export async function isChatAvailable(): Promise<boolean> {
  if (!isAiConfigured()) return false
  try {
    const payload = await getPayload({ config })
    return chatEnabled(await getChatSettings(payload))
  } catch {
    return false
  }
}

export async function chatStatus(payload: Payload, reader: { id: number; doc: Record<string, unknown> }): Promise<ChatStatus> {
  const settings = await getChatSettings(payload)
  const used = await questionsToday(payload, reader.id)
  return {
    enabled: chatEnabled(settings),
    consented: Boolean(reader.doc.aiChatConsentAt),
    remainingToday: Math.max(0, settings.questionsPerReaderPerDay - used),
  }
}

/** Records the reader's 18+ confirmation once; later calls keep the first date. */
export async function recordConsent(payload: Payload, reader: { id: number; doc: Record<string, unknown> }): Promise<Record<string, unknown>> {
  if (reader.doc.aiChatConsentAt) return reader.doc
  const updated = await payload.update({
    collection: 'app-users',
    id: reader.id,
    data: { aiChatConsentAt: new Date().toISOString() },
    overrideAccess: true,
    depth: 0,
  })
  return updated as unknown as Record<string, unknown>
}
