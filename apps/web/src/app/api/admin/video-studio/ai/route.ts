import { NextResponse } from 'next/server'
import { getPayload } from 'payload'

import config from '@payload-config'

import { isEditorOrAdmin, type MaybeUser } from '@/access'
import { AI_LIMITS, studioMaxMinutes } from '@/lib/video-studio/config'
import { AiError, geminiConfigured, transcribe, writePlan } from '@/lib/video-studio/gemini'
import { sanitizePlan, sanitizeTranscript } from '@/lib/video-studio/plan'

/**
 * AI step of the AI Video Studio (internal; api-contract.md §9a). Signed-in, active editors and admins only.
 * multipart/form-data, field `step`:
 *   transcribe  audio (audio/wav, 16 kHz mono), durationSec   → { ok, transcript: { segments, model } }
 *   plan        context (JSON: durationSec, reporterName, captions, frameTimes), frames[] (JPEG) → { ok, plan }
 * Each step is one Gemini call kept under ~80 s (Hostinger stops requests at 120 s). Nothing is stored here:
 * the browser keeps the result and later hands it to YouTube Studio and the article review queue.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const NO_STORE = { 'Cache-Control': 'no-store' }
const reply = (status: number, body: Record<string, unknown>) => NextResponse.json(body, { status, headers: NO_STORE })
const fail = (status: number, code: string, error: string) => reply(status, { ok: false, code, error })

function isWav(bytes: Uint8Array): boolean {
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  return bytes.byteLength > 44 && tag(0) === 'RIFF' && tag(8) === 'WAVE'
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes.byteLength > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
}

export async function POST(request: Request) {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: request.headers }).catch(() => ({ user: null }))
  const u = user as (MaybeUser & { isActive?: boolean | null }) | null
  if (!u) return fail(401, 'unauthorized', 'Your session has ended. Please sign in again.')
  if (!isEditorOrAdmin(u) || u.isActive === false) return fail(403, 'forbidden', 'Only editors and admins can use the AI Video Studio.')
  if (!geminiConfigured()) return fail(503, 'not_configured', 'The AI is not connected yet (GEMINI_API_KEY is not set on the server).')

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return fail(400, 'bad_request', 'The request could not be read.')
  }
  const maxSec = studioMaxMinutes() * 60
  const started = Date.now()

  try {
    const step = form.get('step')
    if (step === 'transcribe') {
      const durationSec = Number(form.get('durationSec'))
      if (!(durationSec > 0) || durationSec > maxSec + 5) return fail(400, 'bad_request', `Videos can be at most ${studioMaxMinutes()} minutes long.`)
      const audio = form.get('audio')
      if (!(audio instanceof Blob)) return fail(400, 'bad_request', 'The audio is missing.')
      const maxBytes = Math.ceil((durationSec / 60 + 0.5) * AI_LIMITS.wavBytesPerMinute) + 1024
      if (audio.size > maxBytes) return fail(413, 'bad_request', 'The audio is larger than expected for this video.')
      const bytes = new Uint8Array(await audio.arrayBuffer())
      if (!isWav(bytes)) return fail(400, 'bad_request', 'The audio must be a WAV file.')
      const result = await transcribe(bytes)
      const segments = sanitizeTranscript(result.json, durationSec)
      console.info('[video-studio] transcribe', { model: result.model, seconds: Math.round((Date.now() - started) / 1000), segments: segments.length })
      return reply(200, { ok: true, transcript: { segments, model: result.model } })
    }

    if (step === 'plan') {
      let ctx: Record<string, unknown>
      try {
        ctx = JSON.parse(String(form.get('context') ?? '')) as Record<string, unknown>
      } catch {
        return fail(400, 'bad_request', 'The request could not be read.')
      }
      const durationSec = Number(ctx.durationSec)
      if (!(durationSec > 0) || durationSec > maxSec + 5) return fail(400, 'bad_request', `Videos can be at most ${studioMaxMinutes()} minutes long.`)
      const reporterName = typeof ctx.reporterName === 'string' ? ctx.reporterName.trim().slice(0, 60) : ''
      const captions = sanitizeTranscript({ segments: Array.isArray(ctx.captions) ? ctx.captions.slice(0, AI_LIMITS.maxCaptions) : [] }, durationSec)
      const frameTimes = (Array.isArray(ctx.frameTimes) ? ctx.frameTimes : [])
        .slice(0, AI_LIMITS.maxFrames)
        .map(Number)
        .filter((t) => Number.isFinite(t) && t >= 0 && t <= durationSec)
      const frames: { mimeType: string; bytes: Uint8Array }[] = []
      for (const f of form.getAll('frames').slice(0, AI_LIMITS.maxFrames)) {
        if (!(f instanceof Blob) || f.size > AI_LIMITS.maxFrameBytes) continue
        const bytes = new Uint8Array(await f.arrayBuffer())
        if (isJpeg(bytes)) frames.push({ mimeType: 'image/jpeg', bytes })
      }
      const cats = await payload.find({ collection: 'categories', depth: 0, limit: 100, pagination: false, overrideAccess: true })
      const categories = cats.docs
        .map((c) => ({ slug: String((c as { slug?: unknown }).slug ?? ''), name: String((c as { name?: unknown }).name ?? '') }))
        .filter((c) => c.slug)
      const result = await writePlan({ durationSec, reporterName, categories, frameTimes: frameTimes.slice(0, frames.length), captions, frames })
      const plan = sanitizePlan(result.json, { durationSec, captions, categories, reporterName, frameTimes, model: result.model })
      console.info('[video-studio] plan', { model: result.model, seconds: Math.round((Date.now() - started) / 1000) })
      return reply(200, { ok: true, plan })
    }

    return fail(400, 'bad_request', 'Unknown step.')
  } catch (err) {
    if (err instanceof AiError) {
      console.warn('[video-studio] ai error', { code: err.code, status: err.status })
      return fail(err.status, err.code, err.message)
    }
    console.error('[video-studio] ai failure', err)
    return fail(500, 'error', 'Something went wrong. Please try again.')
  }
}
