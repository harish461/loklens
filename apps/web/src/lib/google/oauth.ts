/**
 * Google OAuth for server jobs and the YouTube connection. Server only: the client secret is read here and nowhere
 * else, and it never leaves the server. A refresh token (from the stored connection, or the env fallback) is traded
 * for a short-lived access token, cached in memory until shortly before it expires. Values are never logged.
 *
 * Env (server only): YOUTUBE_OAUTH_CLIENT_ID, YOUTUBE_OAUTH_CLIENT_SECRET, and optionally YOUTUBE_OAUTH_REFRESH_TOKEN
 * (fallback when no connection is stored).
 */
import { AsyncLocalStorage } from 'node:async_hooks'

const CLIENT_NAMES = ['YOUTUBE_OAUTH_CLIENT_ID', 'YOUTUBE_OAUTH_CLIENT_SECRET'] as const
const TOKEN_URL = 'https://oauth2.googleapis.com/token'

/** Refresh token of the connection a publisher step runs for (set by withYoutubeConnection). */
const connectionScope = new AsyncLocalStorage<string>()
const cache = new Map<string, { token: string; expiresAt: number }>()

export class GoogleAuthError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly reason?: string,
  ) {
    super(message)
    this.name = 'GoogleAuthError'
  }
}

/** Names (never values) of missing settings. The refresh token name is required only without a stored connection. */
export function googleOAuthProblems(hasConnection = false): string[] {
  const names: string[] = [...CLIENT_NAMES]
  if (!hasConnection) names.push('YOUTUBE_OAUTH_REFRESH_TOKEN')
  return names.filter((n) => !process.env[n]?.trim())
}

export function googleClientId(): string {
  return process.env.YOUTUBE_OAUTH_CLIENT_ID?.trim() ?? ''
}

/** Runs `fn` with the given stored refresh token, so every Google call inside uses that connection. */
export function withYoutubeConnection<T>(refreshToken: string, fn: () => Promise<T>): Promise<T> {
  return connectionScope.run(refreshToken, fn)
}

async function tokenRequest(params: Record<string, string>): Promise<{ access_token?: string; refresh_token?: string; expires_in?: number; error?: string }> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({
      client_id: process.env.YOUTUBE_OAUTH_CLIENT_ID!.trim(),
      client_secret: process.env.YOUTUBE_OAUTH_CLIENT_SECRET!.trim(),
      ...params,
    }),
    signal: AbortSignal.timeout(20_000),
  })
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string }
  if (!res.ok) throw new GoogleAuthError(`Google token request failed: ${body.error ?? res.status}`, res.status, body.error)
  return body
}

/** A short-lived access token for a refresh token, cached until shortly before it expires. */
export async function accessTokenFor(refreshToken: string): Promise<string> {
  const hit = cache.get(refreshToken)
  if (hit && hit.expiresAt > Date.now() + 60_000) return hit.token
  const missing = googleOAuthProblems(true)
  if (missing.length) throw new GoogleAuthError(`Missing ${missing.join(', ')}`, 0)
  const body = await tokenRequest({ refresh_token: refreshToken, grant_type: 'refresh_token' })
  if (!body.access_token) throw new GoogleAuthError('Google token refresh returned no access token.', 0)
  cache.set(refreshToken, { token: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 })
  return body.access_token
}

/** The access token for the current connection, or for the env fallback when none is stored. */
export async function googleAccessToken(): Promise<string> {
  const scoped = connectionScope.getStore()
  if (scoped) return accessTokenFor(scoped)
  const envToken = process.env.YOUTUBE_OAUTH_REFRESH_TOKEN?.trim()
  if (!envToken) throw new GoogleAuthError('Missing YOUTUBE_OAUTH_REFRESH_TOKEN', 0)
  return accessTokenFor(envToken)
}

/** Exchanges the code from the sign-in redirect for tokens. The refresh token comes only with consent. */
export async function exchangeAuthCode(code: string, redirectUri: string): Promise<{ accessToken: string; refreshToken: string | null }> {
  const body = await tokenRequest({ code, redirect_uri: redirectUri, grant_type: 'authorization_code' })
  if (!body.access_token) throw new GoogleAuthError('Google sign-in returned no access token.', 0)
  return { accessToken: body.access_token, refreshToken: body.refresh_token ?? null }
}

/** For tests. */
export function clearGoogleTokenCache(): void {
  cache.clear()
}
