'use client'

import { Maximize, Pause, Play, Video, Volume2, VolumeX } from 'lucide-react'
import { useCallback, useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from 'react'

import { formatTimecode } from '@/lib/video-studio/format'

import styles from './studio.module.css'
import { cx } from './ui'

export interface PlayerHandle {
  seek: (sec: number) => void
  play: () => void
  pause: () => void
}

export type PreviewShape = 'landscape' | 'vertical' | 'square'

const noopSubscribe = () => () => {}

/** MediaRecorder and fragmented MP4 files report Infinity (or NaN) until fully read. */
const finiteDuration = (d: number) => (Number.isFinite(d) && d > 0 ? d : 0)

export interface VideoPreviewPlayerProps {
  src: string | null
  poster?: string | null
  shape?: PreviewShape
  /** Crop the picture to the frame (cover) instead of letterboxing it. */
  fill?: boolean
  zoom?: number
  filter?: string
  /** Overlays drawn over the picture (headline, subtitles, lower third). Receives the current time. */
  overlay?: (timeSec: number) => ReactNode
  onTime?: (timeSec: number, durationSec: number) => void
  onDuration?: (durationSec: number) => void
  emptyText?: string
  /** Length to show when the file does not report one (fragmented MP4 can report Infinity until fully read). */
  durationHint?: number
  label: string
  ref?: Ref<PlayerHandle>
}

/** Lightweight HTML5 player; heavy pages load it with next/dynamic. */
export default function VideoPreviewPlayer({ src, poster, shape = 'landscape', fill, zoom = 1, filter, overlay, onTime, onDuration, emptyText, durationHint, label, ref }: VideoPreviewPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(1)
  const [muted, setMuted] = useState(false)
  const [failed, setFailed] = useState(false)
  const [prevSrc, setPrevSrc] = useState(src)
  // Only rendered on the client (next/dynamic, ssr: false), so document is available.
  const canFullscreen = useSyncExternalStore(
    noopSubscribe,
    () => Boolean(document.fullscreenEnabled),
    () => false,
  )

  // New source: reset playback state during render (React's "adjust state on prop change" pattern).
  if (src !== prevSrc) {
    setPrevSrc(src)
    setFailed(false)
    setTime(0)
    setDuration(0)
    setPlaying(false)
  }

  // The source is attached here rather than as a JSX prop: the cleanup strips it to release the decoder, and
  // React would not put an unchanged prop back when the effect re-runs (strict mode, remounts).
  // `failed` is a dependency because the <video> element is unmounted and remounted when it flips.
  useEffect(() => {
    const v = videoRef.current
    if (!v || !src) return
    v.src = src
    return () => {
      v.pause()
      v.removeAttribute('src')
      v.load()
    }
  }, [src, failed])

  const seek = useCallback((sec: number) => {
    const v = videoRef.current
    if (!v) return
    const d = Number.isFinite(v.duration) ? v.duration : 0
    v.currentTime = Math.max(0, d ? Math.min(d, sec) : sec)
    setTime(v.currentTime)
  }, [])

  const toggle = useCallback(() => {
    const v = videoRef.current
    if (!v || !src) return
    if (v.paused) void v.play().catch(() => setPlaying(false))
    else v.pause()
  }, [src])

  useImperativeHandle(
    ref,
    () => ({
      seek,
      play: () => void videoRef.current?.play().catch(() => undefined),
      pause: () => videoRef.current?.pause(),
    }),
    [seek],
  )

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return
    if (e.key === ' ' || e.key === 'k') {
      e.preventDefault()
      toggle()
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      seek(time + 5)
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      seek(time - 5)
    }
  }

  const fullscreen = () => {
    const el = stageRef.current
    if (!el) return
    if (document.fullscreenElement) void document.exitFullscreen()
    else void el.requestFullscreen?.().catch(() => undefined)
  }

  return (
    <div className={styles.player}>
      <div
        ref={stageRef}
        className={cx(styles.stage, shape === 'vertical' && styles.stageVertical, shape === 'square' && styles.stageSquare)}
        tabIndex={src ? 0 : -1}
        onKeyDown={onKeyDown}
        aria-label={`${label}. Space to play or pause, arrow keys to seek.`}
        role="group"
      >
        {src && !failed ? (
          <video
            ref={videoRef}
            className={cx(styles.video, fill && styles.videoFill)}
            style={{ transform: zoom !== 1 ? `scale(${zoom})` : undefined, filter }}
            poster={poster ?? undefined}
            preload="metadata"
            playsInline
            onClick={toggle}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onLoadedMetadata={(e) => {
              const d = finiteDuration(e.currentTarget.duration) || durationHint || 0
              setDuration(d)
              onDuration?.(d)
            }}
            onDurationChange={(e) => {
              const d = finiteDuration(e.currentTarget.duration)
              if (d) setDuration(d)
            }}
            onTimeUpdate={(e) => {
              const t = e.currentTarget.currentTime
              setTime(t)
              onTime?.(t, finiteDuration(e.currentTarget.duration) || durationHint || 0)
            }}
            onVolumeChange={(e) => {
              setVolume(e.currentTarget.volume)
              setMuted(e.currentTarget.muted)
            }}
            onError={() => setFailed(true)}
          />
        ) : (
          <div className={styles.placeholder}>
            <Video size={28} />
            <span>{failed ? 'This video could not be played in the browser.' : (emptyText ?? 'No playable file for this project.')}</span>
          </div>
        )}
        {overlay?.(time)}
      </div>

      <div className={styles.controls}>
        <button type="button" className={cx(styles.btn, styles.iconBtn, styles.btnBlue)} onClick={toggle} disabled={!src || failed} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? <Pause size={15} /> : <Play size={15} />}
        </button>
        <input
          type="range"
          className={styles.seek}
          min={0}
          max={duration || 0}
          step={0.1}
          value={Math.min(time, duration || 0)}
          disabled={!src || !duration}
          onChange={(e) => seek(Number(e.target.value))}
          aria-label="Seek"
          aria-valuetext={`${formatTimecode(time)} of ${formatTimecode(duration)}`}
        />
        <span className={styles.time}>
          {formatTimecode(time)} / {formatTimecode(duration || null)}
        </span>
        <button
          type="button"
          className={cx(styles.btn, styles.btnGhost, styles.iconBtn)}
          onClick={() => {
            const v = videoRef.current
            if (v) v.muted = !v.muted
          }}
          disabled={!src}
          aria-label={muted ? 'Unmute' : 'Mute'}
        >
          {muted || volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
        </button>
        <input
          type="range"
          className={styles.volume}
          min={0}
          max={1}
          step={0.05}
          value={muted ? 0 : volume}
          disabled={!src}
          aria-label="Volume"
          onChange={(e) => {
            const v = videoRef.current
            if (!v) return
            v.volume = Number(e.target.value)
            v.muted = v.volume === 0
          }}
        />
        {canFullscreen ? (
          <button type="button" className={cx(styles.btn, styles.btnGhost, styles.iconBtn)} onClick={fullscreen} disabled={!src} aria-label="Fullscreen">
            <Maximize size={15} />
          </button>
        ) : null}
      </div>
    </div>
  )
}
