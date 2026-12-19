'use client'

/**
 * Reporter Social Media Studio form, used for New post and for editing a post (same layout for both).
 * The reporter picks platforms and a video format, uploads the video and an optional thumbnail (both previewed),
 * fills in the details, and confirms before publishing.
 * Editing a draft, approved or failed post prefills everything; saving and publishing sends it to YouTube.
 * A live (published) post keeps its video and format; its title, description, tags, hashtags, visibility and
 * thumbnail can be changed, and the changes are sent to the YouTube video. Cancelled posts are read-only.
 * Only YouTube publishes for now. Videos are published as Private in development (the server sets the limit).
 */
import { useRouter } from 'next/navigation'
import { useRef, useState, type FormEvent } from 'react'

import footage from '@/components/footage/footage.module.css'
import { STATUS_LABEL } from '@/components/youtube/labels'
import { saveYoutubePost, youtubePostAction } from '@/lib/youtube/studioActions'
import { submitSocialPublications } from '@/lib/social/actions'
import { updateLiveYoutubePost } from '@/lib/youtube/liveEditActions'
import {
  DESCRIPTION_MAX,
  FORMATS,
  PLATFORMS,
  TITLE_MAX,
  checkFormat,
  checkVideoFile,
  postTypeFor,
  reporterCanChangeDetails,
  type PlatformKey,
  type VideoFormat,
} from '@/lib/youtube/studioRules'

import { readFacts, uploadThumbnail, uploadVideo, type Facts } from './reporterUpload'
import { FormatPicker } from './studio/FormatPicker'
import { PlatformCards } from './studio/PlatformCards'
import { TagInput } from './studio/TagInput'
import { ThumbnailPicker } from './studio/ThumbnailPicker'
import { VideoPicker } from './studio/VideoPicker'
import { VisibilityPicker, type Visibility } from './studio/VisibilityPicker'
import s from './studio/redesign.module.css'

/** A saved post, as the edit screen receives it from the server. */
export type ExistingPost = {
  id: number
  status: string
  postType: string
  title: string
  description: string
  tags: string[]
  hashtags: string[]
  privacyStatus: string
  footageId: number | null
  footageTitle: string | null
  thumbnailId: number | null
  thumbnailUrl: string | null
  lastError: string | null
  youtubeUrl: string | null
}

const formatOf = (postType: string): VideoFormat => (postType === 'short' ? 'portrait' : 'landscape')
const visibilityOf = (privacy: string): Visibility => (privacy === 'public' ? 'public' : 'private')

export function ReporterUploadForm({
  base,
  publicAllowed,
  connected,
  channelTitle,
  meta,
  existing = null,
}: {
  base: string
  publicAllowed: boolean
  connected: boolean
  channelTitle: string
  meta: { connected: boolean; igConnected: boolean; pageName: string; igUsername: string }
  existing?: ExistingPost | null
}) {
  const router = useRouter()
  const locked = existing ? !reporterCanChangeDetails(existing.status) : false
  const live = existing?.status === 'published'

  const [platforms, setPlatforms] = useState<PlatformKey[]>(connected ? ['youtube'] : [])
  const [format, setFormat] = useState<VideoFormat | null>(existing ? formatOf(existing.postType) : null)
  const [visibility, setVisibility] = useState<Visibility>(existing ? visibilityOf(existing.privacyStatus) : 'private')
  const [video, setVideo] = useState<File | null>(null)
  const [videoError, setVideoError] = useState('')
  const [facts, setFacts] = useState<Facts | null>(null)
  const [reading, setReading] = useState(false)
  const pickCount = useRef(0)
  const [thumb, setThumb] = useState<File | null>(null)
  const [thumbCleared, setThumbCleared] = useState(false)
  const [title, setTitle] = useState(existing?.title ?? '')
  const [description, setDescription] = useState(existing?.description ?? '')
  const [tags, setTags] = useState<string[]>(existing?.tags ?? [])
  const [hashtags, setHashtags] = useState<string[]>(existing?.hashtags ?? [])
  const [problems, setProblems] = useState<string[]>([])
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState('')
  const [sent, setSent] = useState(0)
  const [error, setError] = useState('')

  // Platforms, format and video: fixed once the post is locked (and for a live post, which keeps its video).
  const offVideo = busy || locked || live
  // Title, description, tags, hashtags, visibility, thumbnail: editable while a live post's details can change.
  const offMeta = busy || (locked && !live)

  function togglePlatform(key: PlatformKey) {
    setConfirming(false)
    setPlatforms((cur) => (cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]))
  }

  async function pickVideo(f: File | null) {
    const mine = ++pickCount.current
    setConfirming(false)
    setProblems([])
    setVideoError('')
    setFacts(null)
    if (!f) {
      setVideo(null)
      setReading(false)
      return
    }
    const bad = checkVideoFile(f)
    if (bad) {
      setVideo(null)
      setReading(false)
      setVideoError(bad)
      return
    }
    setVideo(f)
    setReading(true)
    const info = await readFacts(f).catch(() => null)
    if (mine !== pickCount.current) return // a newer file was chosen while this one was read
    setFacts(info)
    setReading(false)
  }

  function collectProblems(): string[] {
    const p: string[] = []
    if (!live) {
      if (platforms.includes('youtube') && !connected) p.push('Connect the LokLens YouTube channel first.')
      if (platforms.length === 0) p.push('Select at least one platform.')
      if (!format) p.push('Choose a video format.')
      if (!video && !existing?.footageId) p.push('Choose a video file.')
      else if (video && reading) p.push('The video is still being read. Try again in a moment.')
      else if (video && format) {
        const fit = checkFormat(format, facts?.width ?? null, facts?.height ?? null)
        if (fit) p.push(fit)
      }
    }
    if (!title.trim()) p.push('Enter a title.')
    if (!description.trim()) p.push('Enter a description.')
    return p
  }

  function review(e: FormEvent) {
    e.preventDefault()
    if (busy || locked && !live) return
    const p = collectProblems()
    setProblems(p)
    setError('')
    setConfirming(p.length === 0)
  }

  /** A live post: send the details to YouTube, then save them here. */
  async function saveLive() {
    if (busy || !existing) return
    setBusy(true)
    setConfirming(false)
    setError('')
    const fail = (message: string) => {
      setError(message)
      setStep('')
      setBusy(false)
    }

    let thumbId: number | null = existing.thumbnailId
    let thumbAction: 'keep' | 'set' = 'keep'
    if (thumb) {
      setStep('Uploading thumbnail…')
      const up = await uploadThumbnail(thumb, title)
      if (!up.ok) return fail(up.error)
      thumbId = up.value
      thumbAction = 'set'
    }

    setStep('Updating the video on YouTube…')
    const r = await updateLiveYoutubePost({
      id: existing.id,
      title: title.trim(),
      description: description.trim(),
      tags: tags.join(', '),
      hashtags: hashtags.join(' '),
      privacyStatus: visibility,
      thumbnailAction: thumbAction,
      thumbnail: thumbId,
    })
    if (!r.ok) return fail(r.error)
    router.replace(`${base}?tab=posts`)
  }

  async function publish() {
    if (busy || locked || !format) return
    setBusy(true)
    setConfirming(false)
    setError('')
    setSent(0)
    const fail = (message: string) => {
      setError(message)
      setStep('')
      setBusy(false)
    }
    const wantYoutube = platforms.includes('youtube')
    const wantSocial = platforms.filter((k): k is 'facebook' | 'instagram' => k === 'facebook' || k === 'instagram')

    // Keep the saved thumbnail unless the reporter replaced or removed it.
    let imageId: number | null = thumbCleared ? null : (existing?.thumbnailId ?? null)
    if (thumb) {
      setStep('Uploading thumbnail…')
      const up = await uploadThumbnail(thumb, title)
      if (!up.ok) return fail(up.error)
      imageId = up.value
    }

    // Keep the saved video unless a new file was chosen.
    let footageId: number | null = existing?.footageId ?? null
    if (video) {
      setStep('Uploading video…')
      const v = await uploadVideo(video, { title: title.trim(), notes: description.trim(), hashtags: hashtags.join(' '), image: imageId }, setSent)
      if (!v.ok) return fail(v.error)
      footageId = v.value
    }
    if (!footageId) return fail('Choose a video file.')

    // Facebook and Instagram: one independent publication per platform, started after this response.
    if (wantSocial.length > 0) {
      setStep('Sending to Facebook and Instagram…')
      const sent = await submitSocialPublications({
        footageId,
        platforms: wantSocial,
        postType: postTypeFor(format) === 'short' ? 'reel' : 'video',
        title: title.trim(),
        description: description.trim(),
        hashtags,
      })
      if (!sent.ok) return fail(sent.error)
    }

    // YouTube keeps its own path, unchanged.
    if (wantYoutube) {
      setStep('Publishing to YouTube…')
      const saved = await saveYoutubePost({
        id: existing?.id ?? null,
        postType: postTypeFor(format),
        footage: footageId,
        thumbnail: imageId,
        title: title.trim(),
        description: description.trim(),
        tags: tags.join(', '),
        hashtags: hashtags.join(' '),
        privacyStatus: visibility,
        publishAtIst: '',
        notifySubscribers: true,
        madeForKids: false,
        containsSyntheticMedia: false,
      })
      if (!saved.ok) return fail(saved.error)

      const published = await youtubePostAction(saved.id, 'publish')
      if (!published.ok) {
        if (existing) {
          // Already on this post's page: show the reason here, and keep the saved changes.
          setStep('')
          setBusy(false)
          setError(published.error)
          router.refresh()
          return
        }
        // New post saved as a draft: open it so the reporter can publish it again from there.
        router.replace(`${base}?tab=edit&id=${saved.id}`)
        return
      }
    }
    router.replace(`${base}?tab=posts`)
  }

  const chosenNames = PLATFORMS.filter((p) => platforms.includes(p.key))
    .map((p) => p.name)
    .join(', ')

  return (
    <form className={footage.form} onSubmit={review} noValidate>
      {existing && (
        <div className={s.notice} role="status">
          {locked && !live ? (
            <>
              This post is <strong>{STATUS_LABEL[existing.status as keyof typeof STATUS_LABEL] ?? existing.status}</strong>. Its details
              can no longer be changed here.
            </>
          ) : live ? (
            <>
              This video is <strong>live on YouTube</strong>. You can change its title, description, tags, hashtags, visibility and
              thumbnail. The video file and format stay the same.{' '}
              {existing.youtubeUrl && (
                <a href={existing.youtubeUrl} target="_blank" rel="noopener noreferrer">
                  View on YouTube
                </a>
              )}
            </>
          ) : (
            <>Editing this post. Save and publish to send the changes to YouTube.</>
          )}
          {!locked && existing.lastError && <p className={s.postError}>Last error: {existing.lastError}</p>}
        </div>
      )}

      <section className={s.section} aria-labelledby="studio-platforms">
        <h3 id="studio-platforms" className={s.sectionTitle}>
          1. Platforms <span className={s.req}>*</span>
        </h3>
        <p className={s.sectionHint}>Choose one or more. Only connected platforms can be selected.</p>
        <PlatformCards youtube={{ connected, channelTitle }} meta={meta} selected={platforms} onToggle={togglePlatform} disabled={offVideo} />
      </section>

      <section className={s.section} aria-labelledby="studio-format">
        <h3 id="studio-format" className={s.sectionTitle}>
          2. Video format <span className={s.req}>*</span>
        </h3>
        <p className={s.sectionHint}>Landscape suits regular YouTube videos. Portrait suits Shorts and Reels.</p>
        <FormatPicker
          value={format}
          onChange={(f) => {
            setFormat(f)
            setConfirming(false)
          }}
          disabled={offVideo}
        />
      </section>

      <section className={s.section} aria-labelledby="studio-video">
        <h3 id="studio-video" className={s.sectionTitle}>
          3. Video <span className={s.req}>*</span>
        </h3>
        <p className={s.sectionHint}>{live ? 'The video on YouTube stays the same.' : 'Preview the video before you publish. Replace it at any time.'}</p>
        <VideoPicker
          file={video}
          facts={facts}
          reading={reading}
          format={format}
          error={videoError}
          disabled={offVideo}
          current={existing && !video ? (existing.footageTitle ?? 'Saved video') : null}
          onPick={(f) => void pickVideo(f)}
        />
      </section>

      <section className={s.section} aria-labelledby="studio-thumb">
        <h3 id="studio-thumb" className={s.sectionTitle}>
          4. Thumbnail <span className={s.optional}>(Optional)</span>
        </h3>
        <ThumbnailPicker
          file={thumb}
          currentUrl={existing && !thumbCleared ? existing.thumbnailUrl : null}
          disabled={offMeta}
          canRemove={!live}
          onPick={(f) => {
            setThumb(f)
            setThumbCleared(false)
          }}
          onRemove={() => {
            setThumb(null)
            setThumbCleared(true)
          }}
        />
      </section>

      <section className={s.section} aria-labelledby="studio-details">
        <h3 id="studio-details" className={s.sectionTitle}>
          5. Details
        </h3>

        <label className={footage.field}>
          <span className={footage.label}>
            Video title <span className={s.req}>*</span>
          </span>
          <input
            className={footage.input}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={TITLE_MAX}
            disabled={offMeta}
            placeholder="e.g. देहरादून में भारी बारिश का अलर्ट"
          />
          <span className={s.counter}>
            {title.length}/{TITLE_MAX}
          </span>
        </label>

        <label className={footage.field}>
          <span className={footage.label}>
            Description <span className={s.req}>*</span>
          </span>
          <span className={footage.hint}>What the video is about, in a few sentences.</span>
          <textarea
            className={footage.textarea}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={DESCRIPTION_MAX}
            disabled={offMeta}
          />
          <span className={s.counter}>
            {description.length}/{DESCRIPTION_MAX}
          </span>
        </label>

        <TagInput
          kind="tag"
          id="studio-tags"
          label="Tags (Optional)"
          hint="Press Enter or comma after each tag. Example: Uttarakhand News, Breaking News, Dehradun"
          placeholder="Type a tag and press Enter"
          values={tags}
          onChange={setTags}
          disabled={offMeta}
        />

        <TagInput
          kind="hashtag"
          id="studio-hashtags"
          label="Hashtags (Optional)"
          hint="Press Enter, comma or space after each hashtag. The # is added for you."
          placeholder="Type a hashtag and press Enter"
          values={hashtags}
          onChange={setHashtags}
          disabled={offMeta}
        />
      </section>

      <section className={s.section} aria-labelledby="studio-visibility">
        <h3 id="studio-visibility" className={s.sectionTitle}>
          6. Video visibility <span className={s.optional}>(YouTube)</span>
        </h3>
        <p className={s.sectionHint}>Private is the default. Choose Public only when the video should be seen by everyone.</p>
        <VisibilityPicker value={visibility} onChange={setVisibility} publicAllowed={publicAllowed} disabled={offMeta} />
      </section>

      {problems.length > 0 && (
        <ul className={s.errorList} role="alert">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}

      {confirming && (
        <div className={s.confirm} role="dialog" aria-labelledby="studio-confirm">
          <h3 id="studio-confirm" className={s.sectionTitle}>
            {live ? 'Update the video on YouTube?' : 'Ready to publish?'}
          </h3>
          <p className={s.sectionHint}>
            {live ? (
              <>
                &ldquo;{title.trim()}&rdquo; on YouTube will be updated as {visibility === 'private' ? 'Private' : 'Public'}.
              </>
            ) : (
              <>
                &ldquo;{title.trim()}&rdquo; will be published to {chosenNames} as {visibility === 'private' ? 'Private' : 'Public'}.
                Format: {format ? FORMATS[format].label : ''}.
              </>
            )}
          </p>
          <div className={s.actionRow}>
            <button type="button" className={footage.button} onClick={() => void (live ? saveLive() : publish())}>
              {live ? 'Confirm and update' : 'Confirm and publish'}
            </button>
            <button type="button" className={footage.buttonSecondary} onClick={() => setConfirming(false)}>
              Back to edit
            </button>
          </div>
        </div>
      )}

      {busy && (
        <p className={footage.status} role="status">
          {step}
          {step === 'Uploading video…' && video ? ` ${Math.min(100, Math.round((sent / video.size) * 100))}%` : ''}
        </p>
      )}
      {error && (
        <p className={footage.error} role="alert">
          {error}
        </p>
      )}

      {!confirming && (!locked || live) && (
        <div className={s.publishBar}>
          <p className={footage.hint}>
            Visibility: {visibility === 'private' ? 'Private' : 'Public'}. You can check the video in YouTube Studio after it
            {live ? ' updates.' : ' publishes.'}
          </p>
          <button type="submit" className={footage.button} disabled={busy}>
            {busy ? 'Working…' : live ? 'Save changes to YouTube' : existing ? 'Save and publish' : 'Publish to selected platforms'}
          </button>
        </div>
      )}
    </form>
  )
}
