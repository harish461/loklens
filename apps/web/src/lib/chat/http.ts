/**
 * HTTP helpers for the AI chat routes (api-contract §10): JSON errors, SSE framing and the shared auth check.
 * Responses are never cached. No CORS headers: the website calls the same origin, and the Expo app is native.
 */
import { currentAppUser } from '@/lib/auth/appUsers'

import { ChatError, MESSAGES, type ChatStreamEvent } from './service'

export const NO_STORE = { 'Cache-Control': 'no-store' } as const

export function chatJson(status: number, body: unknown, extraHeaders: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { ...NO_STORE, ...extraHeaders } })
}

/** ChatError → its status and ApiError body; anything else → a generic 500 (details only in the log). */
export function chatFail(err: unknown): Response {
  if (err instanceof ChatError) {
    const headers: Record<string, string> = err.retryAfterSeconds ? { 'Retry-After': String(err.retryAfterSeconds) } : {}
    return chatJson(err.status, { error: { code: err.code, message: err.message } }, headers)
  }
  console.error('[LokLens AI chat] unexpected error:', err)
  return chatJson(500, { error: { code: 'SERVER_ERROR', message: MESSAGES.server } })
}

export function chatPreflight(): Response {
  return new Response(null, { status: 204, headers: { ...NO_STORE, Allow: 'GET, POST, OPTIONS' } })
}

/** The signed-in reader (app-users, `Authorization: JWT …` or the session cookie), or 401. */
export async function requireReader(headers: Headers): Promise<{ id: number; doc: Record<string, unknown> }> {
  const current = await currentAppUser(headers)
  if (!current) throw new ChatError(401, 'UNAUTHORIZED', MESSAGES.unauthorized)
  return current
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json()
  } catch {
    throw new ChatError(400, 'BAD_REQUEST', MESSAGES.badRequest)
  }
}

/** One Server-Sent Event: `event:` line, one `data:` line of JSON, blank line. */
export function sseFrame(e: ChatStreamEvent): string {
  return `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`
}

export const SSE_HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  // no-transform: Cloudflare must not compress (and so buffer) the stream. Phase 0: Hostinger streams it as is.
  'Cache-Control': 'no-cache, no-store, no-transform',
  'X-Accel-Buffering': 'no',
} as const

/** Turns the answer generator into a streamed body; closing the connection stops the generator (and the model). */
export function sseStream(events: AsyncGenerator<ChatStreamEvent>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await events.next()
        if (done) controller.close()
        else controller.enqueue(encoder.encode(sseFrame(value)))
      } catch (err) {
        console.error('[LokLens AI chat] stream failed:', err)
        controller.enqueue(encoder.encode(sseFrame({ event: 'error', data: { code: 'SERVER_ERROR', message: MESSAGES.server } })))
        controller.close()
      }
    },
    async cancel() {
      await events.return(undefined)
    },
  })
}
