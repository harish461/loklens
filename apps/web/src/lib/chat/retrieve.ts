/**
 * Retrieval for the AI chat (api-contract §10): the nearest published chunks to the reader's question.
 *
 * One SQL query over the HNSW index: the closest candidates, then at most 2 chunks per article, then the
 * similarity threshold (admin setting, Phase 0: 0.70). Only chunks whose article is still published are used, even
 * if a chunk was not yet removed. When the reader asks from an article page, that article's best chunks are added
 * even below the threshold.
 */
import { sql } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'

import { vectorLiteral } from './embeddings'

export interface RetrievedChunk {
  articleId: number
  chunkIndex: number
  content: string
  similarity: number
}

export interface RetrieveOptions {
  /** Minimum cosine similarity (0–1). */
  threshold: number
  /** Most chunks returned. */
  maxChunks: number
  /** Ask about this article: its best chunks are included regardless of the threshold. */
  articleId?: number
  /** Only articles published in this period (time questions). */
  window?: { from: Date; to: Date }
}

/** How many nearest neighbours the index returns before the per-article cap and threshold are applied. */
const CANDIDATES = 40
const PER_ARTICLE = 2

let vectorType: string | null = null

async function vectorTypeName(payload: Payload): Promise<string> {
  if (vectorType) return vectorType
  const res = (await payload.db.drizzle.execute(sql`
    SELECT n.nspname AS schema FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'vector'`)) as unknown as { rows: { schema: string }[] }
  const schema = res.rows[0]?.schema
  if (!schema) throw new Error('pgvector is not installed.')
  vectorType = `"${schema.replace(/"/g, '""')}"`
  return vectorType
}

export async function retrieveChunks(payload: Payload, queryVector: number[], options: RetrieveOptions): Promise<RetrievedChunk[]> {
  const schema = await vectorTypeName(payload)
  const q = sql`${vectorLiteral(queryVector)}::text::${sql.raw(`${schema}.vector`)}`
  const distance = sql.raw(`OPERATOR(${schema}.<=>)`)
  const articleId = Number.isInteger(options.articleId) && (options.articleId as number) > 0 ? (options.articleId as number) : -1
  // Within a period the candidate set is small, so filter before ordering (exact search, still one query).
  const inWindow = options.window
    ? sql`WHERE c."article_id" IN (SELECT a2."id" FROM "articles" a2 WHERE a2."_status" = 'published'
        AND a2."published_at" >= ${options.window.from.toISOString()}::timestamptz
        AND a2."published_at" < ${options.window.to.toISOString()}::timestamptz)`
    : sql``

  const res = (await payload.db.drizzle.execute(sql`
    WITH nearest AS (
      SELECT c."article_id", c."chunk_index", c."content", 1 - (c."embedding" ${distance} ${q}) AS similarity
      FROM "article_chunks" c
      ${inWindow}
      ORDER BY c."embedding" ${distance} ${q}
      LIMIT ${CANDIDATES}
    ),
    pinned AS (
      SELECT c."article_id", c."chunk_index", c."content", 1 - (c."embedding" ${distance} ${q}) AS similarity
      FROM "article_chunks" c
      WHERE c."article_id" = ${articleId}
      ORDER BY c."embedding" ${distance} ${q}
      LIMIT ${PER_ARTICLE}
    ),
    ranked AS (
      SELECT x.*, (x."article_id" = ${articleId}) AS is_pinned,
             row_number() OVER (PARTITION BY x."article_id" ORDER BY x.similarity DESC) AS rank_in_article
      FROM (SELECT * FROM nearest UNION SELECT * FROM pinned) x
      JOIN "articles" a ON a."id" = x."article_id" AND a."_status" = 'published'
    )
    SELECT "article_id", "chunk_index", "content", similarity
    FROM ranked
    WHERE rank_in_article <= ${PER_ARTICLE} AND (is_pinned OR similarity >= ${options.threshold})
    ORDER BY is_pinned DESC, similarity DESC
    LIMIT ${options.maxChunks}`)) as unknown as {
    rows: { article_id: number; chunk_index: number; content: string; similarity: number | string }[]
  }

  return res.rows.map((r) => ({
    articleId: Number(r.article_id),
    chunkIndex: Number(r.chunk_index),
    content: r.content,
    similarity: Number(r.similarity),
  }))
}

/**
 * The newest published articles of a period (or overall, without one), newest first: their first chunk, which
 * starts with the headline and summary. Used for time questions without a topic ("kal kya hua", "latest news").
 * Similarity is reported as 1 because these are chosen by date, not by meaning.
 */
export async function recentChunks(payload: Payload, options: { limit: number; window?: { from: Date; to: Date } }): Promise<RetrievedChunk[]> {
  const period = options.window
    ? sql`AND a."published_at" >= ${options.window.from.toISOString()}::timestamptz AND a."published_at" < ${options.window.to.toISOString()}::timestamptz`
    : sql``
  const res = (await payload.db.drizzle.execute(sql`
    SELECT c."article_id", c."chunk_index", c."content"
    FROM "article_chunks" c
    JOIN "articles" a ON a."id" = c."article_id" AND a."_status" = 'published'
    WHERE c."chunk_index" = 0 ${period}
    ORDER BY a."published_at" DESC NULLS LAST, a."id" DESC
    LIMIT ${options.limit}`)) as unknown as { rows: { article_id: number; chunk_index: number; content: string }[] }
  return res.rows.map((r) => ({ articleId: Number(r.article_id), chunkIndex: Number(r.chunk_index), content: r.content, similarity: 1 }))
}

/**
 * Groups chunks into numbered sources, one per article, in order of first appearance (best first). Chunks of the
 * same article are joined in their original order.
 */
export function groupByArticle(chunks: RetrievedChunk[]): { articleId: number; text: string; similarity: number }[] {
  const order: number[] = []
  const byArticle = new Map<number, RetrievedChunk[]>()
  for (const c of chunks) {
    if (!byArticle.has(c.articleId)) {
      byArticle.set(c.articleId, [])
      order.push(c.articleId)
    }
    byArticle.get(c.articleId)!.push(c)
  }
  return order.map((articleId) => {
    const list = byArticle.get(articleId)!
    return {
      articleId,
      text: [...list].sort((a, b) => a.chunkIndex - b.chunkIndex).map((c) => c.content).join('\n'),
      similarity: Math.max(...list.map((c) => c.similarity)),
    }
  })
}
