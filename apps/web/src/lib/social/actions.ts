'use server'

/**
 * Reporter actions for Facebook and Instagram publishing. Each call re-checks the reporter session. The reporter
 * may read only the footage they can read (the footage rules decide that); they cannot choose another reporter's
 * video or publish to a platform that is not connected.
 */
import { revalidatePath } from 'next/cache'
import { after } from 'next/server'
import { randomBytes } from 'node:crypto'

import { metaStatus } from '@/lib/meta/connection'
import { checkReporter } from '@/lib/reporter/session'
import { STUDIO_OFF_MESSAGE, isProductionEnvironment, youtubeStudioEnabled } from '@/lib/youtube/flags'

import { runPublication } from './publish'

export type SocialPlatform = 'facebook' | 'instagram'

export type SocialResult = { ok: true; groupId: string; ids: number[] } | { ok: false; error: string }

const PATH = '/reporter/social'

/** Create one row per selected platform for this video, then publish them independently, after the response. */
export async function submitSocialPublications(input: {
  footageId: number
  platforms: SocialPlatform[]
  postType: 'video' | 'reel'
  title: string
  description: string
  hashtags: string[]
}): Promise<SocialResult> {
  if (!youtubeStudioEnabled()) return { ok: false, error: STUDIO_OFF_MESSAGE }
  const check = await checkReporter()
  if (!check.ok) return { ok: false, error: 'Sign in as a reporter to publish.' }
  const { payload, user } = check.session

  // This release publishes to YouTube and Instagram only; Facebook comes later.
  if (input.platforms.includes('facebook' as SocialPlatform)) return { ok: false, error: 'Facebook publishing is not part of this release.' }
  const platforms = [...new Set(input.platforms)].filter((p): p is 'instagram' => p === 'instagram')
  if (platforms.length === 0) return { ok: false, error: 'Select Instagram.' }
  const title = input.title.trim()
  const description = input.description.trim()
  if (!title || title.length > 200) return { ok: false, error: 'The title must be 1 to 200 characters.' }
  if (!description || description.length > 5000) return { ok: false, error: 'The description must be 1 to 5000 characters.' }
  if (input.postType !== 'video' && input.postType !== 'reel') return { ok: false, error: 'Choose a video format.' }
  // Instagram publishes Reels only: the video must be vertical (9:16).
  if (platforms.includes('instagram') && input.postType !== 'reel') {
    return { ok: false, error: 'Instagram needs a vertical (9:16) video. Choose Portrait, or leave Instagram out.' }
  }

  // The API cannot make an Instagram Reel private, so outside production Instagram stays off unless the owner allows a test.
  if (platforms.includes('instagram') && !isProductionEnvironment() && process.env.META_ALLOW_INSTAGRAM_DEV !== 'true') {
    return { ok: false, error: 'Instagram publishing is off on this server: Instagram cannot keep a Reel private through the API.' }
  }

  // The reporter must be able to read this footage (the footage rules). Reading it as the user enforces that.
  const footage = await payload.findByID({ collection: 'footage', id: input.footageId, depth: 0, user, overrideAccess: false, disableErrors: true })
  if (!footage || footage.uploadStatus !== 'uploaded') return { ok: false, error: 'Choose a video that has finished uploading.' }

  const status = await metaStatus(payload)
  if (!status.igConnected) return { ok: false, error: 'Connect the Instagram account first.' }

  const groupId = randomBytes(12).toString('hex')
  const ids: number[] = []
  for (const platform of platforms) {
    const row = await payload.create({
      collection: 'social-publications',
      overrideAccess: true,
      data: {
        groupId,
        platform,
        requestedBy: user.id as number,
        footage: input.footageId,
        title,
        description,
        hashtags: input.hashtags.slice(0, 15),
        postType: platform === 'instagram' ? 'reel' : input.postType,
        status: 'pending',
        attempts: 0,
        retryable: false,
      },
    })
    ids.push(row.id as number)
  }

  // Publish after the response. Each platform runs on its own; one failing does not stop the others.
  after(async () => {
    await Promise.allSettled(ids.map((id) => runPublication(payload, id)))
  })
  revalidatePath(PATH)
  return { ok: true, groupId, ids }
}

/** Retry one failed platform only. The other platforms of the same video are not uploaded again. */
export async function retrySocialPublication(id: number): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!youtubeStudioEnabled()) return { ok: false, error: STUDIO_OFF_MESSAGE }
  const check = await checkReporter()
  if (!check.ok) return { ok: false, error: 'Sign in as a reporter to publish.' }
  const { payload, user } = check.session

  // Read as the reporter: the access rules show only their own rows.
  const row = await payload.findByID({ collection: 'social-publications', id, depth: 0, user, overrideAccess: false, disableErrors: true })
  if (!row) return { ok: false, error: 'Post not found.' }
  if (row.status !== 'failed') return { ok: false, error: 'Only a failed platform can be retried.' }

  await payload.update({ collection: 'social-publications', id, data: { status: 'pending', lastError: '' }, overrideAccess: true })
  after(async () => {
    await runPublication(payload, id)
  })
  revalidatePath(PATH)
  return { ok: true }
}
