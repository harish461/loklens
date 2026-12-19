'use client'

import { AlertTriangle, Check, CheckCircle2, Info, Loader2, Minus, X } from 'lucide-react'
import type { ReactNode } from 'react'

import styles from './studio.module.css'

export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ')

export type StepStatus = 'pending' | 'active' | 'done' | 'error' | 'skipped'

export interface StepView {
  id: string
  name: string
  status: StepStatus
  /** 0–1 while active, when known. */
  progress?: number
  note?: string
}

export function StepList({ steps }: { steps: StepView[] }) {
  return (
    <ol className={styles.steps}>
      {steps.map((s) => (
        <li key={s.id} className={cx(styles.step, s.status === 'active' && styles.stepActive)} aria-current={s.status === 'active' ? 'step' : undefined}>
          <span
            className={cx(
              styles.stepIcon,
              s.status === 'active' && styles.stepIconActive,
              s.status === 'done' && styles.stepIconDone,
              s.status === 'error' && styles.stepIconError,
            )}
            aria-hidden
          >
            {s.status === 'active' ? (
              <Loader2 size={15} className={styles.spin} />
            ) : s.status === 'done' ? (
              <Check size={15} />
            ) : s.status === 'error' ? (
              <X size={15} />
            ) : s.status === 'skipped' ? (
              <Minus size={15} />
            ) : null}
          </span>
          <div>
            <div className={styles.stepName}>
              {s.name}
              <span className={styles.srOnly}> — {s.status}</span>
            </div>
            {s.note ? <div className={styles.stepNote}>{s.note}</div> : null}
            {s.status === 'active' && typeof s.progress === 'number' ? (
              <div className={styles.bar} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(s.progress * 100)} aria-label={s.name}>
                <div className={styles.barFill} style={{ width: `${Math.round(s.progress * 100)}%` }} />
              </div>
            ) : null}
          </div>
        </li>
      ))}
    </ol>
  )
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'error' | 'ok'; children: ReactNode }) {
  const Icon = tone === 'ok' ? CheckCircle2 : tone === 'info' ? Info : AlertTriangle
  return (
    <div className={cx(styles.notice, tone === 'warn' && styles.noticeWarn, tone === 'error' && styles.noticeError, tone === 'ok' && styles.noticeOk)} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon size={17} aria-hidden />
      <div>{children}</div>
    </div>
  )
}

/** Counter for a limited field ("42 / 100"), red when over. */
export function Counter({ value, max, unit }: { value: number; max: number; unit?: string }) {
  return (
    <span className={cx(styles.counter, value > max && styles.counterOver)}>
      {value} / {max}
      {unit ? ` ${unit}` : ''}
    </span>
  )
}
