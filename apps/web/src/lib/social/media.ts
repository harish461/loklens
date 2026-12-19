/**
 * Short-lived links to a footage video, for Instagram (Meta fetches the video from a public https address).
 * The footage is stored as segments, so it is served by our own route rather than a single presigned file.
 * The link is an encrypted token with the footage id and an expiry; it cannot be made without the server key.
 */
import { decryptSecret, encryptSecret } from '@/lib/google/crypto'

const LINK_MINUTES = 120

export function sealMediaToken(footageId: number): string {
  return encryptSecret(JSON.stringify({ f: footageId, e: Date.now() + LINK_MINUTES * 60_000 }))
}

/** The footage id when the token is valid and not expired; otherwise null. */
export function openMediaToken(token: string): number | null {
  try {
    const body = JSON.parse(decryptSecret(token)) as { f: number; e: number }
    if (typeof body.f !== 'number' || typeof body.e !== 'number' || body.e < Date.now()) return null
    return body.f
  } catch {
    return null
  }
}

/** The absolute https address Meta fetches. Needs NEXT_PUBLIC_SITE_URL to be the public site address. */
export function publicMediaUrl(footageId: number): string {
  const base = (process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/$/, '')
  return `${base}/api/social/media/${encodeURIComponent(sealMediaToken(footageId))}`
}
