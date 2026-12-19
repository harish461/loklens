/**
 * "Connect Instagram": Instagram API with Instagram Login. Server side only; the app secret is never sent to the
 * browser. No Facebook Page is needed.
 *
 * Steps: the reporter is sent to Instagram's login with a state value → Instagram returns a code → the code becomes a
 * short-lived token → a long-lived token (about 60 days) → the Instagram professional account's ID and username. The
 * token is stored encrypted on the server.
 *
 * Instagram Login requires an https redirect address, so this cannot complete on http://localhost. Test it on
 * dev.loklensnews.com.
 *
 * Docs: https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login
 */
import { randomBytes } from 'node:crypto'

import type { Payload } from 'payload'

import { decryptSecret, encryptSecret } from '@/lib/google/crypto'

import { saveMetaConnection } from './connection'
import { metaConfigProblems, metaGraphVersion } from './config'
import { readGraph } from './graph'
import { IG_GRAPH_HOST } from './instagramPublish'

export const META_STATE_COOKIE = 'loklens_meta_state'
const STATE_MINUTES = 10

/** Instagram Login permissions: read the professional account and publish Reels. Request nothing else. */
export const META_SCOPES = ['instagram_business_basic', 'instagram_business_content_publish']

export function metaRedirectUri(): string {
  const base = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'
  return process.env.META_OAUTH_REDIRECT_URI?.trim() || `${base}/api/meta/connect/callback`
}

/** Instagram's own app ID and secret. Falls back to the Meta app values when the Instagram ones are not set. */
export function instagramAppId(): string {
  return process.env.META_INSTAGRAM_APP_ID?.trim() || process.env.META_APP_ID?.trim() || ''
}
function instagramAppSecret(): string {
  return process.env.META_INSTAGRAM_APP_SECRET?.trim() || process.env.META_APP_SECRET?.trim() || ''
}

/** A one-time state value, bound to the reporter and to a short expiry. Stored in a cookie and sent to Instagram. */
export function newMetaState(userId: number): string {
  const body = JSON.stringify({ u: userId, n: randomBytes(16).toString('hex'), e: Date.now() + STATE_MINUTES * 60_000 })
  return encryptSecret(body)
}

/** True only when the state is this reporter's, still valid, and matches the cookie. */
export function checkMetaState(state: string, cookieValue: string | undefined, userId: number): boolean {
  if (!cookieValue || cookieValue !== state) return false
  try {
    const body = JSON.parse(decryptSecret(state)) as { u: number; e: number }
    return body.u === userId && body.e > Date.now()
  } catch {
    return false
  }
}

export function authorizationUrl(state: string): string {
  const url = new URL('https://www.instagram.com/oauth/authorize')
  url.searchParams.set('client_id', instagramAppId())
  url.searchParams.set('redirect_uri', metaRedirectUri())
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', META_SCOPES.join(','))
  url.searchParams.set('state', state)
  url.searchParams.set('force_authentication', '1')
  return url.toString()
}

/** Exchange the code, make the token long-lived, read the account, and store it. Throws with a safe message. */
export async function connectWithCode(payload: Payload, input: { code: string; userId: number }): Promise<{ username: string }> {
  const missing = metaConfigProblems()
  if (missing.length) throw new Error(`Meta is not set up: missing ${missing.join(', ')}.`)
  const redirect = metaRedirectUri()
  if (!redirect.startsWith('https://')) throw new Error('Instagram login needs an https redirect address; test on dev.loklensnews.com.')
  const appId = instagramAppId()
  const appSecret = instagramAppSecret()
  if (!appId || !appSecret) throw new Error('Instagram app ID or secret is missing (META_INSTAGRAM_APP_ID / META_INSTAGRAM_APP_SECRET).')

  // 1. Code → short-lived token (form POST to the Instagram API).
  const exchange = await fetch('https://api.instagram.com/oauth/access_token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: appId, client_secret: appSecret, grant_type: 'authorization_code', redirect_uri: redirect, code: input.code }),
    signal: AbortSignal.timeout(60_000),
  })
  const short = await readGraph<{ data?: { access_token: string; user_id: number | string }[] }>(exchange, 'Instagram code exchange')
  const first = short.data?.[0]
  if (!first?.access_token) throw new Error('Instagram did not return a token. Try Connect Instagram again.')

  // 2. Short-lived → long-lived token (about 60 days).
  const longUrl = new URL(`${IG_GRAPH_HOST}/access_token`)
  longUrl.searchParams.set('grant_type', 'ig_exchange_token')
  longUrl.searchParams.set('client_secret', appSecret)
  longUrl.searchParams.set('access_token', first.access_token)
  const long = await readGraph<{ access_token: string; expires_in?: number }>(await fetch(longUrl, { signal: AbortSignal.timeout(60_000) }), 'Instagram long-lived token')

  // 3. Which professional account this is.
  const meUrl = new URL(`${IG_GRAPH_HOST}/${metaGraphVersion()}/me`)
  meUrl.searchParams.set('fields', 'user_id,username,account_type')
  const me = await readGraph<{ user_id?: string; id?: string; username?: string; account_type?: string }>(
    await fetch(meUrl, { headers: { Authorization: `Bearer ${long.access_token}` }, signal: AbortSignal.timeout(60_000) }),
    'Instagram account',
  )
  const igUserId = String(me.user_id ?? me.id ?? first.user_id ?? '')
  if (!igUserId) throw new Error('Instagram did not return the account ID.')

  await saveMetaConnection(payload, {
    igUserId,
    igUsername: me.username ?? '',
    accessToken: long.access_token,
    expiresInSeconds: long.expires_in ?? null,
    userId: input.userId,
  })
  return { username: me.username ?? '' }
}

