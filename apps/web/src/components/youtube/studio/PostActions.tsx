'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'

import footage from '@/components/footage/footage.module.css'
import { youtubePostAction } from '@/lib/youtube/studioActions'
import { reporterCanCancel, reporterCanEdit, reporterCanRetry } from '@/lib/youtube/studioRules'

import s from './redesign.module.css'

/** Actions on one of the reporter's posts. Only the actions allowed for its status are shown; the server checks again. */
export function PostActions({ id, status, editHref, viewHref }: { id: number; status: string; editHref: string; viewHref: string | null }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [error, setError] = useState('')

  function run(action: 'publish' | 'cancel', confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return
    setError('')
    start(async () => {
      const r = await youtubePostAction(id, action)
      if (!r.ok) setError(r.error)
      router.refresh()
    })
  }

  return (
    <div className={s.postActions}>
      {viewHref && (
        <a href={viewHref} target="_blank" rel="noopener noreferrer" className={footage.buttonSecondary}>
          View on YouTube
        </a>
      )}
      {reporterCanEdit(status) && (
        <Link href={editHref} className={footage.buttonSecondary}>
          Edit
        </Link>
      )}
      {reporterCanRetry(status) && (
        <button type="button" className={footage.buttonSecondary} disabled={pending} onClick={() => run('publish')}>
          {pending ? 'Retrying…' : 'Retry'}
        </button>
      )}
      {reporterCanCancel(status) && (
        <button
          type="button"
          className={footage.buttonSecondary}
          disabled={pending}
          onClick={() => run('cancel', 'Delete this post? It stays in your list as cancelled. The YouTube video is not removed.')}
        >
          Delete
        </button>
      )}
      {error && <span className={footage.error}>{error}</span>}
    </div>
  )
}
