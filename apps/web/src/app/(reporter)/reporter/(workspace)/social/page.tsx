import { Plus, Share2 } from 'lucide-react'
import type { Metadata } from 'next'
import Link from 'next/link'

import adminStyles from '@/components/admin/articlesAdmin.module.css'
import footageStyles from '@/components/footage/footage.module.css'
import { PostCards } from '@/components/youtube/studio/PostCards'
import { ReporterUploadForm, type ExistingPost } from '@/components/youtube/ReporterUploadForm'
import { YouTubeConnectPanel } from '@/components/youtube/YouTubeConnectPanel'
import ys from '@/components/youtube/studio.module.css'
import { connectionStatus, readPending } from '@/lib/google/connection'
import { metaStatus } from '@/lib/meta/connection'
import { listSocialRows } from '@/lib/social/queries'
import { requireReporter } from '@/lib/reporter/session'
import { STUDIO_OFF_MESSAGE, youtubeMaxPrivacy, youtubeStudioEnabled } from '@/lib/youtube/flags'
import { listPosts, postDetail } from '@/lib/youtube/studioQueries'

export const metadata: Metadata = { title: 'Social Media Studio' }

const BASE = '/reporter/social'
type Tab = 'posts' | 'edit'

function param(sp: Record<string, string | string[] | undefined>, key: string): string | undefined {
  const v = sp[key]
  const s = Array.isArray(v) ? v[0] : v
  return typeof s === 'string' && s.trim() ? s.trim() : undefined
}

/** Splits a saved list ("a, b" or "#a #b") into its items. */
const listOf = (text: string, sep: RegExp): string[] => text.split(sep).map((t) => t.trim()).filter(Boolean)

/** Short, safe messages for the connect results (no internal detail reaches the page). */
const META_NOTE: Record<string, string> = {
  ok: 'Facebook and Instagram are connected.',
  denied: 'The Facebook connection was cancelled.',
  state: 'The connection link has expired. Try Connect again.',
  signin: 'Sign in as a reporter to connect.',
  setup: 'Facebook and Instagram are not set up on this server yet.',
  nopage: 'Facebook did not share a Page. On the Facebook screen, choose Edit settings, select the LokLens News Page and its Instagram account, then Continue.',
  https: 'Instagram login needs an https address, so this cannot finish on localhost. Test it on dev.loklensnews.com.',
  failed: 'Could not connect Facebook and Instagram. Try again, or ask the developer to check the setup.',
}

/**
 * Reporter Social Media Studio (api-contract §9). Two sections only:
 *   ?tab=posts (default)   My posts: YouTube, Facebook and Instagram publications in one list
 *   ?tab=edit              New post: choose platforms and format, upload, fill in details, publish
 *   ?tab=edit&id=          Edit post: the same form, prefilled from the saved post
 * Every read and write runs as the reporter, so the rules decide what they can see.
 */
export default async function ReporterSocialStudioPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireReporter()
  const { payload, user } = session
  const sp = await searchParams
  const tab: Tab = param(sp, 'tab') === 'edit' ? 'edit' : 'posts'
  const postId = Number(param(sp, 'id')) || null
  const enabled = youtubeStudioEnabled()
  const metaParam = param(sp, 'meta')
  const metaNote = metaParam ? (META_NOTE[metaParam.split('&')[0]] ?? null) : null

  const tabs: { key: Tab; label: string; href: string }[] = [
    { key: 'posts', label: 'My posts', href: BASE },
    { key: 'edit', label: postId && tab === 'edit' ? 'Edit post' : 'New post', href: `${BASE}?tab=edit` },
  ]

  let body: React.ReactNode
  if (!enabled) {
    body = <p className={footageStyles.off}>{STUDIO_OFF_MESSAGE}</p>
  } else if (tab === 'edit' && !postId) {
    const [status, waiting, meta] = await Promise.all([connectionStatus(payload), readPending(payload, user.id as number), metaStatus(payload)])
    body = (
      <>
        <YouTubeConnectPanel status={status} choices={waiting?.channels ?? []} message={param(sp, 'connect')} />
        <ReporterUploadForm
          base={BASE}
          publicAllowed={youtubeMaxPrivacy() === 'public'}
          connected={status.connected}
          channelTitle={status.channelTitle}
          meta={{ connected: meta.connected, igConnected: meta.igConnected, pageName: meta.pageName, igUsername: meta.igUsername }}
        />
      </>
    )
  } else if (tab === 'edit') {
    const [post, status, waiting, meta] = await Promise.all([
      postDetail(payload, user, postId as number),
      connectionStatus(payload),
      readPending(payload, user.id as number),
      metaStatus(payload),
    ])
    if (!post) {
      body = <p className={ys.empty}>Post not found.</p>
    } else {
      const existing: ExistingPost = {
        id: post.id,
        status: post.status,
        postType: post.form.postType,
        title: post.form.title,
        description: post.form.description,
        tags: listOf(post.form.tags, /,/),
        hashtags: listOf(post.form.hashtags, /\s+/),
        privacyStatus: post.form.privacyStatus,
        footageId: post.form.footage,
        footageTitle: post.footage?.title ?? null,
        thumbnailId: post.form.thumbnail,
        thumbnailUrl: post.thumbnailUrl,
        lastError: post.lastError,
        youtubeUrl: post.youtubeUrl,
      }
      body = (
        <>
          <YouTubeConnectPanel status={status} choices={waiting?.channels ?? []} message={param(sp, 'connect')} />
          <ReporterUploadForm
            key={post.id}
            base={BASE}
            publicAllowed={youtubeMaxPrivacy() === 'public'}
            connected={status.connected}
            channelTitle={status.channelTitle}
            meta={{ connected: meta.connected, igConnected: meta.igConnected, pageName: meta.pageName, igUsername: meta.igUsername }}
            existing={existing}
          />
        </>
      )
    }
  } else {
    const [rows, status, social] = await Promise.all([listPosts(payload, user, { limit: 50 }), connectionStatus(payload), listSocialRows(payload, user, 50)])
    body = <PostCards rows={rows} social={social} base={BASE} channelName={status.channelTitle} />
  }

  return (
    <div className={adminStyles.pageShell}>
      <header className={adminStyles.pageHeader}>
        <div className={adminStyles.titleGroup}>
          <span className={adminStyles.titleIcon}>
            <Share2 size={20} />
          </span>
          <div>
            <h1 className={adminStyles.pageTitle}>Social Media Studio</h1>
            <p className={adminStyles.pageSubtitle}>Publish a video to YouTube and Instagram, and follow every post here.</p>
          </div>
        </div>
        <Link href={`${BASE}?tab=edit`} className={adminStyles.primaryLimeBtn}>
          <Plus size={16} /> New post
        </Link>
      </header>
      <nav style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }} aria-label="Social Media Studio sections">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={t.href}
            className={`${adminStyles.statusTabPill} ${tab === t.key ? adminStyles.statusTabPillActive : ''}`}
            aria-current={tab === t.key ? 'page' : undefined}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {metaNote && (
        <p className={footageStyles.status} role="status" style={{ marginBottom: 12 }}>
          {metaNote}
          {metaParam?.startsWith('ok&page=') && ` Account: @${decodeURIComponent(metaParam.slice('ok&page='.length))}.`}
        </p>
      )}
      <section className={adminStyles.cardSurface}>{body}</section>
    </div>
  )
}
