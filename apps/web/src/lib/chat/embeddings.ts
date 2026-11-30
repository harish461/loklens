/**
 * Keeps `article_chunks` in step with PUBLISHED articles (AI chat Phase 3, api-contract §10).
 *
 * `syncArticleEmbeddings` re-reads the article's published version (never a draft): not published → its chunks are
 * deleted; published and unchanged (same text hash and embedding model) → nothing to do; otherwise the article is
 * chunked, embedded and its rows are replaced in one statement. Every embedding call is logged in `ai-usage`.
 * Safe to run twice or in any order: the result depends only on the article's current published version.
 */
import { createHash } from 'node:crypto'

import { sql } from '@payloadcms/db-postgres'
import type { Payload, PayloadRequest } from 'payload'

import { AiError, getEmbeddingProvider, isAiConfigured, type EmbeddingProvider } from '@/lib/ai'

import { chunkArticle } from './chunk'

export type SyncAction = 'embedded' | 'unchanged' | 'removed' | 'skipped'

export interface SyncResult {
  action: SyncAction
  chunks: number
  /** Why it was skipped (AI not configured). */
  reason?: string
}

interface ArticleForEmbedding {
  id: number
  title: string
  summary?: string | null
  body: unknown
  _status?: string | null
  publishedAt?: string | null
  category?: number | { id: number } | null
}

/** Hash of everything that changes the vectors: model, title, summary and the chunk texts. */
export function sourceHash(model: string, chunks: string[]): string {
  return createHash('sha256').update(model).update('\u0000').update(chunks.join('\u0001')).digest('hex')
}

/** pgvector text form, e.g. "[0.1,0.2]". Non-finite numbers are refused by the provider before this. */
export const vectorLiteral = (values: number[]) => `[${values.join(',')}]`

let vectorType: string | null = null

/** `"schema".vector`, from wherever the migration found or created the extension. Cached per process. */
async function vectorTypeName(payload: Payload): Promise<string> {
  if (vectorType) return vectorType
  const res = (await payload.db.drizzle.execute(sql`
    SELECT n.nspname AS schema FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'vector'`)) as unknown as { rows: { schema: string }[] }
  const schema = res.rows[0]?.schema
  if (!schema) throw new Error('pgvector is not installed (migration 20261130_084142_ai_chat).')
  vectorType = `"${schema.replace(/"/g, '""')}".vector`
  return vectorType
}

async function currentState(payload: Payload, articleId: number): Promise<{ hash: string | null; model: string | null; count: number }> {
  const res = (await payload.db.drizzle.execute(sql`
    SELECT min("source_hash") AS hash, min("embed_model") AS model, count(*)::int AS count
    FROM "article_chunks" WHERE "article_id" = ${articleId}`)) as unknown as { rows: { hash: string | null; model: string | null; count: number }[] }
  return res.rows[0] ?? { hash: null, model: null, count: 0 }
}

export async function deleteArticleChunks(payload: Payload, articleId: number): Promise<number> {
  const res = (await payload.db.drizzle.execute(sql`
    DELETE FROM "article_chunks" WHERE "article_id" = ${articleId} RETURNING 1`)) as unknown as { rows: unknown[] }
  return res.rows.length
}

async function logUsage(
  payload: Payload,
  data: { outcome: 'ok' | 'error' | 'rate_limited'; model: string; provider: string; inputTokens: number; latencyMs: number; articleId: number; errorCode?: string },
  req?: PayloadRequest,
): Promise<void> {
  try {
    await payload.create({
      collection: 'ai-usage',
      data: {
        feature: 'embed_documents',
        outcome: data.outcome,
        provider: data.provider,
        model: data.model,
        inputTokens: data.inputTokens,
        latencyMs: data.latencyMs,
        article: data.articleId,
        errorCode: data.errorCode,
      },
      overrideAccess: true,
      req,
    })
  } catch (err) {
    payload.logger.warn({ err }, '[ai] could not write the ai-usage row')
  }
}

const categoryId = (c: ArticleForEmbedding['category']) => (c && typeof c === 'object' ? c.id : (c ?? null))

export async function syncArticleEmbeddings(
  payload: Payload,
  articleId: number,
  options: { req?: PayloadRequest; provider?: EmbeddingProvider } = {},
): Promise<SyncResult> {
  const article = (await payload
    .findByID({ collection: 'articles', id: articleId, depth: 0, draft: false, overrideAccess: true, req: options.req })
    .catch(() => null)) as ArticleForEmbedding | null

  // Deleted or not published (draft, unpublished): no chunks may exist for it.
  if (!article || article._status !== 'published') {
    return { action: 'removed', chunks: await deleteArticleChunks(payload, articleId) }
  }

  if (!options.provider && !isAiConfigured()) return { action: 'skipped', chunks: 0, reason: 'AI is not configured.' }
  const provider = options.provider ?? getEmbeddingProvider()

  const chunks = chunkArticle(article)
  if (chunks.length === 0) return { action: 'removed', chunks: await deleteArticleChunks(payload, articleId) }

  const hash = sourceHash(provider.model, chunks)
  const state = await currentState(payload, articleId)
  if (state.count === chunks.length && state.hash === hash && state.model === provider.model) {
    // Mark as checked (created_at = "last checked"), so the backfill does not pick it again for a change that did
    // not touch the text (e.g. a flag or workflow field).
    await payload.db.drizzle.execute(sql`UPDATE "article_chunks" SET "created_at" = now() WHERE "article_id" = ${articleId}`)
    return { action: 'unchanged', chunks: chunks.length }
  }

  const started = Date.now()
  let vectors: number[][]
  try {
    const result = await provider.embedDocuments(chunks.map((text) => ({ title: article.title, text })))
    vectors = result.vectors
    await logUsage(payload, { outcome: 'ok', provider: provider.id, model: result.model, inputTokens: result.inputTokens, latencyMs: Date.now() - started, articleId }, options.req)
  } catch (err) {
    const code = err instanceof AiError ? err.code : 'error'
    await logUsage(
      payload,
      { outcome: code === 'rate_limited' ? 'rate_limited' : 'error', provider: provider.id, model: provider.model, inputTokens: 0, latencyMs: Date.now() - started, articleId, errorCode: code },
      options.req,
    )
    throw err
  }

  // Upsert the chunks, then drop any extra old ones. Two plain statements on purpose (dev 2026-11-30):
  // - an explicit transaction took a second pool connection next to the job runner's, and the shared Supabase
  //   pooler ran out ("EMAXCONN");
  // - delete-then-insert let two overlapping writers for one article hit the (article_id, chunk_index) unique key;
  //   with ON CONFLICT the second writer simply overwrites.
  // Between the two statements a reader may briefly see the old tail chunks, which is harmless.
  const type = sql.raw(await vectorTypeName(payload))
  const rows = chunks.map(
    (text, i) =>
      sql`(${articleId}, ${i}, ${text}, ${hash}, ${vectorLiteral(vectors[i])}::text::${type}, ${provider.model}, ${categoryId(article.category)}, ${article.publishedAt ?? null}::timestamptz, now())`,
  )
  await payload.db.drizzle.execute(sql`
    INSERT INTO "article_chunks" ("article_id", "chunk_index", "content", "source_hash", "embedding", "embed_model", "category_id", "published_at", "created_at")
    VALUES ${sql.join(rows, sql`, `)}
    ON CONFLICT ("article_id", "chunk_index") DO UPDATE SET
      "content" = EXCLUDED."content",
      "source_hash" = EXCLUDED."source_hash",
      "embedding" = EXCLUDED."embedding",
      "embed_model" = EXCLUDED."embed_model",
      "category_id" = EXCLUDED."category_id",
      "published_at" = EXCLUDED."published_at",
      "created_at" = EXCLUDED."created_at"`)
  await payload.db.drizzle.execute(sql`
    DELETE FROM "article_chunks" WHERE "article_id" = ${articleId} AND "chunk_index" >= ${chunks.length}`)
  return { action: 'embedded', chunks: chunks.length }
}

/**
 * Published articles that need (re)indexing, newest first; used by the backfill task:
 * - no chunks, or chunks from another embedding model (first run, GEMINI_EMBEDDING_MODEL changed), or
 * - changed after their chunks were last written or checked. This catches edits made on a site without
 *   GEMINI_API_KEY (dev and production share one database, so the key may be set on one site only), where the
 *   article hook queues nothing.
 */
export async function findArticlesToEmbed(payload: Payload, model: string, limit: number): Promise<number[]> {
  const res = (await payload.db.drizzle.execute(sql`
    SELECT a."id"
    FROM "articles" a
    LEFT JOIN LATERAL (
      SELECT min(c."created_at") AS checked_at, bool_and(c."embed_model" = ${model}) AS same_model
      FROM "article_chunks" c WHERE c."article_id" = a."id"
    ) s ON true
    WHERE a."_status" = 'published'
      AND (s."checked_at" IS NULL OR NOT s."same_model" OR a."updated_at" > s."checked_at")
    ORDER BY a."published_at" DESC NULLS LAST, a."id" DESC
    LIMIT ${limit}`)) as unknown as { rows: { id: number }[] }
  return res.rows.map((r) => Number(r.id))
}

/**
 * A time-limited lease so only one backfill runs at a time (a run can outlast the 2-minute schedule while it waits
 * out free-tier rate limits). Stored as one row in `ai_rate_limits`: `count` holds the lease expiry in Unix seconds.
 * No connection is held while the lease is taken; a crashed run's lease simply expires.
 */
const LEASE_KEY = 'lease:articleEmbedBackfill'

export async function acquireLease(payload: Payload, seconds: number, key = LEASE_KEY): Promise<boolean> {
  await payload.db.drizzle.execute(sql`
    INSERT INTO "ai_rate_limits" ("key", "window_start", "count") VALUES (${key}, to_timestamp(0), 0)
    ON CONFLICT ("key", "window_start") DO NOTHING`)
  const res = (await payload.db.drizzle.execute(sql`
    UPDATE "ai_rate_limits" SET "count" = extract(epoch FROM now())::int + ${seconds}
    WHERE "key" = ${key} AND "window_start" = to_timestamp(0) AND "count" < extract(epoch FROM now())::int
    RETURNING 1`)) as unknown as { rows: unknown[] }
  return res.rows.length === 1
}

export async function releaseLease(payload: Payload, key = LEASE_KEY): Promise<void> {
  await payload.db.drizzle.execute(sql`
    UPDATE "ai_rate_limits" SET "count" = 0 WHERE "key" = ${key} AND "window_start" = to_timestamp(0)`)
}

/** Chunks of articles that are no longer published (missed hooks, manual database edits). */
export async function removeOrphanChunks(payload: Payload): Promise<number> {
  const res = (await payload.db.drizzle.execute(sql`
    DELETE FROM "article_chunks" c
    WHERE NOT EXISTS (SELECT 1 FROM "articles" a WHERE a."id" = c."article_id" AND a."_status" = 'published')
    RETURNING 1`)) as unknown as { rows: unknown[] }
  return res.rows.length
}
