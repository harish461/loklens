/**
 * Google Gemini for the AI Video Studio (server only: imported by the route handler, never by client code).
 * A Google AI Studio key (`GEMINI_API_KEY`, free tier unless billing is enabled on its project) is read here and
 * never leaves the server. Plain fetch, no SDK. The model is `GEMINI_MODEL`, or else the newest stable "flash"
 * model the key may call, picked from the model list (names change faster than this code).
 * Note: on the free tier Google may use what is sent to improve its products.
 */
import { PLAN_SCHEMA, PLAN_SYSTEM, planUserText, TRANSCRIBE_SCHEMA, TRANSCRIBE_SYSTEM } from './prompts'
import type { CaptionSegment, CategoryOption } from './types'

const API = 'https://generativelanguage.googleapis.com'
/** Hostinger ends a request after 120 s and Cloudflare after ~100 s: each AI call must finish well before. */
const CALL_TIMEOUT_MS = 80_000
/** Larger audio goes through the Files API instead of inline (the inline request limit is 20 MB, base64-encoded). */
const INLINE_MAX_BYTES = 13 * 1024 * 1024

export type AiErrorCode = 'not_configured' | 'quota' | 'refused' | 'bad_output' | 'upstream' | 'timeout' | 'bad_request'

export class AiError extends Error {
  constructor(
    message: string,
    readonly code: AiErrorCode,
    readonly status: number,
  ) {
    super(message)
  }
}

export function geminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim())
}

function apiKey(): string {
  const key = process.env.GEMINI_API_KEY?.trim()
  if (!key) throw new AiError('The AI is not connected (GEMINI_API_KEY is not set on the server).', 'not_configured', 503)
  return key
}

/** Maps an HTTP failure from Google to a short message for the editor. Never includes the key or raw bodies. */
function httpError(status: number, body: string): AiError {
  if (status === 429) return new AiError('The free Gemini limit is used up for now. Wait a minute, then try again.', 'quota', 429)
  if (status === 400 && /API key not valid|API_KEY_INVALID/i.test(body)) {
    return new AiError('The Gemini key is not valid. Check GEMINI_API_KEY on the server.', 'not_configured', 503)
  }
  if (status === 401 || status === 403) return new AiError('The Gemini key is not allowed to do this.', 'not_configured', 503)
  if (status === 404) return new AiError('The Gemini model is not available to this key.', 'upstream', 502)
  if (status === 413) return new AiError('The audio is too large for Gemini.', 'bad_request', 413)
  if (status >= 500) return new AiError('Gemini is busy right now. Try again in a minute.', 'upstream', 502)
  return new AiError(`Gemini rejected the request (HTTP ${status}).`, 'upstream', 502)
}

async function call(url: string, init: RequestInit, timeoutMs = CALL_TIMEOUT_MS): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
  } catch (err) {
    if ((err as Error)?.name === 'TimeoutError') throw new AiError('Gemini took too long. Try again; a shorter video is faster.', 'timeout', 504)
    throw new AiError('Gemini could not be reached.', 'upstream', 502)
  }
}

let picked: { model: string; at: number } | null = null

/** The model to use: GEMINI_MODEL, else the newest stable flash model on the key's list (cached for 6 hours). */
export async function pickModel(key = apiKey()): Promise<string> {
  const fromEnv = process.env.GEMINI_MODEL?.trim()
  if (fromEnv) return fromEnv
  if (picked && Date.now() - picked.at < 6 * 3600_000) return picked.model
  const res = await call(`${API}/v1beta/models?pageSize=200`, { headers: { 'x-goog-api-key': key } }, 15_000)
  if (!res.ok) throw httpError(res.status, await res.text().catch(() => ''))
  const list = (await res.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] }
  const names = (list.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''))
    .filter((n) => /^gemini-/.test(n) && /flash/.test(n) && !/(image|tts|live|audio|embed|thinking-exp|lite|robotics|computer)/.test(n))
  const stable = names.filter((n) => !/(preview|exp|latest)/.test(n))
  const pool = stable.length ? stable : names
  const version = (n: string) => Number(/gemini-(\d+(?:\.\d+)?)/.exec(n)?.[1] ?? 0)
  pool.sort((a, b) => version(b) - version(a) || a.length - b.length)
  if (!pool.length) throw new AiError('No suitable Gemini model is available to this key. Set GEMINI_MODEL.', 'upstream', 502)
  picked = { model: pool[0], at: Date.now() }
  return pool[0]
}

/** Least thinking each model family allows: faster answers, and transcripts don't need reasoning. */
function thinkingFor(model: string): Record<string, unknown> | undefined {
  if (/gemini-2\.5-flash/.test(model)) return { thinkingBudget: 0 }
  if (/gemini-[3-9]/.test(model)) return { thinkingLevel: 'low' }
  return undefined
}

type Part = { text: string } | { inline_data: { mime_type: string; data: string } } | { file_data: { mime_type: string; file_uri: string } }

interface GenerateResult {
  json: unknown
  model: string
}

async function generateJson(opts: {
  key: string
  model: string
  system: string
  parts: Part[]
  schema: unknown
  maxOutputTokens: number
  temperature: number
}): Promise<GenerateResult> {
  const body = (thinking: Record<string, unknown> | undefined) => ({
    systemInstruction: { parts: [{ text: opts.system }] },
    contents: [{ role: 'user', parts: opts.parts }],
    generationConfig: {
      temperature: opts.temperature,
      maxOutputTokens: opts.maxOutputTokens,
      responseMimeType: 'application/json',
      responseSchema: opts.schema,
      ...(thinking ? { thinkingConfig: thinking } : {}),
    },
  })
  const url = `${API}/v1beta/models/${encodeURIComponent(opts.model)}:generateContent`
  const post = (thinking: Record<string, unknown> | undefined) =>
    call(url, { method: 'POST', headers: { 'x-goog-api-key': opts.key, 'Content-Type': 'application/json' }, body: JSON.stringify(body(thinking)) })

  const thinking = thinkingFor(opts.model)
  let res = await post(thinking)
  // A model that does not know the thinking setting answers 400: try once more without it.
  if (res.status === 400 && thinking) {
    const text = await res.text().catch(() => '')
    if (/thinking/i.test(text)) res = await post(undefined)
    else throw httpError(400, text)
  }
  if (res.status === 404) picked = null
  if (!res.ok) throw httpError(res.status, await res.text().catch(() => ''))

  const data = (await res.json()) as {
    candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[]
    promptFeedback?: { blockReason?: string }
    modelVersion?: string
  }
  if (data.promptFeedback?.blockReason) throw new AiError('Gemini refused to work on this video (safety filter).', 'refused', 422)
  const cand = data.candidates?.[0]
  const reason = cand?.finishReason ?? 'NONE'
  if (reason === 'MAX_TOKENS') throw new AiError('The AI answer was cut off. The video may be too long.', 'bad_output', 502)
  if (reason !== 'STOP') throw new AiError(`Gemini did not finish (${reason.toLowerCase()}).`, reason === 'SAFETY' || reason === 'PROHIBITED_CONTENT' ? 'refused' : 'bad_output', 502)
  const text = (cand?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('')
  return { json: parseJson(text), model: data.modelVersion || opts.model }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    const a = text.indexOf('{')
    const b = text.lastIndexOf('}')
    if (a >= 0 && b > a) {
      try {
        return JSON.parse(text.slice(a, b + 1))
      } catch {
        /* fall through */
      }
    }
    throw new AiError('The AI answer could not be read. Try again.', 'bad_output', 502)
  }
}

/** Files API upload (resumable, single request). Returns the file's name and URI. */
async function uploadFile(key: string, bytes: Uint8Array, mimeType: string, displayName: string): Promise<{ name: string; uri: string }> {
  const start = await call(`${API}/upload/v1beta/files`, {
    method: 'POST',
    headers: {
      'x-goog-api-key': key,
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(bytes.byteLength),
      'X-Goog-Upload-Header-Content-Type': mimeType,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ file: { display_name: displayName } }),
  })
  const uploadUrl = start.headers.get('x-goog-upload-url')
  if (!start.ok || !uploadUrl) throw httpError(start.status || 502, await start.text().catch(() => ''))
  const done = await call(uploadUrl, {
    method: 'POST',
    headers: { 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' },
    body: bytes as unknown as BodyInit,
  })
  if (!done.ok) throw httpError(done.status, await done.text().catch(() => ''))
  let file = ((await done.json()) as { file?: { name: string; uri: string; state?: string } }).file
  if (!file?.name || !file.uri) throw new AiError('Gemini did not accept the audio.', 'upstream', 502)
  // Audio is usually ready at once; wait a little if Google is still processing it.
  for (let i = 0; i < 12 && file.state === 'PROCESSING'; i++) {
    await new Promise((r) => setTimeout(r, 1500))
    const res = await call(`${API}/v1beta/${file.name}`, { headers: { 'x-goog-api-key': key } }, 10_000)
    if (!res.ok) break
    file = (await res.json()) as { name: string; uri: string; state?: string }
  }
  if (file.state === 'FAILED') throw new AiError('Gemini could not read the audio.', 'upstream', 502)
  return { name: file.name, uri: file.uri }
}

async function deleteFile(key: string, name: string): Promise<void> {
  await call(`${API}/v1beta/${name}`, { method: 'DELETE', headers: { 'x-goog-api-key': key } }, 10_000).catch(() => undefined)
}

/** Hindi transcript with caption-sized phrases. `wav` is 16 kHz mono PCM made in the browser. */
export async function transcribe(wav: Uint8Array): Promise<GenerateResult> {
  const key = apiKey()
  const model = await pickModel(key)
  let uploaded: { name: string; uri: string } | null = null
  try {
    let audio: Part
    if (wav.byteLength <= INLINE_MAX_BYTES) {
      audio = { inline_data: { mime_type: 'audio/wav', data: Buffer.from(wav).toString('base64') } }
    } else {
      uploaded = await uploadFile(key, wav, 'audio/wav', 'loklens-video-studio-audio')
      audio = { file_data: { mime_type: 'audio/wav', file_uri: uploaded.uri } }
    }
    return await generateJson({
      key,
      model,
      system: TRANSCRIBE_SYSTEM,
      parts: [{ text: 'Transcribe this news report.' }, audio],
      schema: TRANSCRIBE_SCHEMA,
      maxOutputTokens: 32_768,
      temperature: 0,
    })
  } finally {
    // Don't leave the newsroom's audio on Google's side longer than needed (files expire after 48 h anyway).
    if (uploaded) await deleteFile(key, uploaded.name)
  }
}

/** The story plan: texts, edit choices and article, from the transcript and a few still frames. */
export async function writePlan(input: {
  durationSec: number
  reporterName: string
  categories: Pick<CategoryOption, 'slug' | 'name'>[]
  frameTimes: number[]
  captions: CaptionSegment[]
  frames: { mimeType: string; bytes: Uint8Array }[]
}): Promise<GenerateResult> {
  const key = apiKey()
  const model = await pickModel(key)
  const parts: Part[] = [
    { text: planUserText(input) },
    ...input.frames.map((f) => ({ inline_data: { mime_type: f.mimeType, data: Buffer.from(f.bytes).toString('base64') } })),
  ]
  return generateJson({ key, model, system: PLAN_SYSTEM, parts, schema: PLAN_SCHEMA, maxOutputTokens: 16_384, temperature: 0.3 })
}
