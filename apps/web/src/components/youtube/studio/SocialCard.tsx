'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'

import footage from '@/components/footage/footage.module.css'
import studio from '@/components/youtube/studio.module.css'
import { retrySocialPublication } from '@/lib/social/actions'
import type { SocialRow } from '@/lib/social/queries'
import { formatIst } from '@/components/youtube/labels'

import s from './redesign.module.css'

const STATUS: Record<SocialRow['status'], { label: string; tone: string }> = {
  pending: { label: 'Pending', tone: 'neutral' },
  uploading: { label: 'Uploading', tone: 'info' },
  processing: { label: 'Processing', tone: 'info' },
  published: { label: 'Published', tone: 'ok' },
  failed: { label: 'Failed', tone: 'bad' },
}

const PLATFORM = {
  facebook: { name: 'Facebook', letters: 'f', cls: s.logoFacebook, account: 'Page' },
  instagram: { name: 'Instagram', letters: 'IG', cls: s.logoInstagram, account: 'Account' },
} as const

/** One Facebook or Instagram publication in My posts, with its own status, link and Retry. */
export function SocialCard({ row }: { row: SocialRow }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const p = PLATFORM[row.platform]
  const st = STATUS[row.status]
  const when = row.publishedAt ?? row.updatedAt

  async function retry() {
    if (busy) return
    setBusy(true)
    setError('')
    const r = await retrySocialPublication(row.id)
    if (!r.ok) {
      setError(r.error)
      setBusy(false)
      return
    }
    router.refresh()
    setBusy(false)
  }

  return (
    <li className={s.postCard}>
      <div className={s.postThumb}>
        {row.thumbnailUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={row.thumbnailUrl} alt="" className={s.postThumbImg} />
        ) : (
          <span className={s.sectionHint}>No thumbnail</span>
        )}
      </div>

      <div className={s.postBody}>
        <div className={s.postTitleRow}>
          <span className={s.postTitle}>{row.title}</span>
          <span className={`${studio.badge} ${studio[st.tone]}`}>{st.label}</span>
        </div>

        <dl className={s.postFacts}>
          <div>
            <dt>Platform</dt>
            <dd>
              <span className={`${s.logo} ${s.logoSmall} ${p.cls}`} aria-hidden="true">
                {p.letters}
              </span>{' '}
              {p.name}
            </dd>
          </div>
          <div>
            <dt>{row.publishedAt ? 'Published' : 'Last updated'}</dt>
            <dd>{formatIst(when)}</dd>
          </div>
          <div>
            <dt>{p.account}</dt>
            <dd>{row.accountName || 'Not connected'}</dd>
          </div>
          <div>
            <dt>Format</dt>
            <dd>{row.postType === 'reel' ? 'Portrait (9:16) · Reel' : 'Landscape (16:9) · Video'}</dd>
          </div>
        </dl>

        {row.status === 'failed' && row.lastError && <p className={s.postError}>Error: {row.lastError}</p>}
        {error && <p className={footage.error}>{error}</p>}

        <div className={s.postActions}>
          {row.url && (
            <a className={footage.buttonSecondary} href={row.url} target="_blank" rel="noopener noreferrer">
              View on {p.name}
            </a>
          )}
          {row.status === 'failed' && (
            <button type="button" className={footage.button} onClick={() => void retry()} disabled={busy}>
              {busy ? 'Retrying…' : `Retry ${p.name}`}
            </button>
          )}
        </div>
      </div>
    </li>
  )
}
