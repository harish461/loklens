import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { checkMetaState, newMetaState } from '@/lib/meta/connectFlow'
import { openMediaToken, sealMediaToken } from '@/lib/social/media'
import { captionFor } from '@/lib/social/publish'

const ENV_KEYS = ['YOUTUBE_TOKEN_ENCRYPTION_KEY']
beforeEach(() => {
  process.env.YOUTUBE_TOKEN_ENCRYPTION_KEY = 'a'.repeat(64)
})
afterEach(() => {
  for (const k of ENV_KEYS) delete process.env[k]
})

describe('media links for Instagram', () => {
  it('opens a fresh token back to its footage id', () => {
    expect(openMediaToken(sealMediaToken(42))).toBe(42)
  })

  it('rejects a tampered or garbage token', () => {
    expect(openMediaToken('not-a-token')).toBeNull()
    // change the encrypted body itself: the authentication tag must reject it
    const parts = sealMediaToken(42).split(':')
    parts[3] = (parts[3][0] === 'A' ? 'B' : 'A') + parts[3].slice(1)
    expect(openMediaToken(parts.join(':'))).toBeNull()
  })
})

describe('connect state', () => {
  it('accepts the state for the same reporter and cookie', () => {
    const s = newMetaState(7)
    expect(checkMetaState(s, s, 7)).toBe(true)
  })

  it('rejects another reporter, a different cookie, or a missing cookie', () => {
    const s = newMetaState(7)
    expect(checkMetaState(s, s, 8)).toBe(false)
    expect(checkMetaState(s, 'other', 7)).toBe(false)
    expect(checkMetaState(s, undefined, 7)).toBe(false)
  })
})

describe('caption', () => {
  it('puts hashtags on the last line, after the description', () => {
    expect(captionFor('आज की खबर', ['#Dehradun', '#News'])).toBe('आज की खबर\n\n#Dehradun #News')
  })

  it('omits the hashtag line when there are none', () => {
    expect(captionFor('Only text', [])).toBe('Only text')
  })
})
