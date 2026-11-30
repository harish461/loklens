import { afterEach, describe, expect, it, vi } from 'vitest'

import { readAiConfig, isAiConfigured, EMBEDDING_DIMENSIONS } from '@/lib/ai/config'
import { getChatProvider, getEmbeddingProvider, resetProviderCache } from '@/lib/ai/registry'
import { backoffMs, withRetry } from '@/lib/ai/retry'
import {
  GEMINI_EMBED_BATCH,
  createGeminiProviders,
  documentText,
  mapFinishReason,
  queryText,
  retryDelayFrom,
  toAiError,
  type GeminiClientLike,
} from '@/lib/ai/providers/gemini'
import { AiError, type ChatEvent } from '@/lib/ai/types'

const vec = (fill = 0.01) => Array.from({ length: EMBEDDING_DIMENSIONS }, () => fill)
const noSleep = () => Promise.resolve()

function fakeClient(overrides: Partial<GeminiClientLike['models']> = {}): GeminiClientLike & { calls: Record<string, unknown>[] } {
  const calls: Record<string, unknown>[] = []
  return {
    calls,
    models: {
      generateContentStream: async (params) => {
        calls.push(params)
        return (async function* () {
          yield { candidates: [{ content: { parts: [{ text: 'नमस्ते ' }] } }] }
          yield { candidates: [{ content: { parts: [{ text: 'thinking…', thought: true }, { text: 'दुनिया [1]' }] }, finishReason: 'STOP' }],
            usageMetadata: { promptTokenCount: 2200, candidatesTokenCount: 90, totalTokenCount: 2290 }, modelVersion: 'gemini-3.5-flash-lite-001' }
        })()
      },
      embedContent: async (params) => {
        calls.push(params)
        const contents = params.contents as unknown[]
        return { embeddings: contents.map(() => ({ values: vec() })) }
      },
      ...overrides,
    },
  }
}

const providers = (client: GeminiClientLike) =>
  createGeminiProviders({ apiKey: '', model: 'gemini-3.5-flash-lite', embeddingModel: 'gemini-embedding-2', thinkingLevel: 'minimal', client })
const provider = (client: GeminiClientLike) => providers(client).chat
const embedder = (client: GeminiClientLike) => providers(client).embeddings

async function collect(stream: AsyncIterable<ChatEvent>): Promise<ChatEvent[]> {
  const out: ChatEvent[] = []
  for await (const e of stream) out.push(e)
  return out
}

afterEach(() => resetProviderCache())

describe('ai config', () => {
  it('uses the Phase 0 defaults and never invents a key', () => {
    const c = readAiConfig({})
    expect(c.provider).toBe('gemini')
    expect(c.gemini).toEqual({ apiKey: '', model: 'gemini-3.5-flash-lite', embeddingModel: 'gemini-embedding-2', thinkingLevel: 'minimal' })
    expect(isAiConfigured(c)).toBe(false)
  })

  it('reads and trims the env names, and ignores an unknown thinking level', () => {
    const c = readAiConfig({ GEMINI_API_KEY: ' k ', GEMINI_MODEL: 'gemini-3.8-flash ', GEMINI_EMBEDDING_MODEL: 'e', GEMINI_THINKING_LEVEL: 'HUGE' })
    expect(c.gemini).toEqual({ apiKey: 'k', model: 'gemini-3.8-flash', embeddingModel: 'e', thinkingLevel: 'minimal' })
    expect(readAiConfig({ GEMINI_THINKING_LEVEL: 'Low' }).gemini.thinkingLevel).toBe('low')
    expect(isAiConfigured(c)).toBe(true)
  })
})

describe('registry', () => {
  it('needs a key for Gemini and refuses unknown providers', () => {
    expect(() => getChatProvider(readAiConfig({}))).toThrow(AiError)
    expect(() => getChatProvider(readAiConfig({ AI_PROVIDER: 'other', GEMINI_API_KEY: 'k' }))).toThrow(/Unknown AI_PROVIDER/)
  })

  it('reuses the providers while the config is unchanged, and each reports its own model', () => {
    const config = readAiConfig({ GEMINI_API_KEY: 'k' })
    const chat = getChatProvider(config)
    expect(getChatProvider(config)).toBe(chat)
    expect(getChatProvider(readAiConfig({ GEMINI_API_KEY: 'k2' }))).not.toBe(chat)
    expect(chat.model).toBe('gemini-3.5-flash-lite')
    // Phase 3 bug: one shared object reported the chat model as embed_model.
    expect(getEmbeddingProvider(config).model).toBe('gemini-embedding-2')
    expect(getEmbeddingProvider(config).dimensions).toBe(768)
  })
})

describe('error mapping', () => {
  it('maps HTTP statuses to AiError codes', () => {
    expect(toAiError({ status: 429, message: '{"retryDelay":"59s"}' })).toMatchObject({ code: 'rate_limited', retryAfterMs: 59_000, retryable: true })
    expect(toAiError({ status: 503, message: 'overloaded' })).toMatchObject({ code: 'unavailable', retryable: true })
    expect(toAiError({ status: 403 })).toMatchObject({ code: 'config', retryable: false })
    expect(toAiError({ status: 400 })).toMatchObject({ code: 'bad_request', retryable: false })
    expect(toAiError({ name: 'AbortError' })).toMatchObject({ code: 'aborted' })
    expect(toAiError(new TypeError('fetch failed'))).toMatchObject({ code: 'unavailable' })
  })

  it('never copies provider text into the message', () => {
    const e = toAiError({ status: 400, message: 'secret prompt text here' })
    expect(e.message).not.toContain('secret')
  })

  it('reads retryDelay hints', () => {
    expect(retryDelayFrom('"retryDelay":"1.5s"')).toBe(1500)
    expect(retryDelayFrom('nothing')).toBeUndefined()
  })

  it('maps finish reasons', () => {
    expect(mapFinishReason('STOP')).toBe('stop')
    expect(mapFinishReason(undefined)).toBe('stop')
    expect(mapFinishReason('MAX_TOKENS')).toBe('length')
    expect(mapFinishReason('SAFETY')).toBe('blocked')
    expect(mapFinishReason('STOP', 'PROHIBITED_CONTENT')).toBe('blocked')
    expect(mapFinishReason('MALFORMED_FUNCTION_CALL')).toBe('other')
  })
})

describe('retry', () => {
  it('retries retryable errors with backoff, then succeeds', async () => {
    const fn = vi.fn().mockRejectedValueOnce(new AiError('unavailable', 'x')).mockResolvedValue('ok')
    const waits: number[] = []
    await expect(withRetry(fn, { sleep: async (ms) => void waits.push(ms), random: () => 0 })).resolves.toBe('ok')
    expect(fn).toHaveBeenCalledTimes(2)
    expect(waits).toEqual([500])
  })

  it('does not retry non-retryable errors', async () => {
    const fn = vi.fn().mockRejectedValue(new AiError('bad_request', 'x'))
    await expect(withRetry(fn, { sleep: noSleep })).rejects.toMatchObject({ code: 'bad_request' })
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('gives up after the attempt limit', async () => {
    const fn = vi.fn().mockRejectedValue(new AiError('unavailable', 'x'))
    await expect(withRetry(fn, { attempts: 3, sleep: noSleep })).rejects.toMatchObject({ code: 'unavailable' })
    expect(fn).toHaveBeenCalledTimes(3)
  })

  it('honours a short provider hint and refuses a long one', () => {
    const opts = { baseMs: 500, maxWaitMs: 8000, random: () => 0 }
    expect(backoffMs(new AiError('rate_limited', 'x', { retryAfterMs: 2000 }), 1, opts)).toBe(2000)
    expect(backoffMs(new AiError('rate_limited', 'x', { retryAfterMs: 59_000 }), 1, opts)).toBeNull()
    expect(backoffMs(new AiError('unavailable', 'x'), 3, opts)).toBe(2000)
    expect(backoffMs(new AiError('unavailable', 'x'), 10, opts)).toBe(8000)
  })

  it('wraps unknown errors as unavailable', async () => {
    await expect(withRetry(() => Promise.reject(new Error('boom')), { attempts: 1 })).rejects.toMatchObject({ code: 'unavailable' })
  })
})

describe('GeminiProvider chat', () => {
  it('streams visible text only and ends with usage and finish reason', async () => {
    const client = fakeClient()
    const events = await collect(
      provider(client).streamChat({ system: 'rules', messages: [{ role: 'user', text: 'q' }], maxOutputTokens: 600 }),
    )
    expect(events).toEqual([
      { type: 'text', text: 'नमस्ते ' },
      { type: 'text', text: 'दुनिया [1]' },
      { type: 'done', finishReason: 'stop', model: 'gemini-3.5-flash-lite-001', usage: { inputTokens: 2200, outputTokens: 90, thoughtTokens: 0, totalTokens: 2290 } },
    ])
  })

  it('sends system instructions, the token cap, thinking level and the model role for assistant turns', async () => {
    const client = fakeClient()
    await collect(
      provider(client).streamChat({
        system: 'rules',
        messages: [{ role: 'user', text: 'a' }, { role: 'assistant', text: 'b' }, { role: 'user', text: 'c' }],
        maxOutputTokens: 600,
      }),
    )
    const params = client.calls[0] as { model: string; contents: { role: string }[]; config: Record<string, unknown> }
    expect(params.model).toBe('gemini-3.5-flash-lite')
    expect(params.contents.map((c) => c.role)).toEqual(['user', 'model', 'user'])
    expect(params.config).toMatchObject({ systemInstruction: 'rules', maxOutputTokens: 600, thinkingConfig: { thinkingLevel: 'MINIMAL' } })
  })

  it('maps a failure while opening the stream to AiError', async () => {
    const client = fakeClient({ generateContentStream: () => Promise.reject({ status: 400, message: 'bad' }) })
    await expect(collect(provider(client).streamChat({ system: 's', messages: [], maxOutputTokens: 10 }))).rejects.toMatchObject({ code: 'bad_request' })
  })

  it('maps a failure mid-stream to AiError', async () => {
    const client = fakeClient({
      generateContentStream: async () =>
        (async function* () {
          yield { text: 'part' }
          throw { status: 503 }
        })(),
    })
    const seen: ChatEvent[] = []
    await expect(
      (async () => {
        for await (const e of provider(client).streamChat({ system: 's', messages: [], maxOutputTokens: 10 })) seen.push(e)
      })(),
    ).rejects.toMatchObject({ code: 'unavailable' })
    expect(seen).toEqual([{ type: 'text', text: 'part' }])
  })
})

describe('GeminiProvider embeddings', () => {
  it('formats documents and queries the way gemini-embedding-2 expects', () => {
    expect(documentText({ title: 'शीर्षक', text: 'पाठ' })).toBe('title: शीर्षक | text: पाठ')
    expect(documentText({ title: ' ', text: 'x' })).toBe('title: none | text: x')
    expect(queryText('बारिश कब?')).toBe('task: search result | query: बारिश कब?')
  })

  it('batches at most 100 texts per call, one Content per text, at 768 dimensions', async () => {
    const client = fakeClient()
    const docs = Array.from({ length: 205 }, (_, i) => ({ title: 't', text: `chunk ${i}` }))
    const res = await embedder(client).embedDocuments(docs)
    expect(res.vectors).toHaveLength(205)
    expect(client.calls.map((c) => (c.contents as unknown[]).length)).toEqual([GEMINI_EMBED_BATCH, GEMINI_EMBED_BATCH, 5])
    expect(client.calls[0]).toMatchObject({ model: 'gemini-embedding-2', config: { outputDimensionality: 768 } })
    expect(res.inputTokens).toBeGreaterThan(0)
  })

  it('returns nothing for no documents without calling the API', async () => {
    const client = fakeClient()
    expect((await embedder(client).embedDocuments([])).vectors).toEqual([])
    expect(client.calls).toHaveLength(0)
  })

  it('rejects vectors of the wrong length or count', async () => {
    const short = fakeClient({ embedContent: async () => ({ embeddings: [{ values: [0.1, 0.2] }] }) })
    await expect(embedder(short).embedQuery('q')).rejects.toMatchObject({ code: 'invalid_response' })
    const missing = fakeClient({ embedContent: async () => ({ embeddings: [] }) })
    await expect(embedder(missing).embedQuery('q')).rejects.toMatchObject({ code: 'invalid_response' })
  })

  it('retries a rate-limited embedding call using the provider hint', async () => {
    let n = 0
    const client = fakeClient({
      embedContent: async () => {
        n += 1
        if (n === 1) throw { status: 429, message: '"retryDelay":"0.01s"' }
        return { embeddings: [{ values: vec() }] }
      },
    })
    const res = await embedder(client).embedQuery('q')
    expect(n).toBe(2)
    expect(res.vectors[0]).toHaveLength(768)
  })
})
