/**
 * Shared pieces of the reporter's "Connect LokLens YouTube" sign-in: the scopes, the redirect address, and the
 * channel list of the signed-in Google account. Server only.
 */
import { googleClientId } from './oauth'
import type { ChannelChoice } from './connection'

/** Only what uploads and the channel list need. */
export const YOUTUBE_SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly']

export const CONNECT_STATE_COOKIE = 'yt_connect_state'

export function redirectUri(): string {
  const base = (process.env.NEXT_PUBLIC_SITE_URL ?? '').trim().replace(/\/$/, '')
  return `${base}/api/youtube/connect/callback`
}

export function authorizationUrl(state: string): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  url.search = new URLSearchParams({
    client_id: googleClientId(),
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: YOUTUBE_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  }).toString()
  return url.toString()
}

/** The channels on the signed-in Google account (channels.list mine=true). Empty when there are none. */
export async function listMyChannels(accessToken: string): Promise<ChannelChoice[]> {
  const res = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true&maxResults=50', {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(20_000),
  })
  if (!res.ok) throw new Error(`The YouTube channels could not be listed (HTTP ${res.status}).`)
  const body = (await res.json()) as { items?: { id?: string; snippet?: { title?: string; thumbnails?: Record<string, { url?: string }> } }[] }
  return (body.items ?? [])
    .filter((i): i is { id: string; snippet?: { title?: string; thumbnails?: Record<string, { url?: string }> } } => typeof i.id === 'string')
    .map((i) => ({
      id: i.id,
      title: (i.snippet?.title ?? 'Untitled channel').slice(0, 200),
      thumbnail: (i.snippet?.thumbnails?.default?.url ?? i.snippet?.thumbnails?.medium?.url ?? '').slice(0, 500),
    }))
}
