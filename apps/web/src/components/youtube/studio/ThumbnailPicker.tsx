'use client'

import { useEffect, useMemo, useState } from 'react'

import footage from '@/components/footage/footage.module.css'
import { IMAGE_ACCEPT } from '@/components/youtube/reporterUpload'
import { checkThumbnail, formatSize } from '@/lib/youtube/studioRules'

import s from './redesign.module.css'

type Props = {
  /** A newly chosen thumbnail file, if any. */
  file: File | null
  /** The thumbnail already saved on the post, shown when no new file is chosen. */
  currentUrl: string | null
  disabled: boolean
  /** False when removing is not possible (a live YouTube video keeps its custom thumbnail). */
  canRemove?: boolean
  onPick: (f: File) => void
  onRemove: () => void
}

/** Optional thumbnail: drag-and-drop or browse, a 16:9 preview, replace and remove. Invalid files are refused. */
export function ThumbnailPicker({ file, currentUrl, disabled, canRemove = true, onPick, onRemove }: Props) {
  const [error, setError] = useState('')
  const [over, setOver] = useState(false)
  const url = useMemo(() => (file ? URL.createObjectURL(file) : ''), [file])
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url)
  }, [url])

  function choose(f: File | null) {
    if (!f) return
    const bad = checkThumbnail(f)
    if (bad) {
      setError(bad) // keep whatever thumbnail was chosen before
      return
    }
    setError('')
    onPick(f)
  }

  const shown = file ? url : currentUrl

  if (!shown) {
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
          choose(e.dataTransfer.files.item(0))
        }}
      >
        <strong>Drop a thumbnail here, or browse</strong>
        <span className={s.sectionHint}>JPG, PNG or WebP, up to 10 MB. Use 16:9 (1280×720 or larger).</span>
        <span className={footage.buttonSecondary}>Browse image</span>
        <input type="file" accept={IMAGE_ACCEPT} hidden disabled={disabled} onChange={(e) => choose(e.target.files?.item(0) ?? null)} />
        {error && <span className={footage.error}>{error}</span>}
      </label>
    )
  }

  return (
    <div className={s.videoBox}>
      <div className={s.thumbFrame}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={shown} alt="Thumbnail preview" className={s.thumbImg} />
      </div>
      {file && (
        <p className={s.sectionHint}>
          {file.name} · {formatSize(file.size)}
        </p>
      )}
      {error && <p className={footage.error}>{error}</p>}
      <div className={s.actionRow}>
        <label className={footage.buttonSecondary}>
          Replace thumbnail
          <input type="file" accept={IMAGE_ACCEPT} hidden disabled={disabled} onChange={(e) => choose(e.target.files?.item(0) ?? null)} />
        </label>
        {canRemove && (
          <button
            type="button"
            className={footage.buttonSecondary}
            onClick={() => {
              setError('')
              onRemove()
            }}
            disabled={disabled}
          >
            Remove thumbnail
          </button>
        )}
      </div>
    </div>
  )
}
