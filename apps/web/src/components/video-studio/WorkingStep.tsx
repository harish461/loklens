'use client'

import { Loader2, RotateCcw, Square } from 'lucide-react'
import type { RefObject } from 'react'

import type { OutputFormat } from '@/lib/video-studio/types'

import styles from './studio.module.css'
import { Notice, StepList, cx, type StepView } from './ui'

export function WorkingStep({
  steps,
  error,
  canvasRef,
  shape,
  rebuilding,
  onCancel,
  onRetry,
  onBack,
}: {
  steps: StepView[]
  error: string | null
  canvasRef: RefObject<HTMLCanvasElement | null>
  shape: OutputFormat
  rebuilding: boolean
  onCancel: () => void
  onRetry: () => void
  onBack: () => void
}) {
  const rendering = steps.some((s) => (s.id === 'full' || s.id === 'short') && s.status === 'active')
  return (
    <div className={styles.workGrid}>
      <section className={styles.card} aria-labelledby="vs-working" aria-busy={!error}>
        <div className={cx(styles.row, styles.spread)}>
          <h2 id="vs-working" className={styles.cardTitle} style={{ margin: 0 }}>
            {error ? null : <Loader2 size={18} className={styles.spin} aria-hidden />}
            {error ? 'Stopped' : rebuilding ? 'Rebuilding the videos…' : 'Making your video…'}
          </h2>
          {error ? null : (
            <button type="button" className={cx(styles.btn, styles.btnDanger)} onClick={onCancel}>
              <Square size={14} aria-hidden /> Cancel
            </button>
          )}
        </div>
        <hr className={styles.divider} />
        <StepList steps={steps} />
        {error ? (
          <div className={styles.stack} style={{ marginTop: 14 }}>
            <Notice tone="error">{error}</Notice>
            <div className={styles.row}>
              <button type="button" className={cx(styles.btn, styles.btnPrimary)} onClick={onRetry}>
                <RotateCcw size={15} aria-hidden /> Try again
              </button>
              <button type="button" className={styles.btn} onClick={onBack}>
                {rebuilding ? 'Back to the results' : 'Back'}
              </button>
            </div>
          </div>
        ) : (
          <p className={cx(styles.small, styles.muted)} style={{ margin: '14px 0 0' }}>
            Keep this tab open. You can work in other tabs meanwhile; it may run slower there.
          </p>
        )}
      </section>

      <section className={styles.card} aria-label="Live preview">
        <h2 className={styles.cardTitle}>{shape === 'short' ? 'Short — live preview' : 'Full video — live preview'}</h2>
        <div className={styles.previewBox}>
          <canvas ref={canvasRef} className={styles.previewCanvas} width={640} height={360} hidden={!rendering && !error} aria-hidden />
          {!rendering && !error ? <p className={styles.previewEmpty}>The picture appears here when the video is being made.</p> : null}
        </div>
      </section>
    </div>
  )
}
