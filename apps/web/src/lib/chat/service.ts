/**
 * AI news chat service (api-contract §10). Provider-neutral: it only uses ChatProvider / EmbeddingProvider.
 *
 * `prepareChat` does everything that can fail before any byte is sent (switches, consent, limits, embedding,
 * retrieval), so those failures become normal HTTP errors. It returns a generator that streams the answer:
 * `meta` (language + sources) → `delta`* → `done`, or `error` if the model fails mid-answer. Nothing is stored
 * except one `ai-usage` row per question (no question or answer text). No database connection is held while
 * the answer streams.
 */
import type { Payload } from 'payload'

import { AiError, getChatProvider, getEmbeddingProvider, isAiConfigured, type ChatMessage, type ChatProvider, type EmbeddingProvider } from '@/lib/ai'
import { listArticleCardsByIds } from '@/lib/data/read'
import type { ArticleCard, Image } from '@/lib/data/types'
import { absoluteUrl } from '@/lib/data/urls'

import { detectLanguage, type ChatLanguage } from './language'
import { countQuestion, getChatSettings, secondsUntilIndiaMidnight, siteUsageToday, uncountDay, type ChatSettings } from './limits'
import { NOT_FOUND_TEXT, SYSTEM_PROMPT, buildUserTurn, type PromptSource, type TurnContext } from './prompt'
import { groupByArticle, recentChunks, retrieveChunks, type RetrievedChunk } from './retrieve'
import { detectTimeWindow, indiaDate, periodLabel } from './time'

// ---- contract shapes ----------------------------------------------------------------------------------

export type ChatErrorCode = 'BAD_REQUEST' | 'UNAUTHORIZED' | 'CONSENT_REQUIRED' | 'TOO_MANY_REQUESTS' | 'AI_UNAVAILABLE' | 'SERVER_ERROR'
export type ChatFinishReason = 'stop' | 'length' | 'not_found' | 'blocked'

export interface ChatTurn {
  role: 'user' | 'assistant'
  text: string
}

export interface ChatRequestBody {
  message: string
  history: ChatTurn[]
  articleId?: number
}

export interface ChatSource {
  n: number
  id: number
  title: string
  url: string
  publishedAt: string
  image: Image | null
}

export type ChatStreamEvent =
  | { event: 'meta'; data: { language: ChatLanguage; sources: ChatSource[] } }
  | { event: 'delta'; data: { text: string } }
  | { event: 'done'; data: { finishReason: ChatFinishReason; remainingToday: number } }
  | { event: 'error'; data: { code: ChatErrorCode; message: string } }

export class ChatError extends Error {
  constructor(
    readonly status: number,
    readonly code: ChatErrorCode,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message)
    this.name = 'ChatError'
  }
}

export const MESSAGES = {
  badRequest: 'कृपया 1 से 500 अक्षरों का सवाल लिखें।',
  unauthorized: 'AI चैट के लिए कृपया साइन इन करें।',
  consent: 'AI चैट इस्तेमाल करने के लिए पुष्टि करें कि आपकी उम्र 18 वर्ष या उससे अधिक है।',
  perMinute: 'आप बहुत जल्दी-जल्दी सवाल पूछ रहे हैं। एक मिनट बाद फिर कोशिश करें।',
  perDay: 'आज के सवालों की सीमा पूरी हो गई। कल फिर कोशिश करें।',
  off: 'AI चैट अभी उपलब्ध नहीं है।',
  busy: 'अभी बहुत लोग सवाल पूछ रहे हैं। थोड़ी देर बाद कोशिश करें।',
  aiDown: 'AI सेवा से अभी जवाब नहीं मिल पा रहा है। थोड़ी देर बाद कोशिश करें।',
  server: 'कुछ गड़बड़ हो गई। कृपया फिर कोशिश करें।',
} as const

// ---- limits of a single request -------------------------------------------------------------------------

export const LIMITS = {
  messageChars: 500,
  historyTurns: 4,
  historyChars: 1000,
  maxOutputTokens: 600,
  answerTimeoutMs: 45_000,
  maxConcurrent: 4,
} as const

/** Validates and normalises the request body (api-contract §10 ChatRequest). Throws ChatError 400. */
export function parseChatRequest(body: unknown): ChatRequestBody {
  const b = (body && typeof body === 'object' && !Array.isArray(body) ? body : {}) as Record<string, unknown>
  const message = typeof b.message === 'string' ? b.message.normalize('NFC').trim() : ''
  if (!message || message.length > LIMITS.messageChars) throw new ChatError(400, 'BAD_REQUEST', MESSAGES.badRequest)

  let history: ChatTurn[] = []
  if (b.history !== undefined) {
    if (!Array.isArray(b.history) || b.history.length > LIMITS.historyTurns) throw new ChatError(400, 'BAD_REQUEST', MESSAGES.badRequest)
    history = b.history.map((t) => {
      const turn = (t ?? {}) as Record<string, unknown>
      const text = typeof turn.text === 'string' ? turn.text.normalize('NFC').trim() : ''
      if ((turn.role !== 'user' && turn.role !== 'assistant') || !text || text.length > LIMITS.historyChars) {
        throw new ChatError(400, 'BAD_REQUEST', MESSAGES.badRequest)
      }
      return { role: turn.role, text }
    })
  }

  let articleId: number | undefined
  if (b.articleId !== undefined && b.articleId !== null) {
    if (!Number.isInteger(b.articleId) || (b.articleId as number) <= 0) throw new ChatError(400, 'BAD_REQUEST', MESSAGES.badRequest)
    articleId = b.articleId as number
  }
  return { message, history, articleId }
}

// ---- concurrency ----------------------------------------------------------------------------------------

let running = 0

function takeSlot(): boolean {
  if (running >= LIMITS.maxConcurrent) return false
  running += 1
  return true
}

function releaseSlot(): void {
  running = Math.max(0, running - 1)
}

/** Tests only. */
export function resetChatSlots(): void {
  running = 0
}

// ---- helpers --------------------------------------------------------------------------------------------

export function toChatSource(card: ArticleCard, n: number): ChatSource {
  return { n, id: card.id, title: card.title, url: absoluteUrl(card.url), publishedAt: card.publishedAt, image: card.image ?? null }
}

function contractFinish(reason: string): ChatFinishReason {
  if (reason === 'length') return 'length'
  if (reason === 'blocked') return 'blocked'
  return 'stop'
}

async function logChat(
  payload: Payload,
  row: { appUserId: number; outcome: 'ok' | 'not_found' | 'blocked' | 'error' | 'aborted' | 'rate_limited'; provider: string; model: string; inputTokens?: number; outputTokens?: number; thoughtTokens?: number; latencyMs: number; sourceCount: number; errorCode?: string },
): Promise<void> {
  try {
    await payload.create({
      collection: 'ai-usage',
      data: {
        feature: 'chat',
        outcome: row.outcome,
        provider: row.provider,
        model: row.model,
        inputTokens: row.inputTokens ?? 0,
        outputTokens: row.outputTokens ?? 0,
        thoughtTokens: row.thoughtTokens ?? 0,
        latencyMs: row.latencyMs,
        sourceCount: row.sourceCount,
        appUser: row.appUserId,
        errorCode: row.errorCode,
      },
      overrideAccess: true,
    })
  } catch (err) {
    payload.logger.warn({ err }, '[ai] could not write the chat ai-usage row')
  }
}

// ---- status ---------------------------------------------------------------------------------------------

export interface ChatStatus {
  enabled: boolean
  consented: boolean
  remainingToday: number
}

export function chatEnabled(settings: ChatSettings): boolean {
  return settings.enabled && isAiConfigured()
}

// ---- prepare + stream -----------------------------------------------------------------------------------

export interface PreparedChat {
  language: ChatLanguage
  sources: ChatSource[]
  remainingToday: number
  /** Streams the answer; must be iterated exactly once (it releases the concurrency slot when done). */
  events: AsyncGenerator<ChatStreamEvent>
}

export interface PrepareInput {
  payload: Payload
  appUser: { id: number; doc: Record<string, unknown> }
  request: ChatRequestBody
  /** The client's connection: closing it cancels the answer. */
  signal?: AbortSignal
  /** Tests inject providers; production uses the registry. */
  providers?: { chat: ChatProvider; embeddings: EmbeddingProvider }
}

export async function prepareChat(input: PrepareInput): Promise<PreparedChat> {
  const { payload, appUser, request } = input
  const settings = await getChatSettings(payload)
  // The admin switch always applies; the "key configured" check is skipped only when tests inject providers.
  if (!settings.enabled || (!input.providers && !isAiConfigured())) throw new ChatError(503, 'AI_UNAVAILABLE', MESSAGES.off)
  if (!appUser.doc.aiChatConsentAt) throw new ChatError(403, 'CONSENT_REQUIRED', MESSAGES.consent)

  const site = await siteUsageToday(payload)
  if (site.questions >= settings.questionsPerDay || site.tokens >= settings.tokensPerDay) {
    throw new ChatError(503, 'AI_UNAVAILABLE', MESSAGES.off, secondsUntilIndiaMidnight())
  }

  const counts = await countQuestion(payload, appUser.id)
  if (counts.minute > settings.questionsPerReaderPerMinute) {
    await uncountDay(payload, appUser.id) // a refused question does not use up the daily allowance
    throw new ChatError(429, 'TOO_MANY_REQUESTS', MESSAGES.perMinute, 60)
  }
  if (counts.day > settings.questionsPerReaderPerDay) {
    throw new ChatError(429, 'TOO_MANY_REQUESTS', MESSAGES.perDay, secondsUntilIndiaMidnight())
  }
  const remainingToday = Math.max(0, settings.questionsPerReaderPerDay - counts.day)

  if (!takeSlot()) throw new ChatError(503, 'AI_UNAVAILABLE', MESSAGES.busy, 10)
  let handedOver = false
  try {
    const chat = input.providers?.chat ?? getChatProvider()
    const embeddings = input.providers?.embeddings ?? getEmbeddingProvider()
    const language = detectLanguage(request.message)
    const started = Date.now()

    const now = new Date()
    const time = detectTimeWindow(request.message, now)
    const context: TurnContext = { today: indiaDate(now) }

    const embedQuestion = async (): Promise<number[]> => {
      try {
        return (await embeddings.embedQuery(request.message, input.signal)).vectors[0]
      } catch (err) {
        const code = err instanceof AiError ? err.code : 'error'
        await logChat(payload, { appUserId: appUser.id, outcome: code === 'rate_limited' ? 'rate_limited' : 'error', provider: chat.id, model: chat.model, latencyMs: Date.now() - started, sourceCount: 0, errorCode: `embed:${code}` })
        throw new ChatError(503, 'AI_UNAVAILABLE', MESSAGES.aiDown, 30)
      }
    }
    const byMeaning = (vector: number[], window?: { from: Date; to: Date }, threshold = settings.similarityThreshold) =>
      retrieveChunks(payload, vector, { threshold, maxChunks: settings.maxSources * 2, articleId: request.articleId, window })

    // Retrieval → numbered sources. Time questions (api-contract §10) choose by date; everything else by meaning.
    let chunks: RetrievedChunk[]
    if (time && !time.hasTopic && !request.articleId) {
      // "kal kya hua", "latest news": the newest articles of the period (no embedding call needed).
      chunks = await recentChunks(payload, { limit: settings.maxSources, window: time })
      if (chunks.length) {
        context.note = `The reader asks about news from ${periodLabel(time)}. The sources are the newest LokLens articles from that period. Give a short overview of the most important ones, newest first, with their dates.`
      } else {
        chunks = await recentChunks(payload, { limit: settings.maxSources })
        context.note = `LokLens has no articles from ${periodLabel(time)}. First say that in one short sentence. Then give a short overview of these newest LokLens articles from earlier dates, newest first, with their dates.`
      }
    } else if (time) {
      // "kal Dehradun mein kya hua": by meaning within the period. Only a slightly lower bar: Phase 0 measured
      // off-topic questions up to 0.66, so going lower lets unrelated recent articles in.
      const vector = await embedQuestion()
      chunks = await byMeaning(vector, time, Math.max(0.6, settings.similarityThreshold - 0.05))
      if (chunks.length) {
        context.note = `The reader asks about ${periodLabel(time)}. The sources are LokLens articles from that period that match the question.`
      } else {
        chunks = await byMeaning(vector)
        if (chunks.length) {
          context.note = `LokLens has no matching articles from ${periodLabel(time)}. First say that in one short sentence. Then answer from these closest matches from other dates and give their dates.`
        }
      }
    } else {
      chunks = await byMeaning(await embedQuestion())
    }
    const groups = groupByArticle(chunks).slice(0, settings.maxSources)
    const cards = await listArticleCardsByIds(groups.map((g) => g.articleId))
    const cardById = new Map(cards.map((c) => [c.id, c]))
    const usable = groups.filter((g) => cardById.has(g.articleId))
    const sources = usable.map((g, i) => toChatSource(cardById.get(g.articleId)!, i + 1))
    const promptSources: PromptSource[] = usable.map((g, i) => ({
      n: i + 1,
      title: cardById.get(g.articleId)!.title,
      publishedAt: cardById.get(g.articleId)!.publishedAt,
      text: g.text,
    }))

    const events = streamAnswer({ payload, appUserId: appUser.id, chat, request, language, sources, promptSources, context, remainingToday, started, signal: input.signal })
    handedOver = true
    return { language, sources, remainingToday, events }
  } finally {
    if (!handedOver) releaseSlot()
  }
}

interface StreamInput {
  payload: Payload
  appUserId: number
  chat: ChatProvider
  request: ChatRequestBody
  language: ChatLanguage
  sources: ChatSource[]
  promptSources: PromptSource[]
  context: TurnContext
  remainingToday: number
  started: number
  signal?: AbortSignal
}

async function* streamAnswer(s: StreamInput): AsyncGenerator<ChatStreamEvent> {
  let outcome: 'ok' | 'not_found' | 'blocked' | 'error' | 'aborted' | 'rate_limited' = 'ok'
  let usage = { inputTokens: 0, outputTokens: 0, thoughtTokens: 0 }
  let model = s.chat.model
  let errorCode: string | undefined
  try {
    // Nothing relevant: fixed "not found" text, no model call (Phase 0: off-topic questions score ≤ 0.66).
    if (s.sources.length === 0) {
      outcome = 'not_found'
      yield { event: 'meta', data: { language: s.language, sources: [] } }
      yield { event: 'delta', data: { text: NOT_FOUND_TEXT[s.language] } }
      yield { event: 'done', data: { finishReason: 'not_found', remainingToday: s.remainingToday } }
      return
    }

    yield { event: 'meta', data: { language: s.language, sources: s.sources } }
    const timeout = AbortSignal.timeout(LIMITS.answerTimeoutMs)
    const signal = s.signal ? AbortSignal.any([s.signal, timeout]) : timeout
    const messages: ChatMessage[] = [
      ...s.request.history.map((t) => ({ role: t.role, text: t.text })),
      { role: 'user', text: buildUserTurn(s.request.message, s.language, s.promptSources, s.context) },
    ]
    let finish: ChatFinishReason = 'stop'
    try {
      for await (const e of s.chat.streamChat({ system: SYSTEM_PROMPT, messages, maxOutputTokens: LIMITS.maxOutputTokens, signal })) {
        if (e.type === 'text') yield { event: 'delta', data: { text: e.text } }
        else {
          finish = contractFinish(e.finishReason)
          usage = { inputTokens: e.usage.inputTokens, outputTokens: e.usage.outputTokens, thoughtTokens: e.usage.thoughtTokens }
          model = e.model
        }
      }
    } catch (err) {
      const code = err instanceof AiError ? err.code : 'error'
      outcome = code === 'aborted' ? 'aborted' : code === 'rate_limited' ? 'rate_limited' : 'error'
      errorCode = code
      if (outcome !== 'aborted' || !s.signal?.aborted) {
        yield { event: 'error', data: { code: 'AI_UNAVAILABLE', message: MESSAGES.aiDown } }
      }
      return
    }
    if (finish === 'blocked') outcome = 'blocked'
    yield { event: 'done', data: { finishReason: finish, remainingToday: s.remainingToday } }
  } finally {
    releaseSlot()
    await logChat(s.payload, {
      appUserId: s.appUserId,
      outcome,
      provider: s.chat.id,
      model,
      ...usage,
      latencyMs: Date.now() - s.started,
      sourceCount: s.sources.length,
      errorCode,
    })
  }
}

/** Collects the whole stream into the `?stream=0` JSON body. */
export async function collectAnswer(prepared: PreparedChat): Promise<
  | { ok: true; body: { language: ChatLanguage; sources: ChatSource[]; answer: string; finishReason: ChatFinishReason; remainingToday: number } }
  | { ok: false; code: ChatErrorCode; message: string }
> {
  let answer = ''
  let finishReason: ChatFinishReason = 'stop'
  let remainingToday = prepared.remainingToday
  for await (const e of prepared.events) {
    if (e.event === 'delta') answer += e.data.text
    else if (e.event === 'done') {
      finishReason = e.data.finishReason
      remainingToday = e.data.remainingToday
    } else if (e.event === 'error') return { ok: false, code: e.data.code, message: e.data.message }
  }
  return { ok: true, body: { language: prepared.language, sources: prepared.sources, answer, finishReason, remainingToday } }
}
