'use client'

/**
 * "Ask LokLens-AI" button (bottom right, every page where the AI chat is available) that opens the chat in a panel
 * (api-contract §10). The chat code is only downloaded when the button is first clicked, so news pages stay light.
 * The panel lives in the site layout, so it stays open — with the conversation — while the reader follows an
 * answer's link to an article (client-side navigation).
 */
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'

import styles from './AskLauncher.module.css'

const AskChat = dynamic(() => import('./AskChat').then((m) => m.AskChat), {
  ssr: false,
  loading: () => <p className={styles.loading}>लोड हो रहा है…</p>,
})

export function AskLauncher() {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const buttonRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  // The full chat page has its own chat; no second one there.
  if (pathname === '/ask') return null

  function toggle() {
    setLoaded(true)
    setOpen((o) => !o)
  }

  return (
    <>
      {loaded && (
        <div
          ref={panelRef}
          id="ask-loklens-panel"
          role="dialog"
          aria-modal="false"
          aria-label="Ask LokLens-AI"
          className={styles.panel}
          hidden={!open}
        >
          <div className={styles.header}>
            <span className={styles.title}>
              <span className={styles.dot} aria-hidden="true" />
              Ask LokLens-AI
            </span>
            <Link href="/ask" className={styles.full} onClick={() => setOpen(false)}>
              पूरा पेज
            </Link>
            <button type="button" className={styles.close} onClick={() => setOpen(false)} aria-label="चैट बंद करें">
              ×
            </button>
          </div>
          <div className={styles.body}>
            <AskChat variant="panel" />
          </div>
        </div>
      )}
      <button
        ref={buttonRef}
        type="button"
        className={`${styles.launcher} ${open ? styles.launcherOpen : ''}`}
        onClick={toggle}
        aria-expanded={open}
        aria-controls="ask-loklens-panel"
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.2 3.6c-.5.4-1.3.1-1.3-.6V16A2.5 2.5 0 0 1 4 13.5v-8Z"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path d="M9 8.5h6M9 11.5h4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
        <span>{open ? 'बंद करें' : 'Ask LokLens-AI'}</span>
      </button>
    </>
  )
}
