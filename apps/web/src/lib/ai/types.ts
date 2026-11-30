/**
 * Provider-neutral AI interfaces (AI chatbot plan, docs/api-contract.md §10).
 *
 * The chat service, retrieval, database and clients only know these types. Changing the AI provider means a new
 * file in `providers/` and a registry entry, nothing else. Server-only: providers hold API keys.
 */

export type ChatRole = 'user' | 'assistant'

export interface ChatMessage {
  role: ChatRole
  text: string
}

export interface ChatRequest {
  /** Fixed system instructions (rules, never user text). */
  system: string
  /** Conversation, oldest first; the last message is the user's turn including retrieved sources. */
  messages: ChatMessage[]
  maxOutputTokens: number
  /** Cancels the upstream call (client disconnected, or the 45 s cap). */
  signal?: AbortSignal
}

/** Token counts for one call. Missing numbers are 0. */
export interface Usage {
  inputTokens: number
  outputTokens: number
  thoughtTokens: number
  totalTokens: number
}

/** Why generation ended, mapped from provider-specific values. */
export type FinishReason = 'stop' | 'length' | 'blocked' | 'other'

export type ChatEvent =
  | { type: 'text'; text: string }
  | { type: 'done'; finishReason: FinishReason; usage: Usage; model: string }

export interface ChatProvider {
  readonly id: string
  readonly model: string
  /** Streams the answer. Throws AiError before the first event; mid-stream failures also throw AiError. */
  streamChat(request: ChatRequest): AsyncIterable<ChatEvent>
}

export interface EmbeddingDocument {
  title: string
  text: string
}

export interface EmbeddingResult {
  vectors: number[][]
  /** Provider-reported or estimated input tokens, for the usage log. */
  inputTokens: number
  model: string
}

export interface EmbeddingProvider {
  readonly id: string
  readonly model: string
  /** Every vector has exactly this length; it must match the database column (vector(768)). */
  readonly dimensions: number
  /** Embeds article chunks (any number; the provider batches within its own limits). */
  embedDocuments(docs: EmbeddingDocument[], signal?: AbortSignal): Promise<EmbeddingResult>
  /** Embeds one reader question. */
  embedQuery(text: string, signal?: AbortSignal): Promise<EmbeddingResult>
}

export type AiErrorCode =
  /** Missing key or model, unknown provider. */
  | 'config'
  /** Provider quota or rate limit (HTTP 429). */
  | 'rate_limited'
  /** Provider down or overloaded (5xx, network). */
  | 'unavailable'
  /** The request was refused as invalid (4xx other than 429). */
  | 'bad_request'
  /** Our own timeout or the caller's abort. */
  | 'aborted'
  /** Output does not match what we need (wrong vector length, empty response). */
  | 'invalid_response'

export class AiError extends Error {
  readonly code: AiErrorCode
  /** HTTP status from the provider, when there was one. */
  readonly status?: number
  /** Provider's own "retry after" hint in milliseconds (429 RetryInfo), when given. */
  readonly retryAfterMs?: number

  constructor(code: AiErrorCode, message: string, options: { status?: number; retryAfterMs?: number; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'AiError'
    this.code = code
    this.status = options.status
    this.retryAfterMs = options.retryAfterMs
  }

  /** Worth another attempt with backoff. */
  get retryable(): boolean {
    return this.code === 'rate_limited' || this.code === 'unavailable'
  }
}

export const emptyUsage = (): Usage => ({ inputTokens: 0, outputTokens: 0, thoughtTokens: 0, totalTokens: 0 })
