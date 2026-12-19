import Link from 'next/link'

import studio from '@/components/youtube/studio.module.css'
import { PRIVACY_LABEL, STATUS_LABEL, STATUS_TONE, formatIst } from '@/components/youtube/labels'
import type { PostRow } from '@/lib/youtube/studioQueries'
import type { SocialRow } from '@/lib/social/queries'

import { PostActions } from './PostActions'
import { SocialCard } from './SocialCard'
import s from './redesign.module.css'

/**
 * My posts: one card per post, with its thumbnail, platform, status, date, account, format, link and actions.
 * Every post in this list is a YouTube post for now; Facebook and Instagram records will use the same card.
 */
export function PostCards({ rows, social, base, channelName }: { rows: PostRow[]; social: SocialRow[]; base: string; channelName: string }) {
  // One list, newest first: YouTube posts and Facebook/Instagram publications together.
  const items = [
    ...rows.map((r) => ({ kind: 'yt' as const, r, t: r.publishedAt ?? r.updatedAt })),
    ...social.map((x) => ({ kind: 'social' as const, x, t: x.publishedAt ?? x.updatedAt })),
  ].sort((a, b) => b.t.localeCompare(a.t))
  if (items.length === 0) return <p className={studio.empty}>No posts yet. Create one from New post.</p>
  return (
    <ul className={s.postList}>
      {items.map((it) => {
        if (it.kind === 'social') return <SocialCard key={`social-${it.x.id}`} row={it.x} />
        const r = it.r
        const editHref = `${base}?tab=edit&id=${r.id}`
        const when = r.publishedAt ?? r.updatedAt
        return (
          <li key={`yt-${r.id}`} className={s.postCard}>
            <div className={s.postThumb}>
              {r.thumbnailUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={r.thumbnailUrl} alt="" className={s.postThumbImg} />
              ) : (
                <span className={s.sectionHint}>No thumbnail</span>
              )}
            </div>

            <div className={s.postBody}>
              <div className={s.postTitleRow}>
                <Link href={editHref} className={s.postTitle}>
                  {r.title}
                </Link>
                <span className={`${studio.badge} ${studio[STATUS_TONE[r.status]]}`}>{STATUS_LABEL[r.status]}</span>
              </div>

              <dl className={s.postFacts}>
                <div>
                  <dt>Platform</dt>
                  <dd>
                    <span className={`${s.logo} ${s.logoSmall} ${s.logoYouTube}`} aria-hidden="true">
                      YT
                    </span>{' '}
                    YouTube
                  </dd>
                </div>
                <div>
                  <dt>Visibility</dt>
                  <dd>{PRIVACY_LABEL[r.privacyStatus] ?? r.privacyStatus}</dd>
                </div>
                <div>
                  <dt>{r.publishedAt ? 'Published' : 'Last updated'}</dt>
                  <dd>{formatIst(when)}</dd>
                </div>
                <div>
                  <dt>Account</dt>
                  <dd>{channelName || 'Not connected'}</dd>
                </div>
                <div>
                  <dt>Format</dt>
                  <dd>{r.postType === 'short' ? 'Portrait (9:16) · Short' : 'Landscape (16:9) · Video'}</dd>
                </div>
              </dl>

              {r.status === 'failed' && r.lastError && <p className={s.postError}>Error: {r.lastError}</p>}
              {r.status === 'draft' && r.reviewNote && <p className={s.sectionHint}>Note: {r.reviewNote}</p>}

              <PostActions id={r.id} status={r.status} editHref={editHref} viewHref={r.youtubeUrl} />
            </div>
          </li>
        )
      })}
    </ul>
  )
}
