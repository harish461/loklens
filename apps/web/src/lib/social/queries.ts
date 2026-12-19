import type { Payload } from 'payload'

import type { User } from '@/payload-types'

/** A Facebook or Instagram publication row, as My posts shows it. Reads as the user, so access rules apply. */
export type SocialRow = {
  id: number
  groupId: string
  platform: 'facebook' | 'instagram'
  title: string
  status: 'pending' | 'uploading' | 'processing' | 'published' | 'failed'
  postType: 'video' | 'reel'
  lastError: string | null
  url: string | null
  accountName: string | null
  publishedAt: string | null
  updatedAt: string
  thumbnailUrl: string | null
  retryable: boolean
}

type Doc = {
  id: number
  groupId: string
  platform: 'facebook' | 'instagram'
  title: string
  status: SocialRow['status']
  postType: 'video' | 'reel'
  lastError?: string | null
  url?: string | null
  accountName?: string | null
  publishedAt?: string | null
  updatedAt: string
  retryable?: boolean | null
  thumbnail?: { url?: string | null; sizes?: { thumb?: { url?: string | null } } } | number | null
}

/** The reporter's own Facebook and Instagram rows, newest first. */
export async function listSocialRows(payload: Payload, user: User, limit = 50): Promise<SocialRow[]> {
  const res = await payload.find({
    collection: 'social-publications',
    user,
    overrideAccess: false,
    depth: 1,
    limit,
    sort: '-updatedAt',
    pagination: false,
  })
  return (res.docs as unknown as Doc[]).map((d) => {
    const thumb = typeof d.thumbnail === 'object' && d.thumbnail ? d.thumbnail : null
    return {
      id: d.id,
      groupId: d.groupId,
      platform: d.platform,
      title: d.title,
      status: d.status,
      postType: d.postType,
      lastError: d.lastError ?? null,
      url: d.url || null,
      accountName: d.accountName || null,
      publishedAt: d.publishedAt ?? null,
      updatedAt: d.updatedAt,
      thumbnailUrl: thumb?.sizes?.thumb?.url ?? thumb?.url ?? null,
      retryable: Boolean(d.retryable),
    }
  })
}
