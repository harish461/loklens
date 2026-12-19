'use client'

import s from './redesign.module.css'

export type Visibility = 'public' | 'private'

const OPTIONS: { value: Visibility; title: string; text: string }[] = [
  {
    value: 'private',
    title: 'Private',
    text: 'Only the LokLens channel owner and Google accounts they invite can watch it. Other visitors cannot find or play it.',
  },
  {
    value: 'public',
    title: 'Public',
    text: 'Anyone can watch it. It can appear in YouTube search, recommendations and on the channel.',
  },
]

/**
 * Visibility for the YouTube upload. Private is the default. Public is greyed out when this server does not allow
 * public uploads (every server except production), and the server enforces the same rule.
 */
export function VisibilityPicker({
  value,
  onChange,
  publicAllowed,
  disabled,
}: {
  value: Visibility
  onChange: (v: Visibility) => void
  publicAllowed: boolean
  disabled: boolean
}) {
  return (
    <div className={s.formats} role="radiogroup" aria-label="Video visibility">
      {OPTIONS.map((o) => {
        const on = value === o.value
        const off = o.value === 'public' && !publicAllowed
        return (
          <label
            key={o.value}
            className={`${s.formatOption} ${on ? s.formatOptionOn : ''} ${off ? s.optionOff : ''}`}
          >
            <input
              type="radio"
              name="video-visibility"
              value={o.value}
              checked={on}
              disabled={disabled || off}
              onChange={() => onChange(o.value)}
              className={s.visuallyHidden}
            />
            <strong>
              {o.title} {on ? '· selected' : ''}
            </strong>
            <span className={s.sectionHint}>{o.text}</span>
            {off && <span className={s.sectionHint}>Turned off on this server (development). Enabled only on production.</span>}
          </label>
        )
      })}
    </div>
  )
}
