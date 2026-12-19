'use server'

/**
 * Edits to a video that is already live on YouTube: title, description, tags, hashtags, visibility and thumbnail.
 * Footage and format cannot change (the file on YouTube stays the same). The change goes to YouTube first; the
 * local record is saved only when YouTube accepts it, so the two never drift apart silently.
 */
import { revalidatePath } from 'next/cache'
import type { Payload } from 'payload'
import sharp from 'sharp'

import { isStaff, type MaybeUser } from '@/access'
import { readMediaObject } from '@/lib/footage/storage'
import { storedRefreshToken } from '@/lib/google/connection'
import { googleOAuthProblems, withYoutubeConnection } from '@/lib/google/oauth'
import { getSessionUser } from '@/lib/reporter/session'
import type { Media } from '@/payload-types'

import { setThumbnail, updateVideo } from './api'
import { STUDIO_OFF_MESSAGE, youtubeMaxPrivacy, youtubeStudioEnabled } from './flags'
import { parseHashtags, parseTags } from './postInput'
import { safeError } from './publishPlan'
import type { Result } from './postService'

export type LiveEditInput = {
  id: number
  title: string
  description: string
  tags: string
  hashtags: string
  privacyStatus: 'public' | 'private' | 'unlisted'
  /** 'keep' leaves the YouTube thumbnail as it is; 'set' uploads the media in `thumbnail`. YouTube cannot remove a custom thumbnail. */
  thumbnailAction: 'keep' | 'set'
  thumbnail: number | null
}

const PRIVACY_RANK: Record<string, number> = { private: 0, unlisted: 1, public: 2 }

/** JPEG for thumbnails.set: 1280×720 cover crop, under 2 MB (same rule as the publisher). */
async function thumbnailJpeg(payload: Payload, mediaId: number): Promise<Uint8Array | null> {
  const media = (await payload.findByID({ collection: 'media', id: mediaId, depth: 0, overrideAccess: true, disableErrors: true })) as Media | null
  if (!media?.filename) return null
  const original = await readMediaObject(`${media.prefix || 'images'}/${media.filename}`)
  for (const quality of [88, 80, 70, 60]) {
    const out = await sharp(original).rotate().resize(1280, 720, { fit: 'cover', position: 'centre' }).jpeg({ quality, mozjpeg: true }).toBuffer()
    if (out.length < 2 * 1024 * 1024) return out
  }
  return null
}

export async function updateLiveYoutubePost(input: LiveEditInput): Promise<Result<{ id: number }>> {
  if (!youtubeStudioEnabled()) return { ok: false, error: STUDIO_OFF_MESSAGE }
  const { payload, user } = await getSessionUser()
  if (!user || user.isActive === false || !isStaff(user as unknown as MaybeUser)) return { ok: false, error: 'You do not have permission to do this.' }

  // Reading with the user's own access: a reporter only reaches their own posts.
  const post = await payload.findByID({ collection: 'youtube-posts', id: input.id, depth: 0, user, overrideAccess: false, disableErrors: true })
  if (!post) return { ok: false, error: 'Post not found.' }
  if (post.status !== 'published' || !post.youtubeVideoId) return { ok: false, error: 'Only a post that is live on YouTube can be updated this way.' }

  const title = input.title.trim()
  const description = input.description.trim()
  if (!title || title.length > 100) return { ok: false, error: 'The title must be 1 to 100 characters.' }
  if (!description || description.length > 5000) return { ok: false, error: 'The description must be 1 to 5000 characters.' }
  const tags = parseTags(input.tags)
  const hashtags = parseHashtags(input.hashtags)

  const cap = youtubeMaxPrivacy()
  if ((PRIVACY_RANK[input.privacyStatus] ?? 99) > PRIVACY_RANK[cap]) {
    return { ok: false, error: `Posts can be ${cap} at most right now.` }
  }

  let refreshToken: string | null
  try {
    refreshToken = await storedRefreshToken(payload)
  } catch {
    return { ok: false, error: 'The stored YouTube connection cannot be read; reconnect it.' }
  }
  if (!refreshToken) return { ok: false, error: 'Connect the LokLens YouTube channel first.' }
  const missing = googleOAuthProblems(true)
  if (missing.length) return { ok: false, error: `YouTube is not set up: missing ${missing.join(', ')}.` }

  let jpeg: Uint8Array | null = null
  if (input.thumbnailAction === 'set') {
    if (!input.thumbnail) return { ok: false, error: 'Choose a thumbnail image.' }
    jpeg = await thumbnailJpeg(payload, input.thumbnail)
    if (!jpeg) return { ok: false, error: 'Could not read or convert the thumbnail image.' }
  }

  // Same text YouTube gets on upload: the description with the hashtags on the last line.
  const fullText = [description, hashtags.join(' ')].filter(Boolean).join('\n\n')
  const videoId = post.youtubeVideoId
  try {
    await withYoutubeConnection(refreshToken, async () => {
      await updateVideo(videoId, {
        snippet: {
          title,
          description: fullText,
          tags,
          categoryId: post.categoryId || '25',
          defaultLanguage: post.defaultLanguage || 'hi',
          defaultAudioLanguage: post.defaultLanguage || 'hi',
        },
        status: {
          privacyStatus: input.privacyStatus,
          selfDeclaredMadeForKids: Boolean(post.madeForKids),
          containsSyntheticMedia: Boolean(post.containsSyntheticMedia),
          embeddable: true,
        },
      })
      if (jpeg) await setThumbnail(videoId, jpeg)
    })
  } catch (err) {
    // Nothing is saved locally when YouTube refuses, so the page still shows what is really live.
    return { ok: false, error: `YouTube did not accept the change: ${safeError((err as Error).message)}` }
  }

  const thumbnailId = input.thumbnailAction === 'set' ? input.thumbnail : (post.thumbnail as { id?: number } | number | null | undefined)
  const keptThumb = typeof thumbnailId === 'object' && thumbnailId ? thumbnailId.id : thumbnailId
  await payload.update({
    collection: 'youtube-posts',
    id: post.id,
    data: {
      title,
      description,
      tags,
      hashtags,
      privacyStatus: input.privacyStatus,
      thumbnail: input.thumbnailAction === 'set' ? input.thumbnail : (keptThumb ?? null),
    },
    overrideAccess: true,
    // Narrow flag read by guardYoutubePost: lets this one action change live metadata of a published post. The
    // reporter's ownership and the YouTube result were checked above.
    context: { youtubeLiveEdit: true },
  })

  revalidatePath('/reporter/social')
  return { ok: true, id: post.id }
}
