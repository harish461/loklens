// Shared helpers for the Phase 0 spike scripts. Secrets come only from .env / .env.oauth (git-ignored)
// and are never printed.
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const HERE = path.dirname(fileURLToPath(import.meta.url))
export const OUT = path.join(HERE, 'out')
mkdirSync(OUT, { recursive: true })

export const CHANNEL_ID = 'UCQ9BfhKRBEESTPyscj1JmCg'
export const UPLOADS_PLAYLIST = `UU${CHANNEL_ID.slice(2)}`

/** Returns the named env vars or exits, naming (never printing) the missing ones. */
export function requireEnv(...names) {
  const missing = names.filter((n) => !process.env[n]?.trim())
  if (missing.length) {
    console.error(`Missing in tools/ai-spike/.env: ${missing.join(', ')}`)
    process.exit(1)
  }
  return Object.fromEntries(names.map((n) => [n, process.env[n].trim()]))
}

/** fetch with a timeout; throws with status and a short body excerpt (no headers, so no keys). */
export async function getJson(url, init = {}, timeoutMs = 30_000) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
  const text = await res.text()
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`)
  return text ? JSON.parse(text) : null
}

/** ISO 8601 duration ("PT12M3S") → seconds. */
export function isoDurationSeconds(iso) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso ?? '')
  if (!m) return null
  const [, d = 0, h = 0, min = 0, s = 0] = m.map((x) => (x === undefined ? 0 : Number(x)))
  return d * 86400 + h * 3600 + min * 60 + s
}

/** Exchanges the stored refresh token for a short-lived access token. */
export async function googleAccessToken() {
  const env = requireEnv('YOUTUBE_OAUTH_CLIENT_ID', 'YOUTUBE_OAUTH_CLIENT_SECRET', 'YOUTUBE_OAUTH_REFRESH_TOKEN')
  const body = new URLSearchParams({
    client_id: env.YOUTUBE_OAUTH_CLIENT_ID,
    client_secret: env.YOUTUBE_OAUTH_CLIENT_SECRET,
    refresh_token: env.YOUTUBE_OAUTH_REFRESH_TOKEN,
    grant_type: 'refresh_token',
  })
  const json = await getJson('https://oauth2.googleapis.com/token', { method: 'POST', body })
  return json.access_token
}
