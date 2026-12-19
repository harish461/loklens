'use client'

import { useEffect, useMemo, useState } from 'react'

import footage from '@/components/footage/footage.module.css'
import { VIDEO_ACCEPT, type Facts } from '@/components/youtube/reporterUpload'
import { checkFormat, describeShape, formatDuration, formatSize, type VideoFormat } from '@/lib/youtube/studioRules'

import s from './redesign.module.css'

type Props = {
  /** A newly chosen video file, if any. */
  file: File | null
  facts: Facts | null
  reading: boolean
  format: VideoFormat | null
  error: string
  disabled: boolean
  /** Title of the video already saved on the post, shown when no new file is chosen. */
  current: string | null
  onPick: (f: File | null) => void
}

/** Drag-and-drop or browse for the video, then preview it with its size, duration, dimensions and aspect ratio. */
export function VideoPicker({ file, facts, reading, format, error, disabled, current, onPick }: Props) {
  const [over, setOver] = useState(false)
  const url = useMemo(() => (file ? URL.createObjectURL(file) : ''), [file])
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url)
  }, [url])

  if (!file && !current) {
    return (
      <label
        className={`${s.dropzone} ${over ? s.dropzoneOver : ''} ${disabled ? s.disabledZone : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          onPick(e.dataTransfer.files.item(0))
        }}
      >
        <strong>Drop your video here, or browse</strong>
        <span className={s.sectionHint}>MP4, MOV, M4V or WebM.</span>
        <span className={footage.buttonSecondary}>Browse video</span>
        <input type="file" accept={VIDEO_ACCEPT} hidden disabled={disabled} onChange={(e) => onPick(e.target.files?.item(0) ?? null)} />
        {error && <span className={footage.error}>{error}</span>}
      </label>
    )
  }

  if (!file && current) {
    return (
      <div className={s.videoBox}>
        <p className={s.sectionHint}>
          Current video: <strong>{current}</strong>. Replace it only if you want a different video.
        </p>
        {error && <p className={footage.error}>{error}</p>}
        <div className={s.actionRow}>
          <label className={footage.buttonSecondary}>
            Replace video
            <input type="file" accept={VIDEO_ACCEPT} hidden disabled={disabled} onChange={(e) => onPick(e.target.files?.item(0) ?? null)} />
          </label>
        </div>
      </div>
    )
  }

  const w = facts?.width ?? null
  const h = facts?.height ?? null
  const known = w !== null && h !== null && w > 0 && h > 0
  const portrait = w !== null && h !== null && h > w
  const shape = known ? describeShape(w, h) : reading ? 'Reading…' : 'Unknown'
  const fit = format && known && !reading ? checkFormat(format, w, h) : null

  return (
    <div className={s.videoBox}>
      <video className={portrait ? s.previewPortrait : s.preview} src={url} controls playsInline preload="metadata" />

      <dl className={s.facts}>
        <div>
          <dt>File</dt>
          <dd>{file?.name}</dd>
        </div>
        <div>
          <dt>Size</dt>
          <dd>{file ? formatSize(file.size) : ''}</dd>
        </div>
        <div>
          <dt>Duration</dt>
          <dd>{reading ? 'Reading…' : formatDuration(facts?.durationSeconds ?? null)}</dd>
        </div>
        <div>
          <dt>Dimensions</dt>
          <dd>{known ? `${w}×${h}` : reading ? '…' : 'Unknown'}</dd>
        </div>
        <div>
          <dt>Aspect ratio</dt>
          <dd>{shape}</dd>
        </div>
      </dl>

      {(fit || error) && <p className={footage.error}>{fit ?? error}</p>}

      <div className={s.actionRow}>
        <label className={footage.buttonSecondary}>
          Replace video
          <input type="file" accept={VIDEO_ACCEPT} hidden disabled={disabled} onChange={(e) => onPick(e.target.files?.item(0) ?? null)} />
        </label>
        <button type="button" className={footage.buttonSecondary} onClick={() => onPick(null)} disabled={disabled}>
          Remove video
        </button>
      </div>
    </div>
  )
}
