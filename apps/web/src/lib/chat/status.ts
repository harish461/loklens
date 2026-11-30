/** `ChatStatus` for GET /api/v1/chat/status and POST /api/v1/chat/consent (api-contract §10). */
import type { Payload } from 'payload'

import { getChatSettings, questionsToday } from './limits'
import { chatEnabled, type ChatStatus } from './service'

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
