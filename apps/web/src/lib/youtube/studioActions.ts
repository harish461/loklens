'use server'

/**
 * YouTube Studio post actions for /admin/youtube. Each call re-checks the session (active editor or admin) and
 * the kill switch, then runs the post service as that user.
 */
import { revalidatePath } from 'next/cache'

import { isStaff, type MaybeUser } from '@/access'
import { getSessionUser } from '@/lib/reporter/session'
import type { User } from '@/payload-types'

import { STUDIO_OFF_MESSAGE, youtubeStudioEnabled } from './flags'
import type { PostFormInput, ReviewChecklist } from './postInput'
import { changePostStatus, savePost, type PostAction, type Result } from './postService'

/** Staff (editors, admins, reporters). What each may do to which post is enforced by the rules, not here. */
async function staff() {
  if (!youtubeStudioEnabled()) return { error: STUDIO_OFF_MESSAGE }
  const { payload, user } = await getSessionUser()
  if (!user || user.isActive === false || !isStaff(user as unknown as MaybeUser)) return { error: 'You do not have permission to do this.' }
  return { payload, user: user as User }
}

const PATHS = ['/admin/youtube', '/reporter/social'] as const

export async function saveYoutubePost(input: PostFormInput & { id?: number | null }): Promise<Result<{ id: number; status: string }>> {
  const s = await staff()
  if ('error' in s) return { ok: false, error: s.error as string }
  const r = await savePost(s.payload, s.user, input)
  PATHS.forEach((p) => revalidatePath(p))
  return r
}

export async function youtubePostAction(
  id: number,
  action: PostAction,
  opts: { note?: string; checklist?: ReviewChecklist } = {},
): Promise<Result<{ status: string }>> {
  const s = await staff()
  if ('error' in s) return { ok: false, error: s.error as string }
  const r = await changePostStatus(s.payload, s.user, id, action, opts)
  PATHS.forEach((p) => revalidatePath(p))
  return r
}
