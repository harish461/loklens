import type { TaskConfig } from 'payload'

import { getEmbeddingProvider, isAiConfigured } from '@/lib/ai'
import { findArticlesToEmbed, removeOrphanChunks, syncArticleEmbeddings } from '@/lib/chat/embeddings'

/**
 * AI chat embedding jobs (lib/chat/embeddings.ts), on their own `ai` queue so a slow or rate-limited AI call never
 * delays push notifications or scheduled publishing. Run by jobs.autoRun on sites without CRON_SECRET (dev), and by
 * `POST /api/cron?queue=ai` where CRON_SECRET is set (production).
 */

/** Re-embeds one article, or removes its chunks when it is no longer published. Queued by the article hook. */
export const articleEmbedTask: TaskConfig<{ input: { articleId: number }; output: { action: string; chunks: number } }> = {
  slug: 'articleEmbed',
  label: 'AI chat: embed an article',
  inputSchema: [{ name: 'articleId', type: 'number', required: true }],
  outputSchema: [
    { name: 'action', type: 'text', required: true },
    { name: 'chunks', type: 'number', required: true },
  ],
  // Idempotent (the result depends only on the published version), so retrying after a 429 or 5xx is safe.
  retries: { attempts: 3, backoff: { type: 'exponential', delay: 60_000 } },
  handler: async ({ input, req }) => {
    const result = await syncArticleEmbeddings(req.payload, input.articleId, { req })
    if (result.action !== 'unchanged') {
      req.payload.logger.info(`[ai] article ${input.articleId}: ${result.action} (${result.chunks} chunk(s))${result.reason ? ` – ${result.reason}` : ''}`)
    }
    return { output: { action: result.action, chunks: result.chunks } }
  },
}

/**
 * Free tier (Phase 0): 100 embeddings and 30K tokens per minute per project, every text counting. One chunk is about
 * 360 tokens, so ~60 chunks per run stays under both with room for readers' questions. Runs every 2 minutes.
 */
const BACKFILL_MAX_CHUNKS = 60
const BACKFILL_MAX_ARTICLES = 15

/** Embeds published articles that are missing or changed since they were indexed, and removes orphaned chunks. */
export const articleEmbedBackfillTask: TaskConfig<{
  input: Record<string, never>
  output: { embedded: number; chunks: number; removed: number; remaining: boolean }
}> = {
  slug: 'articleEmbedBackfill',
  label: 'AI chat: embed missing or changed articles',
  schedule: [{ cron: '*/2 * * * *', queue: 'ai' }],
  retries: 0,
  outputSchema: [
    { name: 'embedded', type: 'number', required: true },
    { name: 'chunks', type: 'number', required: true },
    { name: 'removed', type: 'number', required: true },
    { name: 'remaining', type: 'checkbox', required: true },
  ],
  handler: async ({ req }) => {
    const output = { embedded: 0, chunks: 0, removed: 0, remaining: false }
    if (!isAiConfigured()) return { output }
    const provider = getEmbeddingProvider()
    output.removed = await removeOrphanChunks(req.payload)
    const ids = await findArticlesToEmbed(req.payload, provider.model, BACKFILL_MAX_ARTICLES + 1)
    output.remaining = ids.length > BACKFILL_MAX_ARTICLES
    for (const id of ids.slice(0, BACKFILL_MAX_ARTICLES)) {
      if (output.chunks >= BACKFILL_MAX_CHUNKS) {
        output.remaining = true
        break
      }
      const result = await syncArticleEmbeddings(req.payload, id, { req, provider })
      if (result.action === 'embedded') {
        output.embedded += 1
        output.chunks += result.chunks
      }
    }
    if (output.embedded || output.removed) {
      req.payload.logger.info(`[ai] backfill: ${output.embedded} article(s), ${output.chunks} chunk(s), ${output.removed} orphan chunk(s) removed${output.remaining ? ', more to do' : ''}`)
    }
    return { output }
  },
}
