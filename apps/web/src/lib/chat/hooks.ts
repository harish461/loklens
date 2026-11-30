/**
 * Article hook for the AI chat index (Phase 3). Queues an `articleEmbed` job on the `ai` queue whenever a change can
 * affect the published version: a publish, an edit of a published article, or an unpublish. Drafts of articles
 * that were never published are ignored. The job re-reads the published version, so it is safe if it runs later.
 *
 * Like the push hook, it queues inside the editor's transaction (the job exists only if the save commits) and never
 * fails the save. Deleting an article needs no job: its chunks go with it (ON DELETE CASCADE).
 */
import type { CollectionAfterChangeHook } from 'payload'

import { isAiConfigured } from '@/lib/ai'

export function affectsPublishedVersion(status: unknown, previousStatus: unknown): boolean {
  return status === 'published' || previousStatus === 'published'
}

export const queueArticleEmbedding: CollectionAfterChangeHook = async ({ doc, previousDoc, req }) => {
  try {
    if (!affectsPublishedVersion(doc?._status, previousDoc?._status)) return doc
    // Without a key nothing could be embedded; the backfill job catches up once AI is configured.
    if (!isAiConfigured()) return doc
    await req.payload.jobs.queue({ task: 'articleEmbed', queue: 'ai', input: { articleId: Number(doc.id) }, req })
  } catch (err) {
    req.payload.logger.error({ err }, `[ai] could not queue embedding for article ${doc?.id}`)
  }
  return doc
}
