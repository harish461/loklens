'use client'

import { useState, type ClipboardEvent, type KeyboardEvent } from 'react'

import footage from '@/components/footage/footage.module.css'
import { HASHTAG_LIMIT, TAG_LIMIT, addChip, normalizeHashtag, normalizeTag } from '@/lib/youtube/studioRules'

import s from './redesign.module.css'

type Props = {
  kind: 'tag' | 'hashtag'
  id: string
  label: string
  hint: string
  placeholder: string
  values: string[]
  onChange: (values: string[]) => void
  disabled: boolean
}

/**
 * Chip input. Enter or comma adds a chip (a space does too for hashtags). Backspace on an empty box removes the
 * last chip. Click a chip's text to edit it, or its × to remove it. Duplicates are refused.
 */
export function TagInput({ kind, id, label, hint, placeholder, values, onChange, disabled }: Props) {
  const [draft, setDraft] = useState('')
  const limit = kind === 'tag' ? TAG_LIMIT : HASHTAG_LIMIT
  const normalize = kind === 'tag' ? normalizeTag : normalizeHashtag
  const full = values.length >= limit

  function commit(raws: string[]) {
    let next = values
    for (const raw of raws) {
      const v = normalize(raw)
      if (v && next.length < limit) next = addChip(next, v)
    }
    if (next !== values) onChange(next)
  }

  /** Commas (and spaces, for hashtags) split on the text itself, so phone keyboards that send no key events work too. */
  function onDraftChange(v: string) {
    const splitter = kind === 'tag' ? /,/ : /[\s,]/
    if (!splitter.test(v)) {
      setDraft(v)
      return
    }
    const parts = v.split(splitter)
    const last = parts.pop() ?? ''
    commit(parts)
    setDraft(last)
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault()
      commit([draft])
      setDraft('')
      return
    }
    if (e.key === 'Backspace' && draft === '' && values.length > 0) {
      onChange(values.slice(0, -1))
    }
  }

  function onPaste(e: ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData('text')
    const splitter = kind === 'tag' ? /[,\n]/ : /[\s,]+/
    if (!splitter.test(text.trim())) return // a single word pastes as normal text
    e.preventDefault()
    commit([draft, ...text.split(splitter)])
    setDraft('')
  }

  function editAt(index: number) {
    const v = values[index]
    onChange(values.filter((_, j) => j !== index))
    setDraft(v)
  }

  return (
    <div className={footage.field}>
      <label htmlFor={id} className={footage.label}>
        {label}
      </label>
      <span className={footage.hint}>{hint}</span>
      <div className={s.chipField}>
        {values.map((v, i) => (
          <span key={v} className={s.chip}>
            <button type="button" className={s.chipText} onClick={() => editAt(i)} disabled={disabled} title="Edit">
              {v}
            </button>
            <button
              type="button"
              className={s.chipRemove}
              onClick={() => onChange(values.filter((_, j) => j !== i))}
              disabled={disabled}
              aria-label={`Remove ${v}`}
            >
              ×
            </button>
          </span>
        ))}
        <input
          id={id}
          className={s.chipInput}
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onBlur={() => {
            commit([draft])
            setDraft('')
          }}
          placeholder={values.length === 0 ? placeholder : ''}
          disabled={disabled || full}
          autoComplete="off"
        />
      </div>
      <span className={s.counter}>
        {values.length}/{limit}
      </span>
    </div>
  )
}
