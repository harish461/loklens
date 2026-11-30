import { timingSafeEqual } from 'node:crypto'

/**
 * TEMPORARY Phase 0 probe for the AI chatbot plan (tools/chat-spike/05-stream-probe.mjs). Remove after the test.
 *
 * Answers one question: does a streamed response reach the client in pieces through Hostinger and Cloudflare,
 * or is it buffered until the end? It sends `count` small events `intervalMs` apart. No AI call, no database.
 *
 *   POST /api/chat-probe?count=10&intervalMs=500&format=sse|ndjson
 *   header x-probe-secret: <CHAT_PROBE_SECRET>
 *
 * Off unless CHAT_PROBE_SECRET is set on the site: then it is a 404 like any unknown path. Not part of the public
 * v1 API, never cached. Hard cap of 60 s total, well below Hostinger's 120 s and Cloudflare's ~100 s.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const MAX_TOTAL_MS = 60_000

function secretMatches(given: string | null): boolean {
  const expected = process.env.CHAT_PROBE_SECRET
  if (!expected || !given) return false
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

function intParam(value: string | null, fallback: number, min: number, max: number): number {
  const n = Number(value)
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : fallback
}

export async function POST(req: Request): Promise<Response> {
  if (!process.env.CHAT_PROBE_SECRET || !secretMatches(req.headers.get('x-probe-secret'))) {
    return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } })
  }
  const params = new URL(req.url).searchParams
  const intervalMs = intParam(params.get('intervalMs'), 500, 50, 5_000)
  const count = Math.min(intParam(params.get('count'), 10, 1, 200), Math.floor(MAX_TOTAL_MS / intervalMs))
  const ndjson = params.get('format') === 'ndjson'

  const encoder = new TextEncoder()
  const frame = (event: string, data: unknown) =>
    encoder.encode(ndjson ? `${JSON.stringify({ event, ...((data as object) ?? {}) })}\n` : `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  const started = Date.now()
  let timer: ReturnType<typeof setInterval> | undefined

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      // A first event at once shows the time to first byte separately from the interval.
      controller.enqueue(frame('meta', { count, intervalMs, format: ndjson ? 'ndjson' : 'sse' }))
      let sent = 0
      timer = setInterval(() => {
        sent += 1
        controller.enqueue(frame('delta', { n: sent, text: `टुकड़ा ${sent} `, atMs: Date.now() - started }))
        if (sent >= count) {
          clearInterval(timer)
          controller.enqueue(frame('done', { totalMs: Date.now() - started }))
          controller.close()
        }
      }, intervalMs)
      req.signal.addEventListener('abort', () => {
        clearInterval(timer)
        try {
          controller.close()
        } catch {
          // already closed
        }
      })
    },
    cancel() {
      clearInterval(timer)
    },
  })

  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': ndjson ? 'application/x-ndjson; charset=utf-8' : 'text/event-stream; charset=utf-8',
      // no-transform: Cloudflare must not compress (and so buffer) the body.
      'Cache-Control': 'no-cache, no-store, no-transform',
      'X-Accel-Buffering': 'no',
      'X-Robots-Tag': 'noindex',
    },
  })
}
