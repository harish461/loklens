/**
 * Publishes one social-publications row to Facebook or Instagram. Each row is independent: one platform failing does
 * not change the others. Runs on the server after the reporter submits (and again when they press Retry).
 *
 * Status path: pending → uploading → processing → published, or failed (with a reason and whether retrying can help).
 */
import type { Payload } from 'payload'

import { readFootageRange } from '@/lib/footage/storage'
import { metaGraphVersion } from '@/lib/meta/config'
import { isProductionEnvironment } from '@/lib/youtube/flags'
import { metaCredentials } from '@/lib/meta/connection'
import { MetaApiError, safeMetaMessage } from '@/lib/meta/graph'
import { publishInstagramReel } from '@/lib/meta/instagramPublish'

import { publicMediaUrl } from './media'

const FB_POLL_MS = 15_000
const FB_MAX_WAIT_MS = 10 * 60_000
const IG_CAPTION_MAX = 2200

type Row = {
  id: number
  platform: 'facebook' | 'instagram'
  postType: 'video' | 'reel'
  title: string
  description?: string | null
  hashtags?: string[] | null
  status: string
  attempts?: number | null
  footage: number | { id: number }
}

/** Description, then hashtags on the last line (the same rule as YouTube). */
export function captionFor(description: string | null | undefined, hashtags: string[] | null | undefined): string {
  return [description?.trim() ?? '', (hashtags ?? []).join(' ')].filter(Boolean).join('\n\n')
}

const footageIdOf = (f: Row['footage']) => (typeof f === 'number' ? f : f.id)

async function setStatus(payload: Payload, id: number, data: Record<string, unknown>) {
  await payload.update({ collection: 'social-publications', id, data, overrideAccess: true })
}

/** Run one publication to its end state. Never throws: the outcome is saved on the row. */
export async function runPublication(payload: Payload, id: number): Promise<void> {
  const row = (await payload.findByID({ collection: 'social-publications', id, depth: 0, overrideAccess: true, disableErrors: true })) as unknown as Row | null
  if (!row || row.status === 'published' || row.status === 'uploading' || row.status === 'processing') return

  await setStatus(payload, id, { status: 'uploading', attempts: (row.attempts ?? 0) + 1, lastError: '', retryable: false })

  try {
    const creds = await metaCredentials(payload)
    if (!creds) throw new MetaApiError('Connect Facebook and Instagram first.', 400, null, 'auth')

    const footage = await payload.findByID({ collection: 'footage', id: footageIdOf(row.footage), depth: 0, overrideAccess: true, disableErrors: true })
    if (!footage || footage.uploadStatus !== 'uploaded' || !footage.storagePrefix || !footage.sizeBytes || !footage.segmentBytes) {
      throw new MetaApiError('The video is not ready on the server. Upload it again.', 400, null, 'permanent')
    }
    const caption = captionFor(row.description, row.hashtags)
    const version = metaGraphVersion()
    // Development: Facebook content stays unpublished (DRAFT / published=false), like YouTube's Private rule.
    const published = isProductionEnvironment()

    if (row.platform !== 'instagram') {
      throw new MetaApiError('Facebook publishing is not part of this release.', 400, null, 'permanent')
    }

    // Instagram Reels: Meta fetches the video from our signed link.
    if (!creds.igUserId) throw new MetaApiError('The Instagram account is not linked to the Facebook Page.', 400, null, 'auth')
    await setStatus(payload, id, { status: 'processing' })
    const result = await publishInstagramReel({
      version,
      igUserId: creds.igUserId,
      token: creds.accessToken,
      videoUrl: publicMediaUrl(footageIdOf(row.footage)),
      caption: caption.slice(0, IG_CAPTION_MAX),
    })
    await setStatus(payload, id, {
      status: 'published',
      externalId: result.mediaId,
      url: result.permalink ?? '',
      accountName: creds.igUsername ? `@${creds.igUsername}` : '',
      publishedAt: new Date().toISOString(),
      lastError: '',
    })
  } catch (err) {
    const e = err instanceof MetaApiError ? err : null
    const message = e?.kind === 'auth'
      ? 'Reconnect Facebook and Instagram, then press Retry.'
      : safeMetaMessage((err as Error).message || 'Publishing failed.')
    const retryable = e ? e.kind !== 'permanent' : true
    await setStatus(payload, id, { status: 'failed', lastError: message, retryable })
  }
}
