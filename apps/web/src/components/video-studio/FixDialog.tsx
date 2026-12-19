'use client'

/**
 * "Fix text & rebuild": corrects what the AI got wrong in the on-screen text (a name's spelling, a place, a
 * caption) and makes the videos again. Timing and the edit stay the AI's; this is a correction, not an editor.
 */
import { RefreshCw, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { formatTimecode } from '@/lib/video-studio/format'
import { LIMITS, revisePlan, type PlanEdits } from '@/lib/video-studio/plan'
import type { StoryPlan } from '@/lib/video-studio/types'

import styles from './studio.module.css'
import { Counter, cx } from './ui'

function Line({ label, value, max, onChange }: { label: string; value: string; max: number; onChange: (v: string) => void }) {
  return (
    <label className={styles.field}>
      <span className={styles.labelRow}>
        <span className={styles.label}>{label}</span>
        <Counter value={value.length} max={max} />
      </span>
      <input className={cx(styles.input, styles.hi)} value={value} maxLength={max + 20} onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}

export function FixDialog({ plan, onClose, onApply }: { plan: StoryPlan; onClose: () => void; onApply: (plan: StoryPlan) => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [e, setE] = useState<Required<PlanEdits>>(() => ({
    headline: plan.headline,
    shortHeadline: plan.shortHeadline,
    thumbnailText: plan.thumbnail.text,
    location: plan.location,
    lowerThirds: plan.lowerThirds.map((l) => ({ name: l.name, role: l.role })),
    highlights: plan.highlights.map((h) => h.text),
    captions: plan.captions.map((c) => c.text),
    showCaptions: plan.showCaptions,
  }))

  // Only Escape and the buttons close it. The dialog's own "close" event is not wired: the cleanup below fires it,
  // and in development React runs this effect twice, which would shut the dialog as soon as it opened.
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
    return () => {
      if (d?.open) d.close()
    }
  }, [])

  const set = <K extends keyof PlanEdits>(k: K, v: Required<PlanEdits>[K]) => setE((x) => ({ ...x, [k]: v }))

  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-labelledby="vs-fix"
      onCancel={(ev) => {
        ev.preventDefault()
        onClose()
      }}
    >
      <div className={styles.dialogHead}>
        <h2 id="vs-fix" className={styles.cardTitle} style={{ margin: 0 }}>
          Fix text &amp; rebuild
        </h2>
        <button type="button" className={cx(styles.btn, styles.btnGhost, styles.iconBtn)} onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>
      </div>
      <div className={styles.dialogBody}>
        <p className={cx(styles.small, styles.muted)} style={{ margin: 0 }}>
          Correct names, places or words the AI got wrong in the videos. They are then made again with the same edit, music and effects. The
          YouTube titles and descriptions have their own boxes on the result screen, and the article is finished in the Review Queue.
        </p>
        <Line label="Headline (full video)" value={e.headline} max={LIMITS.headlineChars} onChange={(v) => set('headline', v)} />
        <Line label="Headline (Short)" value={e.shortHeadline} max={LIMITS.shortHeadlineChars} onChange={(v) => set('shortHeadline', v)} />
        <div className={styles.pair}>
          <Line label="Thumbnail words" value={e.thumbnailText} max={LIMITS.thumbnailChars} onChange={(v) => set('thumbnailText', v)} />
          <Line label="Place" value={e.location} max={LIMITS.locationChars} onChange={(v) => set('location', v)} />
        </div>

        {e.lowerThirds.length ? (
          <fieldset className={styles.field} style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className={styles.label}>Name strips (clear a name to remove its strip)</legend>
            {e.lowerThirds.map((l, i) => (
              <div key={i} className={styles.pair}>
                <input
                  className={cx(styles.input, styles.hi)}
                  value={l.name}
                  aria-label={`Name ${i + 1}`}
                  onChange={(ev) => set('lowerThirds', e.lowerThirds.map((x, j) => (j === i ? { ...x, name: ev.target.value } : x)))}
                />
                <input
                  className={cx(styles.input, styles.hi)}
                  value={l.role}
                  aria-label={`Role ${i + 1}`}
                  onChange={(ev) => set('lowerThirds', e.lowerThirds.map((x, j) => (j === i ? { ...x, role: ev.target.value } : x)))}
                />
              </div>
            ))}
          </fieldset>
        ) : null}

        {e.highlights.length ? (
          <fieldset className={styles.field} style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className={styles.label}>Key facts (clear one to remove it)</legend>
            {e.highlights.map((h, i) => (
              <input
                key={i}
                className={cx(styles.input, styles.hi)}
                value={h}
                aria-label={`Key fact ${i + 1}`}
                onChange={(ev) => set('highlights', e.highlights.map((x, j) => (j === i ? ev.target.value : x)))}
              />
            ))}
          </fieldset>
        ) : null}

        {e.captions.length ? (
          <fieldset className={styles.field} style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className={styles.label}>Captions</legend>
            <label className={styles.check}>
              <input type="checkbox" checked={e.showCaptions} onChange={(ev) => set('showCaptions', ev.target.checked)} />
              <span>Show captions in the videos</span>
            </label>
            <div className={styles.captionList}>
              {e.captions.map((c, i) => (
                <div key={i} className={styles.captionRow}>
                  <span className={styles.time}>{formatTimecode(plan.captions[i]?.start)}</span>
                  <input
                    className={cx(styles.input, styles.hi)}
                    value={c}
                    aria-label={`Caption at ${formatTimecode(plan.captions[i]?.start)}`}
                    disabled={!e.showCaptions}
                    onChange={(ev) => set('captions', e.captions.map((x, j) => (j === i ? ev.target.value : x)))}
                  />
                </div>
              ))}
            </div>
          </fieldset>
        ) : null}
      </div>
      <div className={styles.dialogFoot}>
        <button type="button" className={styles.btn} onClick={onClose}>
          Cancel
        </button>
        <button type="button" className={cx(styles.btn, styles.btnPrimary)} onClick={() => onApply(revisePlan(plan, e))}>
          <RefreshCw size={15} aria-hidden /> Rebuild the videos
        </button>
      </div>
    </dialog>
  )
}
