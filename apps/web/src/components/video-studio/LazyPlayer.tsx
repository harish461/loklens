'use client'

import dynamic from 'next/dynamic'

import styles from './studio.module.css'

/** The player is loaded on demand so list pages never pay for it. */
export const LazyVideoPreviewPlayer = dynamic(() => import('./VideoPreviewPlayer'), {
  ssr: false,
  loading: () => <div className={`${styles.stage} ${styles.skeleton}`} aria-label="Loading player" />,
})
