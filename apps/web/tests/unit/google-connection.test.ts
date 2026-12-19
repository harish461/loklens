import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { decryptSecret, encryptSecret } from '@/lib/google/crypto'
import { authorizationUrl, redirectUri, YOUTUBE_SCOPES } from '@/lib/google/connectFlow'

const KEY = 'a'.repeat(64)

describe('connection encryption', () => {
  beforeEach(() => {
    process.env.YOUTUBE_TOKEN_ENCRYPTION_KEY = KEY
  })
  afterEach(() => {
    delete process.env.YOUTUBE_TOKEN_ENCRYPTION_KEY
  })

  it('round-trips a refresh token and never stores it in plain text', () => {
    const sealed = encryptSecret('1//refresh-token-example')
    expect(sealed).not.toContain('refresh-token-example')
    expect(decryptSecret(sealed)).toBe('1//refresh-token-example')
  })

  it('uses a fresh IV each time', () => {
    expect(encryptSecret('same')).not.toBe(encryptSecret('same'))
  })

  it('refuses to decrypt with a different key', () => {
    const sealed = encryptSecret('secret')
    process.env.YOUTUBE_TOKEN_ENCRYPTION_KEY = 'b'.repeat(64)
    expect(() => decryptSecret(sealed)).toThrow()
  })

  it('refuses to run without a valid 64-hex key', () => {
    process.env.YOUTUBE_TOKEN_ENCRYPTION_KEY = 'short'
    expect(() => encryptSecret('x')).toThrow(/64 hex/)
  })
})

describe('sign-in link', () => {
  beforeEach(() => {
    process.env.YOUTUBE_OAUTH_CLIENT_ID = 'client-id.apps.googleusercontent.com'
    process.env.NEXT_PUBLIC_SITE_URL = 'http://localhost:3000/'
  })

  it('asks only for the upload and channel-list scopes, offline, with consent', () => {
    expect(YOUTUBE_SCOPES).toEqual(['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'])
    const url = new URL(authorizationUrl('state-123'))
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(url.searchParams.get('access_type')).toBe('offline')
    expect(url.searchParams.get('prompt')).toBe('consent')
    expect(url.searchParams.get('state')).toBe('state-123')
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:3000/api/youtube/connect/callback')
    expect(url.searchParams.get('client_secret')).toBeNull()
  })

  it('builds the callback address from the site URL, without a trailing slash', () => {
    expect(redirectUri()).toBe('http://localhost:3000/api/youtube/connect/callback')
  })
})
