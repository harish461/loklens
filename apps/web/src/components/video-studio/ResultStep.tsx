'use client'

import { Download, FileText, Image as ImageIcon, MonitorPlay, PencilLine, RotateCcw, Wand2 } from 'lucide-react'
import { useState } from 'react'

import { YT_LIMITS } from '@/access/youtubeLimits'
import { formatBytes, formatTimecode, utf8Bytes } from '@/lib/video-studio/format'
import type { OutputFormat, StoryPlan } from '@/lib/video-studio/types'

import { FixDialog } from './FixDialog'
import { LazyVideoPreviewPlayer } from './LazyPlayer'
import { SendPanel } from './SendPanel'
import type { Drafts, Outputs, YtDraft } from './StudioApp'
import styles from './studio.module.css'
import { Counter, Notice, cx } from './ui'

const MOOD_LABEL: Record<StoryPlan['mood'], string> = {
  breaking: 'Breaking',
  serious: 'Serious',
  neutral: 'Neutral',
  positive: 'Positive',
  sports: 'Sports',
}

function YtFields({ title, draft, onChange, disabled }: { title: string; draft: YtDraft; onChange: (d: YtDraft) => void; disabled: boolean }) {
  const tags = draft.hashtags.split(/[\s,]+/).filter(Boolean).length
  return (
    <fieldset className={styles.stack} style={{ border: 0, padding: 0, margin: 0, gap: 12 }} disabled={disabled}>
      <legend className={styles.outputName} style={{ marginBottom: 8 }}>
        {title}
      </legend>
      <label className={styles.field}>
        <span className={styles.labelRow}>
          <span className={styles.label}>Title</span>
          <Counter value={draft.title.trim().length} max={YT_LIMITS.titleChars} />
        </span>
        <input className={cx(styles.input, styles.hi)} value={draft.title} onChange={(e) => onChange({ ...draft, title: e.target.value })} />
      </label>
      <label className={styles.field}>
        <span className={styles.labelRow}>
          <span className={styles.label}>Description</span>
          <Counter value={utf8Bytes(draft.description)} max={YT_LIMITS.descriptionBytes} unit="bytes" />
        </span>
        <textarea className={cx(styles.textarea, styles.hi)} value={draft.description} onChange={(e) => onChange({ ...draft, description: e.target.value })} />
      </label>
      <label className={styles.field}>
        <span className={styles.labelRow}>
          <span className={styles.label}>Hashtags</span>
          <Counter value={tags} max={YT_LIMITS.hashtags} />
        </span>
        <input className={cx(styles.input, styles.hi)} value={draft.hashtags} onChange={(e) => onChange({ ...draft, hashtags: e.target.value })} />
      </label>
      <label className={styles.field}>
        <span className={styles.label}>Tags (comma-separated)</span>
        <input className={cx(styles.input, styles.hi)} value={draft.tags} onChange={(e) => onChange({ ...draft, tags: e.target.value })} />
      </label>
    </fieldset>
  )
}

function Output({ name, video, shape, poster }: { name: string; video: Outputs['full']; shape: 'landscape' | 'vertical'; poster?: string }) {
  return (
    <div className={styles.stack} style={{ gap: 8 }}>
      <div className={styles.outputHead} style={{ margin: 0 }}>
        <h3 className={styles.outputName}>{name}</h3>
        <span className={cx(styles.small, styles.muted)}>
          {formatTimecode(video.durationSec)} · {formatBytes(video.blob.size)}
        </span>
      </div>
      <LazyVideoPreviewPlayer src={video.url} poster={poster} shape={shape} label={name} durationHint={video.durationSec} />
      <a className={cx(styles.btn, styles.btnGhost)} href={video.url} download={`loklens-${name.toLowerCase().replace(/\s+/g, '-')}.${video.extension}`}>
        <Download size={15} aria-hidden /> Download
      </a>
    </div>
  )
}

export function ResultStep(p: {
  plan: StoryPlan
  outputs: Outputs
  drafts: Drafts
  setDrafts: (d: Drafts) => void
  notice: string | null
  sent: boolean
  handoffBlocked: string | null
  onRebuild: (plan: StoryPlan) => void
  onReset: () => void
  onSent: () => void
}) {
  const { plan, outputs, drafts } = p
  const [fixing, setFixing] = useState(false)
  const setDraft = (f: OutputFormat, d: YtDraft) => p.setDrafts({ ...drafts, [f]: d })

  return (
    <div className={styles.stack}>
      {plan.source === 'demo' ? (
        <Notice tone="warn">
          <p>
            Sample text: the AI is not connected, so the words in these videos are not from your report. The picture, sound and effects are real. Connect the AI
            (GEMINI_API_KEY) to make real posts.
          </p>
        </Notice>
      ) : (
        <Notice>
          <p>
            Check the videos and the texts against the report before sending. The AI can mishear names and numbers: fix them with &quot;Fix text &amp; rebuild&quot;.
          </p>
        </Notice>
      )}
      {p.notice ? <Notice>{p.notice}</Notice> : null}

      <div className={styles.resultGrid}>
        <div className={styles.stack}>
          <section className={styles.card} aria-labelledby="vs-videos">
            <div className={styles.outputHead}>
              <h2 id="vs-videos" className={styles.cardTitle} style={{ margin: 0 }}>
                <Wand2 size={18} aria-hidden /> Your videos
              </h2>
              <div className={styles.row}>
                <button type="button" className={styles.btn} onClick={() => setFixing(true)} disabled={p.sent}>
                  <PencilLine size={15} aria-hidden /> Fix text &amp; rebuild
                </button>
                <button type="button" className={cx(styles.btn, styles.btnGhost)} onClick={p.onReset}>
                  <RotateCcw size={15} aria-hidden /> New video
                </button>
              </div>
            </div>
            <div className={styles.players}>
              <Output name="Full video" video={outputs.full} shape="landscape" poster={outputs.thumbnail.url} />
              <Output name="Short" video={outputs.short} shape="vertical" />
            </div>
          </section>

          <section className={styles.card} aria-labelledby="vs-yt">
            <h2 id="vs-yt" className={styles.cardTitle}>
              <MonitorPlay size={18} aria-hidden /> YouTube posts
            </h2>
            <p className={styles.cardHint}>Both go to YouTube Studio as unlisted posts waiting for approval. Hashtags are added to the description when published.</p>
            <YtFields title="Full video" draft={drafts.full} onChange={(d) => setDraft('full', d)} disabled={p.sent} />
            <hr className={styles.divider} />
            <YtFields title="Short" draft={drafts.short} onChange={(d) => setDraft('short', d)} disabled={p.sent} />
          </section>

          <section className={styles.card} aria-labelledby="vs-article">
            <h2 id="vs-article" className={styles.cardTitle}>
              <FileText size={18} aria-hidden /> Website article (draft)
            </h2>
            {plan.article.paragraphs.length >= 2 ? (
              <div className={styles.stack} style={{ gap: 12 }}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a local blob, not an optimisable image */}
                <img className={styles.thumb} src={outputs.image.url} alt="Article image from the video" width={1920} height={1080} />
                <article className={styles.article}>
                  <h3 className={styles.articleTitle}>{plan.article.title}</h3>
                  <p className={styles.articleSummary}>{plan.article.summary}</p>
                  <div className={styles.articleBody}>
                    {plan.article.paragraphs.map((x, i) => (
                      <p key={i}>{x}</p>
                    ))}
                  </div>
                </article>
                {plan.article.factsToVerify.length ? (
                  <Notice tone="warn">
                    <p style={{ marginBottom: 6 }}>
                      <strong>Check before publishing:</strong>
                    </p>
                    <ul className={cx(styles.factList, styles.hi)}>
                      {plan.article.factsToVerify.map((f, i) => (
                        <li key={i}>{f}</li>
                      ))}
                    </ul>
                  </Notice>
                ) : null}
                <p className={cx(styles.small, styles.muted)} style={{ margin: 0 }}>
                  Saved as a draft in the Review Queue when you send. An editor finishes and publishes it there.
                </p>
              </div>
            ) : (
              <p className={styles.muted} style={{ margin: 0 }}>
                The AI did not find enough in this report for an article. The videos can still be sent.
              </p>
            )}
          </section>
        </div>

        <aside className={cx(styles.stack, styles.sticky)}>
          <SendPanel key={outputs.full.url} plan={plan} outputs={outputs} drafts={drafts} handoffBlocked={p.handoffBlocked} onSent={p.onSent} />

          <section className={styles.card} aria-labelledby="vs-thumb">
            <h2 id="vs-thumb" className={styles.cardTitle}>
              <ImageIcon size={18} aria-hidden /> Thumbnail
            </h2>
            {/* eslint-disable-next-line @next/next/no-img-element -- a local blob, not an optimisable image */}
            <img className={styles.thumb} src={outputs.thumbnail.url} alt="YouTube thumbnail" width={1280} height={720} />
            <a className={cx(styles.btn, styles.btnGhost)} style={{ marginTop: 8 }} href={outputs.thumbnail.url} download="loklens-thumbnail.jpg">
              <Download size={15} aria-hidden /> Download
            </a>
          </section>

          <section className={styles.card} aria-labelledby="vs-ai">
            <h2 id="vs-ai" className={styles.cardTitle}>
              What the AI chose
            </h2>
            <div className={styles.facts} style={{ justifyContent: 'flex-start' }}>
              <span className={styles.chip}>Mood: {MOOD_LABEL[plan.mood]}</span>
              {plan.isBreaking ? <span className={cx(styles.chip, styles.chipWarn)}>Breaking</span> : null}
              {plan.location ? <span className={cx(styles.chip, styles.hi)}>{plan.location}</span> : null}
              <span className={styles.chip}>{plan.captions.length} captions</span>
              <span className={styles.chip}>{plan.shortRanges.length} part(s) in the Short</span>
              {plan.model ? <span className={styles.chip}>{plan.model}</span> : null}
            </div>
          </section>
        </aside>
      </div>

      {fixing ? (
        <FixDialog
          plan={plan}
          onClose={() => setFixing(false)}
          onApply={(next) => {
            setFixing(false)
            p.onRebuild(next)
          }}
        />
      ) : null}
    </div>
  )
}
