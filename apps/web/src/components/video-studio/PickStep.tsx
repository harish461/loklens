'use client'

import { Captions, Clapperboard, FileText, Image as ImageIcon, Loader2, Music, Smartphone, Sparkles, Upload } from 'lucide-react'
import { useState } from 'react'

import { formatBytes, formatTimecode } from '@/lib/video-studio/format'
import type { SourceInfo } from '@/lib/video-studio/types'

import styles from './studio.module.css'
import { Notice, cx } from './ui'

const ACCEPT = 'video/mp4,video/quicktime,video/webm,video/x-matroska,.mp4,.mov,.m4v,.webm,.mkv'

export function PickStep(p: {
  file: File | null
  info: SourceInfo | null
  probing: boolean
  error: string | null
  notice: string | null
  problems: string[]
  reporter: string
  setReporter: (v: string) => void
  rights: boolean
  setRights: (v: boolean) => void
  aiReady: boolean
  maxMinutes: number
  onPick: (file: File | null) => void
  onStart: () => void
}) {
  const [drag, setDrag] = useState(false)
  const ready = Boolean(p.file && p.info && !p.probing && !p.error && p.problems.length === 0 && p.rights)

  return (
    <div className={styles.pickGrid}>
      <section className={styles.card} aria-labelledby="vs-upload">
        <h2 id="vs-upload" className={styles.cardTitle}>
          <Upload size={18} aria-hidden /> Reporter&apos;s video
        </h2>
        <p className={styles.cardHint}>One video in which the reporter covers the whole story. The AI does the rest.</p>

        <div className={styles.stack}>
          {p.notice ? <Notice>{p.notice}</Notice> : null}

          <label
            className={cx(styles.dropzone, drag && styles.dropzoneActive)}
            onDragOver={(e) => {
              e.preventDefault()
              setDrag(true)
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDrag(false)
              const f = e.dataTransfer.files?.[0]
              if (f) p.onPick(f)
            }}
          >
            <input
              type="file"
              accept={ACCEPT}
              onClick={(e) => {
                e.currentTarget.value = ''
              }}
              onChange={(e) => p.onPick(e.target.files?.[0] ?? null)}
              aria-label="Choose the reporter's video"
            />
            <span className={styles.dropIcon} aria-hidden>
              {p.probing ? <Loader2 size={26} className={styles.spin} /> : <Clapperboard size={26} />}
            </span>
            {p.file ? (
              <>
                <p className={styles.dropTitle}>{p.file.name}</p>
                <div className={styles.facts}>
                  <span className={styles.chip}>{formatBytes(p.file.size)}</span>
                  {p.info ? (
                    <>
                      <span className={styles.chip}>{formatTimecode(p.info.durationSec)}</span>
                      <span className={styles.chip}>
                        {p.info.width}×{p.info.height}
                      </span>
                      <span className={cx(styles.chip, p.info.hasAudio ? styles.chipOk : styles.chipWarn)}>{p.info.hasAudio ? 'Sound OK' : 'No sound'}</span>
                    </>
                  ) : p.probing ? (
                    <span className={styles.chip}>Reading…</span>
                  ) : null}
                </div>
                <span className={cx(styles.small, styles.muted)}>Tap to choose another video</span>
              </>
            ) : (
              <>
                <p className={styles.dropTitle}>Drop the video here, or tap to choose it</p>
                <span className={cx(styles.small, styles.muted)}>MP4, MOV or WebM · up to {p.maxMinutes} minutes · phone videos are fine</span>
              </>
            )}
          </label>

          {p.error ? <Notice tone="error">{p.error}</Notice> : null}
          {p.problems.map((x) => (
            <Notice key={x} tone="warn">
              {x}
            </Notice>
          ))}

          <label className={styles.field}>
            <span className={styles.label}>Reporter&apos;s name (optional)</span>
            <input className={cx(styles.input, styles.hi)} value={p.reporter} onChange={(e) => p.setReporter(e.target.value)} maxLength={40} placeholder="जैसे: राहुल रावत" />
            <span className={cx(styles.small, styles.muted)}>Shown on screen as the reporter&apos;s name strip.</span>
          </label>

          <label className={styles.check}>
            <input type="checkbox" checked={p.rights} onChange={(e) => p.setRights(e.target.checked)} />
            <span>This is our own footage, and the people in it agreed to be filmed.</span>
          </label>

          <div className={styles.row}>
            <button type="button" className={cx(styles.btn, styles.btnPrimary, styles.btnLarge)} disabled={!ready} onClick={p.onStart}>
              <Sparkles size={17} aria-hidden /> Make the video
            </button>
            {!p.rights && p.info && !p.problems.length ? <span className={cx(styles.small, styles.muted)}>Tick the footage box first.</span> : null}
          </div>
        </div>
      </section>

      <aside className={styles.stack}>
        <section className={styles.card} aria-labelledby="vs-makes">
          <h2 id="vs-makes" className={styles.cardTitle}>
            <Sparkles size={18} aria-hidden /> What the AI makes
          </h2>
          <ul className={styles.makes}>
            <li>
              <Clapperboard size={17} aria-hidden />
              <span>
                <strong>Full news video</strong> — intro, headline, captions, name strips, key facts, ticker, zooms and an end card.
              </span>
            </li>
            <li>
              <Smartphone size={17} aria-hidden />
              <span>
                <strong>Short / Reel</strong> — the core of the story, vertical, under a minute.
              </span>
            </li>
            <li>
              <Music size={17} aria-hidden />
              <span>
                <strong>Sound</strong> — music and sound effects to match the story, kept low under the reporter&apos;s voice.
              </span>
            </li>
            <li>
              <ImageIcon size={17} aria-hidden />
              <span>
                <strong>Thumbnail</strong> and an article image from the best frame.
              </span>
            </li>
            <li>
              <FileText size={17} aria-hidden />
              <span>
                <strong>Website article</strong> draft, with a list of facts to check.
              </span>
            </li>
            <li>
              <Captions size={17} aria-hidden />
              <span>
                <strong>YouTube title, description and hashtags</strong> for both videos.
              </span>
            </li>
          </ul>
        </section>

        {p.aiReady ? (
          <Notice>
            <p>
              The AI is Google Gemini (free tier). The sound and six still frames go to Google to write the story; on the free tier Google may use them to improve its
              products. The video itself is made in this browser and never leaves it until you send it for review.
            </p>
          </Notice>
        ) : (
          <Notice tone="warn">
            <p>
              The AI is not connected (GEMINI_API_KEY is not set on the server). You can still try the studio: it uses sample text instead of your story, and
              sample results cannot be sent for review.
            </p>
          </Notice>
        )}
        <Notice>
          <p>Keep this tab open while it works. On a computer a 3-minute report takes about 3–6 minutes. Nothing is published: an admin approves every post.</p>
        </Notice>
      </aside>
    </div>
  )
}
