'use client'

/**
 * "Send to review": the thumbnail and article image go to the media library, the article is saved as a draft in
 * the Review Queue, both videos go to footage storage, and a YouTube post for each is submitted for an admin's
 * approval (unlisted by default). Each finished part is remembered, so "Try again" continues where it stopped.
 */
import { CheckCircle2, ExternalLink, RotateCcw, Send } from 'lucide-react'
import Link from 'next/link'
import { useRef, useState } from 'react'

import { YT_LIMITS } from '@/access/youtubeLimits'
import { createAiArticleDraft } from '@/lib/video-studio/actions'
import { utf8Bytes } from '@/lib/video-studio/format'
import { cleanLine, planProblems } from '@/lib/video-studio/plan'
import type { OutputFormat, StoryPlan } from '@/lib/video-studio/types'
import { uploadFootage, uploadImage } from '@/lib/video-studio/upload'
import { saveYoutubePost, youtubePostAction } from '@/lib/youtube/studioActions'

import type { Drafts, Outputs, YtDraft } from './StudioApp'
import styles from './studio.module.css'
import { Notice, StepList, cx, type StepStatus } from './ui'

type SendStep = 'images' | 'article' | 'full' | 'short' | 'posts'
const NAMES: Record<SendStep, string> = {
  images: 'Thumbnail and article image',
  article: 'Article draft for the Review Queue',
  full: 'Upload the full video',
  short: 'Upload the Short',
  posts: 'YouTube posts, sent for review',
}
const ORDER = Object.keys(NAMES) as SendStep[]

interface Ids {
  thumbnailId?: number
  imageId?: number
  articleId?: number
  fullFootageId?: number
  fullUploaded?: boolean
  shortFootageId?: number
  shortUploaded?: boolean
  fullPostId?: number
  fullSubmitted?: boolean
  shortPostId?: number
  shortSubmitted?: boolean
}

const LABEL: Record<OutputFormat, string> = { full: 'The full video', short: 'The Short' }

export function draftProblems(drafts: Drafts): string[] {
  const out: string[] = []
  for (const f of ['full', 'short'] as const) {
    const d: YtDraft = drafts[f]
    if (!d.title.trim()) out.push(`${LABEL[f]} needs a YouTube title.`)
    if (d.title.trim().length > YT_LIMITS.titleChars) out.push(`${LABEL[f]}'s title is longer than ${YT_LIMITS.titleChars} characters.`)
    if (utf8Bytes(d.description) > YT_LIMITS.descriptionBytes) out.push(`${LABEL[f]}'s description is too long.`)
    if (d.hashtags.split(/[\s,]+/).filter(Boolean).length > YT_LIMITS.hashtags) out.push(`${LABEL[f]} has more than ${YT_LIMITS.hashtags} hashtags.`)
  }
  return out
}

/** "ai-video-20261204-1530" in India time, for file names. */
function stamp(): string {
  const d = new Date(Date.now() + 330 * 60_000).toISOString()
  return `ai-video-${d.slice(0, 10).replace(/-/g, '')}-${d.slice(11, 16).replace(':', '')}`
}

export function SendPanel({ plan, outputs, drafts, handoffBlocked, onSent }: { plan: StoryPlan; outputs: Outputs; drafts: Drafts; handoffBlocked: string | null; onSent: () => void }) {
  const idsRef = useRef<Ids>({})
  const [ids, setIds] = useState<Ids>({})
  const [steps, setSteps] = useState<Record<SendStep, { status: StepStatus; progress?: number; note?: string }>>(
    () => Object.fromEntries(ORDER.map((s) => [s, { status: 'pending' }])) as Record<SendStep, { status: StepStatus }>,
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const hasArticle = plan.article.paragraphs.length >= 2

  const problems = [...planProblems(plan), ...draftProblems(drafts)]
  const blocked = handoffBlocked ?? (problems.length ? problems[0] : null)

  async function send() {
    const saved = idsRef.current
    const save = (patch: Partial<Ids>) => {
      Object.assign(saved, patch)
      setIds({ ...saved })
    }
    const mark = (s: SendStep, status: StepStatus, progress?: number, note?: string) =>
      setSteps((x) => ({ ...x, [s]: { status, progress, note: note ?? (progress !== undefined ? `${Math.round(progress * 100)}%` : undefined) } }))
    let current: SendStep = 'images'
    const name = stamp()
    const alt = cleanLine(plan.headline, 240) || 'लोकलेंस न्यूज़ वीडियो'
    const notes = [
      "Made by the AI Video Studio from the reporter's video. Check names, numbers, places and quotes before approving.",
      plan.reporterName ? `Reporter: ${plan.reporterName}` : '',
    ]
      .filter(Boolean)
      .join('\n')
    setBusy(true)
    setError(null)
    try {
      mark('images', 'active')
      if (!saved.thumbnailId) save({ thumbnailId: await uploadImage(outputs.thumbnail.blob, `${name}-thumbnail.jpg`, alt) })
      if (!saved.imageId) save({ imageId: await uploadImage(outputs.image.blob, `${name}-image.jpg`, alt) })
      mark('images', 'done')

      current = 'article'
      if (hasArticle) {
        mark('article', 'active')
        if (!saved.articleId) {
          const r = await createAiArticleDraft({ ...plan.article, categorySlug: plan.categorySlug, location: plan.location, featuredImage: saved.imageId })
          if (!r.ok) throw new Error(r.error)
          save({ articleId: r.id })
        }
        mark('article', 'done')
      } else {
        mark('article', 'skipped', undefined, 'The AI wrote no article for this video.')
      }

      for (const f of ['full', 'short'] as const) {
        current = f
        const out = outputs[f]
        const uploaded = f === 'full' ? saved.fullUploaded : saved.shortUploaded
        const resumeId = f === 'full' ? saved.fullFootageId : saved.shortFootageId
        const keep = (id: number, finished: boolean) =>
          save(f === 'full' ? { fullFootageId: id, fullUploaded: finished } : { shortFootageId: id, shortUploaded: finished })
        mark(f, 'active', 0)
        if (!uploaded) {
          const id = await uploadFootage(
            {
              blob: out.blob,
              filename: `${name}-${f}.${out.extension}`,
              title: drafts[f].title,
              notes,
              hashtags: drafts[f].hashtags,
              imageId: saved.thumbnailId ?? null,
              facts: { durationSeconds: out.durationSec, width: out.width, height: out.height },
            },
            { resumeId, onStarted: (footageId) => keep(footageId, false), onProgress: (p) => mark(f, 'active', p) },
          )
          keep(id, true)
        }
        mark(f, 'done')
      }

      current = 'posts'
      mark('posts', 'active')
      for (const f of ['full', 'short'] as const) {
        if (f === 'full' ? saved.fullSubmitted : saved.shortSubmitted) continue
        const d = drafts[f]
        const r = await saveYoutubePost({
          id: (f === 'full' ? saved.fullPostId : saved.shortPostId) ?? null,
          postType: f === 'full' ? 'video' : 'short',
          footage: f === 'full' ? saved.fullFootageId : saved.shortFootageId,
          article: saved.articleId ?? null,
          thumbnail: f === 'full' ? (saved.thumbnailId ?? null) : null,
          title: d.title,
          description: d.description,
          tags: d.tags,
          hashtags: d.hashtags,
          privacyStatus: 'unlisted',
          publishAtIst: '',
          notifySubscribers: true,
          madeForKids: false,
          containsSyntheticMedia: false,
        })
        if (!r.ok) throw new Error(`${LABEL[f]}: ${r.error}`)
        save(f === 'full' ? { fullPostId: r.id } : { shortPostId: r.id })
        const s = await youtubePostAction(r.id, 'submit')
        if (!s.ok) throw new Error(`${LABEL[f]}: ${s.error}`)
        save(f === 'full' ? { fullSubmitted: true } : { shortSubmitted: true })
      }
      mark('posts', 'done')
      setDone(true)
      onSent()
    } catch (err) {
      console.error('[video-studio] send', err)
      mark(current, 'error')
      setError((err as Error).message || 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const started = Object.keys(ids).length > 0

  return (
    <section className={styles.card} aria-labelledby="vs-send">
      <h2 id="vs-send" className={styles.cardTitle}>
        <Send size={18} aria-hidden /> Send to review
      </h2>
      {done ? (
        <div className={styles.stack}>
          <Notice tone="ok">
            <p>Sent. The two YouTube posts wait in YouTube Studio → Review{ids.articleId ? ', and the article waits in the Review Queue' : ''}. Nothing is public yet.</p>
          </Notice>
          <div className={styles.row}>
            <Link className={cx(styles.btn, styles.btnBlue)} href="/admin/youtube?tab=review">
              Open YouTube review <ExternalLink size={14} aria-hidden />
            </Link>
            {ids.articleId ? (
              <Link className={styles.btn} href={`/admin/collections/articles/${ids.articleId}`}>
                Open the article <ExternalLink size={14} aria-hidden />
              </Link>
            ) : null}
          </div>
        </div>
      ) : (
        <div className={styles.stack}>
          <p className={cx(styles.small, styles.muted)} style={{ margin: 0 }}>
            Uploads both videos and creates a YouTube post for each (unlisted) and {hasArticle ? 'an article draft' : 'no article'}. An admin checks and approves
            them before anything goes public.
          </p>
          {started || busy ? <StepList steps={ORDER.map((id) => ({ id, name: NAMES[id], ...steps[id] }))} /> : null}
          {error ? <Notice tone="error">{error}</Notice> : null}
          {blocked ? <Notice tone="warn">{blocked}</Notice> : null}
          <button type="button" className={cx(styles.btn, styles.btnPrimary, styles.btnLarge)} disabled={busy || Boolean(blocked)} onClick={() => void send()}>
            {error ? <RotateCcw size={16} aria-hidden /> : <CheckCircle2 size={16} aria-hidden />}
            {busy ? 'Sending…' : error ? 'Try again' : 'Send to review'}
          </button>
        </div>
      )}
    </section>
  )
}
