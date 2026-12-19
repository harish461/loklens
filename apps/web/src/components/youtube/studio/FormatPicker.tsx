'use client'

import { FORMATS, type VideoFormat } from '@/lib/youtube/studioRules'

import s from './redesign.module.css'

const ORDER: VideoFormat[] = ['landscape', 'portrait']

/** Two options with a visual aspect-ratio preview, so the reporter sees the difference before choosing. */
export function FormatPicker({ value, onChange, disabled }: { value: VideoFormat | null; onChange: (f: VideoFormat) => void; disabled: boolean }) {
  return (
    <div className={s.formats} role="radiogroup" aria-label="Video format">
      {ORDER.map((key) => {
        const f = FORMATS[key]
        const on = value === key
        return (
          <label key={key} className={`${s.formatOption} ${on ? s.formatOptionOn : ''}`}>
            <input
              type="radio"
              name="video-format"
              value={key}
              checked={on}
              disabled={disabled}
              onChange={() => onChange(key)}
              className={s.visuallyHidden}
            />
            <span className={`${s.ratioBox} ${key === 'landscape' ? s.ratioLandscape : s.ratioPortrait}`} aria-hidden="true">
              {f.ratio}
            </span>
            <strong>{f.label}</strong>
            <span className={s.sectionHint}>Use for: {f.uses}</span>
          </label>
        )
      })}
    </div>
  )
}
