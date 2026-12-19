'use client'

/**
 * "Connect LokLens YouTube" panel for the reporter's New post screen. Shows the connected channel, or starts the
 * Google sign-in, or lists the channels on the signed-in account so the reporter can pick the LokLens one.
 * Holds no secrets: the client only sees names and pictures.
 */
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'

import footage from '@/components/footage/footage.module.css'
import { cancelYoutubeChannel, chooseYoutubeChannel, disconnectYoutube } from '@/lib/youtube/connectActions'

import styles from './ReporterUploadForm.module.css'

export interface ConnectStatus {
  connected: boolean
  channelTitle: string
  channelThumbnail: string
}

export interface ChannelChoice {
  id: string
  title: string
  thumbnail: string
}

const MESSAGES: Record<string, string> = {
  pick: 'Choose the LokLens channel below.',
  denied: 'Google sign-in was cancelled. Nothing was connected.',
  signin: 'Sign in as a reporter to connect the channel.',
  state: 'The sign-in could not be checked. Please try again.',
  norefresh: 'Google did not grant lasting access. Press Connect again and allow access.',
  nochannel: 'This Google account has no YouTube channel. Sign in with the account that owns the LokLens channel.',
  failed: 'The channel could not be connected. Please try again.',
  setup: 'The YouTube sign-in is not set up on this server yet.',
  off: 'YouTube Studio is switched off.',
}

export function YouTubeConnectPanel({ status, choices, message }: { status: ConnectStatus; choices: ChannelChoice[]; message?: string }) {
  const router = useRouter()
  const [picked, setPicked] = useState(choices[0]?.id ?? '')
  const [error, setError] = useState('')
  const [pending, startTransition] = useTransition()

  const run = (action: () => Promise<{ ok: boolean; error?: string }>) => {
    setError('')
    startTransition(async () => {
      const r = await action()
      if (!r.ok) setError(r.error ?? 'Something went wrong.')
      router.refresh()
    })
  }

  return (
    <section className={styles.connectPanel} aria-label="YouTube channel">
      {message && MESSAGES[message] && <p className={footage.status}>{MESSAGES[message]}</p>}

      {status.connected ? (
        <div className={styles.connectRow}>
          {status.channelThumbnail && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={status.channelThumbnail} alt="" className={styles.channelImage} />
          )}
          <p className={styles.connectText}>
            Uploads go to <strong>{status.channelTitle}</strong>.
          </p>
          <button type="button" className={footage.buttonSecondary} disabled={pending} onClick={() => run(disconnectYoutube)}>
            Disconnect
          </button>
        </div>
      ) : choices.length > 0 ? (
        <div>
          <p className={footage.label}>Choose the LokLens channel</p>
          <div className={styles.choiceList}>
            {choices.map((c) => (
              <label key={c.id} className={styles.choice}>
                <input type="radio" name="yt-channel" value={c.id} checked={picked === c.id} onChange={() => setPicked(c.id)} disabled={pending} />
                {c.thumbnail && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={c.thumbnail} alt="" className={styles.channelImage} />
                )}
                <span>{c.title}</span>
              </label>
            ))}
          </div>
          <div className={footage.actions}>
            <button type="button" className={footage.button} disabled={pending || !picked} onClick={() => run(() => chooseYoutubeChannel(picked))}>
              Use this channel
            </button>
            <button type="button" className={footage.buttonSecondary} disabled={pending} onClick={() => run(cancelYoutubeChannel)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className={styles.connectRow}>
          <p className={styles.connectText}>No YouTube channel is connected. Uploads need the LokLens channel.</p>
          <a className={footage.button} href="/api/youtube/connect/start">
            Connect LokLens YouTube
          </a>
        </div>
      )}

      {error && <p className={footage.error}>{error}</p>}
    </section>
  )
}
