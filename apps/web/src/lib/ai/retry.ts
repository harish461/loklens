/**
 * Retry with exponential backoff and jitter for AI provider calls.
 *
 * Retries only `AiError.retryable` errors (429, 5xx, network). A provider "retry after" hint is honoured, but never
 * beyond `maxWaitMs`: a reader is waiting, so a long quota wait fails fast instead (the caller turns it into 503).
 * Streaming calls must only be retried before the first token has been sent to the client.
 */
import { AiError } from './types'

export interface RetryOptions {
  /** Total attempts including the first (default 3). */
  attempts?: number
  /** First backoff in ms (default 500); doubles per attempt. */
  baseMs?: number
  /** Longest single wait in ms (default 8,000). A longer provider hint stops retrying. */
  maxWaitMs?: number
  signal?: AbortSignal
  /** Test hooks. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  random?: () => number
  onRetry?: (info: { attempt: number; waitMs: number; error: AiError }) => void
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new AiError('aborted', 'Aborted.'))
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new AiError('aborted', 'Aborted.'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** The wait before attempt `attempt + 1`, or null when we should give up. */
export function backoffMs(error: AiError, attempt: number, options: Required<Pick<RetryOptions, 'baseMs' | 'maxWaitMs' | 'random'>>): number | null {
  if (error.retryAfterMs !== undefined) {
    return error.retryAfterMs <= options.maxWaitMs ? error.retryAfterMs : null
  }
  const exp = options.baseMs * 2 ** (attempt - 1)
  return Math.min(options.maxWaitMs, Math.round(exp + options.random() * options.baseMs * 0.5))
}

export async function withRetry<T>(fn: (attempt: number) => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const attempts = options.attempts ?? 3
  const settings = { baseMs: options.baseMs ?? 500, maxWaitMs: options.maxWaitMs ?? 8_000, random: options.random ?? Math.random }
  const wait = options.sleep ?? sleep
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn(attempt)
    } catch (err) {
      const error = err instanceof AiError ? err : new AiError('unavailable', 'Unexpected provider error.', { cause: err })
      if (!error.retryable || attempt >= attempts || options.signal?.aborted) throw error
      const waitMs = backoffMs(error, attempt, settings)
      if (waitMs === null) throw error
      options.onRetry?.({ attempt, waitMs, error })
      await wait(waitMs, options.signal)
    }
  }
}
