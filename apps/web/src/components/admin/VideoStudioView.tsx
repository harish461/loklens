/**
 * /admin/video-studio (editors and admins): the AI Video Studio (docs/ai-video-studio.md). One reporter video in;
 * the AI writes the story and this browser makes the full video, a Short, a thumbnail and an article draft,
 * which go to review. The role is checked here; the AI route and every hand-off action check it again.
 */
import { Clapperboard } from 'lucide-react'
import { redirect } from 'next/navigation'
import type { AdminViewServerProps } from 'payload'

import { isEditorOrAdmin, type MaybeUser } from '@/access'
import { StudioApp } from '@/components/video-studio/StudioApp'
import styles from '@/components/video-studio/studio.module.css'
import { footageStorageProblems } from '@/lib/footage/storage'
import { studioMaxMinutes } from '@/lib/video-studio/config'
import { geminiConfigured } from '@/lib/video-studio/gemini'
import { youtubeStudioEnabled } from '@/lib/youtube/flags'
import type { User } from '@/payload-types'

import { adminShell } from './ReviewViews'

export async function VideoStudioView(props: AdminViewServerProps) {
  const user = props.initPageResult?.req.user as User | null | undefined
  if (!user || !props.initPageResult?.permissions?.canAccessAdmin) redirect('/admin/login?redirect=%2Fadmin%2Fvideo-studio')
  if (!isEditorOrAdmin(user as unknown as MaybeUser) || user.isActive === false) redirect('/admin')

  // Results can only be sent when YouTube Studio and footage storage are set up on this site.
  const handoffBlocked = !youtubeStudioEnabled()
    ? 'Sending is off: YouTube Studio is not switched on for this site. You can still make and download the videos.'
    : footageStorageProblems().length
      ? 'Sending is off: footage storage is not set up on this site. You can still make and download the videos.'
      : null

  return adminShell(
    props,
    <div className={styles.root}>
      <header className={styles.header}>
        <div className={styles.titleGroup}>
          <span className={styles.titleIcon} aria-hidden>
            <Clapperboard size={22} />
          </span>
          <div>
            <h1 className={styles.title}>AI Video Studio</h1>
            <p className={styles.subtitle}>Upload the reporter&apos;s video. The AI makes the news video, a Short, a thumbnail and an article for review.</p>
          </div>
        </div>
      </header>
      <StudioApp aiReady={geminiConfigured()} handoffBlocked={handoffBlocked} maxMinutes={studioMaxMinutes()} />
    </div>,
  )
}
