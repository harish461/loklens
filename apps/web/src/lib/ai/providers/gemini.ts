/**
 * Google Gemini (Developer API, AI Studio key) behind the provider-neutral interfaces in ../types.
 *
 * Server-only: the key is read from GEMINI_API_KEY and never leaves the server. The SDK (`@google/genai`) is imported
 * lazily, so it loads only when chat or embedding actually runs. Uses the stateless `models.generateContentStream`
 * (Phase 0: `interactions.create` stores conversations at Google unless told not to).
 *
 * Phase 0 facts this file relies on (tools/chat-spike/README.md):
 * - gemini-embedding-2 has no task_type; the task goes into the text ("task: search result | query: …").
 * - At most 100 texts per embedContent call; each text counts towards the per-minute quota.
 * - 768-dimension output comes back normalised.
 * - 429 errors carry RetryInfo ("retryDelay":"59s").
 */
import { EMBEDDING_DIMENSIONS, type ThinkingLevel } from '../config'
import { withRetry } from '../retry'
import {
  AiError,
  type ChatEvent,
  type ChatProvider,
  type ChatRequest,
  type EmbeddingDocument,
  type EmbeddingProvider,
  type EmbeddingResult,
  type FinishReason,
  type Usage,
} from '../types'

/** gemini-embedding-2 accepts at most this many texts per call. */
export const GEMINI_EMBED_BATCH = 100

// ---- the small part of the SDK we use (lets tests pass a fake client) ------------------------------

interface GeminiPart { text?: string; thought?: boolean }
interface GeminiChunk {
  text?: string
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[]
  promptFeedback?: { blockReason?: string }
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; totalTokenCount?: number }
  modelVersion?: string
}
export interface GeminiClientLike {
  models: {
    generateContentStream(params: Record<string, unknown>): Promise<AsyncIterable<GeminiChunk>>
    embedContent(params: Record<string, unknown>): Promise<{ embeddings?: { values?: number[] }[] }>
  }
}

export interface GeminiOptions {
  apiKey: string
  model: string
  embeddingModel: string
  thinkingLevel: ThinkingLevel
  /** Tests inject a fake; production creates the real SDK client on first use. */
  client?: GeminiClientLike
}

function assertServer(): void {
  if (typeof window !== 'undefined') throw new AiError('config', 'The AI provider must only run on the server.')
}

async function realClient(apiKey: string): Promise<GeminiClientLike> {
  const { GoogleGenAI } = await import('@google/genai')
  return new GoogleGenAI({ apiKey }) as unknown as GeminiClientLike
}

// ---- mapping -----------------------------------------------------------------------------------------

/** "retryDelay":"59s" (or 1.5s) inside the error text → milliseconds. */
export function retryDelayFrom(message: string): number | undefined {
  const match = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(message)
  return match ? Math.round(Number(match[1]) * 1000) : undefined
}

/** Any SDK or network error → AiError with a safe message (no request content, no key). */
export function toAiError(err: unknown): AiError {
  if (err instanceof AiError) return err
  const e = err as { name?: string; status?: number; message?: string; code?: string; cause?: { code?: string } }
  const message = String(e?.message ?? '')
  if (e?.name === 'AbortError' || e?.name === 'TimeoutError') return new AiError('aborted', 'The AI request was cancelled.', { cause: err })
  const status = typeof e?.status === 'number' ? e.status : undefined
  if (status === 429) return new AiError('rate_limited', 'AI provider rate limit reached.', { status, retryAfterMs: retryDelayFrom(message), cause: err })
  if (status !== undefined && status >= 500) return new AiError('unavailable', `AI provider error (HTTP ${status}).`, { status, cause: err })
  if (status === 401 || status === 403) return new AiError('config', `AI provider refused the credentials (HTTP ${status}).`, { status, cause: err })
  if (status !== undefined && status >= 400) return new AiError('bad_request', `AI provider rejected the request (HTTP ${status}).`, { status, cause: err })
  // No HTTP status: network failure (DNS, reset, timeout at the socket).
  return new AiError('unavailable', 'AI provider could not be reached.', { cause: err })
}

const BLOCKED = new Set(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY'])

export function mapFinishReason(reason: string | undefined, blockReason?: string): FinishReason {
  if (blockReason) return 'blocked'
  if (!reason || reason === 'STOP') return 'stop'
  if (reason === 'MAX_TOKENS') return 'length'
  return BLOCKED.has(reason) ? 'blocked' : 'other'
}

export function mapUsage(meta: GeminiChunk['usageMetadata']): Usage {
  const inputTokens = meta?.promptTokenCount ?? 0
  const outputTokens = meta?.candidatesTokenCount ?? 0
  const thoughtTokens = meta?.thoughtsTokenCount ?? 0
  return { inputTokens, outputTokens, thoughtTokens, totalTokens: meta?.totalTokenCount ?? inputTokens + outputTokens + thoughtTokens }
}

/** Visible answer text of one chunk (thought parts excluded). */
function chunkText(chunk: GeminiChunk): string {
  const parts = chunk.candidates?.[0]?.content?.parts
  if (parts) return parts.filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('')
  return chunk.text ?? ''
}

export const documentText = (doc: EmbeddingDocument) => `title: ${doc.title.trim() || 'none'} | text: ${doc.text}`
export const queryText = (question: string) => `task: search result | query: ${question}`

/** Rough token estimate for the usage log when the API gives no count (Phase 0: ≈ 2.4 chars per token). */
export const estimateTokens = (texts: string[]) => Math.ceil(texts.reduce((n, t) => n + t.length, 0) / 2.4)

function checkVectors(vectors: (number[] | undefined)[]): number[][] {
  return vectors.map((v, i) => {
    if (!v || v.length !== EMBEDDING_DIMENSIONS || !v.every(Number.isFinite)) {
      throw new AiError('invalid_response', `Embedding ${i} has ${v?.length ?? 0} values; expected ${EMBEDDING_DIMENSIONS}.`)
    }
    return v
  })
}

// ---- providers -----------------------------------------------------------------------------------------

/** One SDK client per configuration, shared by the chat and embedding providers. */
class GeminiClientHolder {
  private promise: Promise<GeminiClientLike> | null

  constructor(private readonly options: GeminiOptions) {
    if (!options.apiKey && !options.client) throw new AiError('config', 'GEMINI_API_KEY is not set.')
    this.promise = options.client ? Promise.resolve(options.client) : null
  }

  get(): Promise<GeminiClientLike> {
    assertServer()
    this.promise ??= realClient(this.options.apiKey)
    return this.promise
  }
}

/**
 * Chat and embeddings are separate objects because each reports its own `model` (the usage log and
 * `article_chunks.embed_model` must name the embedding model, not the chat model).
 */
export class GeminiChatProvider implements ChatProvider {
  readonly id = 'gemini'

  constructor(
    private readonly options: GeminiOptions,
    private readonly holder: GeminiClientHolder,
  ) {}

  get model(): string {
    return this.options.model
  }

  async *streamChat(request: ChatRequest): AsyncIterable<ChatEvent> {
    const client = await this.holder.get()
    // Only opening the stream is retried: once text has gone to the reader, a retry would repeat it.
    const stream = await withRetry(
      () =>
        client.models
          .generateContentStream({
            model: this.options.model,
            contents: request.messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.text }] })),
            config: {
              systemInstruction: request.system,
              maxOutputTokens: request.maxOutputTokens,
              thinkingConfig: { thinkingLevel: this.options.thinkingLevel.toUpperCase() },
              abortSignal: request.signal,
            },
          })
          .catch((err: unknown) => Promise.reject(toAiError(err))),
      { attempts: 2, signal: request.signal },
    )
    let last: GeminiChunk | undefined
    try {
      for await (const chunk of stream) {
        last = chunk
        const text = chunkText(chunk)
        if (text) yield { type: 'text', text }
      }
    } catch (err) {
      throw toAiError(err)
    }
    yield {
      type: 'done',
      finishReason: mapFinishReason(last?.candidates?.[0]?.finishReason, last?.promptFeedback?.blockReason),
      usage: mapUsage(last?.usageMetadata),
      model: last?.modelVersion || this.options.model,
    }
  }
}

export class GeminiEmbeddingProvider implements EmbeddingProvider {
  readonly id = 'gemini'
  readonly dimensions = EMBEDDING_DIMENSIONS

  constructor(
    private readonly options: GeminiOptions,
    private readonly holder: GeminiClientHolder,
  ) {}

  get model(): string {
    return this.options.embeddingModel
  }

  private async embedTexts(texts: string[], signal?: AbortSignal): Promise<EmbeddingResult> {
    const client = await this.holder.get()
    const vectors: number[][] = []
    for (let i = 0; i < texts.length; i += GEMINI_EMBED_BATCH) {
      const batch = texts.slice(i, i + GEMINI_EMBED_BATCH)
      const res = await withRetry(
        () =>
          client.models
            .embedContent({
              model: this.options.embeddingModel,
              // One Content per text: several parts in ONE content would return ONE aggregated vector.
              contents: batch.map((text) => ({ role: 'user', parts: [{ text }] })),
              config: { outputDimensionality: EMBEDDING_DIMENSIONS, abortSignal: signal },
            })
            .catch((err: unknown) => Promise.reject(toAiError(err))),
        { attempts: 3, signal, maxWaitMs: 65_000 },
      )
      const got = res.embeddings ?? []
      if (got.length !== batch.length) throw new AiError('invalid_response', `Asked ${batch.length} embeddings, got ${got.length}.`)
      vectors.push(...checkVectors(got.map((e) => e.values)))
    }
    return { vectors, inputTokens: estimateTokens(texts), model: this.options.embeddingModel }
  }

  embedDocuments(docs: EmbeddingDocument[], signal?: AbortSignal): Promise<EmbeddingResult> {
    if (!docs.length) return Promise.resolve({ vectors: [], inputTokens: 0, model: this.options.embeddingModel })
    return this.embedTexts(docs.map(documentText), signal)
  }

  embedQuery(text: string, signal?: AbortSignal): Promise<EmbeddingResult> {
    return this.embedTexts([queryText(text)], signal)
  }
}

/** Both Gemini providers for one configuration, sharing one SDK client. */
export function createGeminiProviders(options: GeminiOptions): { chat: GeminiChatProvider; embeddings: GeminiEmbeddingProvider } {
  const holder = new GeminiClientHolder(options)
  return { chat: new GeminiChatProvider(options, holder), embeddings: new GeminiEmbeddingProvider(options, holder) }
}
