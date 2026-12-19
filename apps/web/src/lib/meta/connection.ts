/**
 * The one LokLens Instagram account (global `meta-connection`). Server only.
 * The access token is stored encrypted in `pageTokenEnc` (kept from the Facebook setup; it now holds the Instagram
 * long-lived token). The UI only sees the username and when it was connected.
 */
import type { Payload, PayloadRequest } from 'payload'

import { decryptSecret, encryptSecret } from '@/lib/google/crypto'
import type { MetaConnection } from '@/payload-types'

const SLUG = 'meta-connection'

export interface MetaStatus {
  /** The Instagram professional account is connected and has a token. */
  connected: boolean
  /** Kept for the studio's card layout; Instagram login has no Page. */
  igConnected: boolean
  pageName: string
  igUsername: string
  connectedAt: string | null
}

export interface MetaCredentials {
  igUserId: string
  accessToken: string
  igUsername: string
}

async function read(payload: Payload, req?: PayloadRequest): Promise<MetaConnection> {
  return (await payload.findGlobal({ slug: SLUG, depth: 0, overrideAccess: true, req })) as unknown as MetaConnection
}

/** Status shown to reporters. Contains no tokens. */
export async function metaStatus(payload: Payload, req?: PayloadRequest): Promise<MetaStatus> {
  const g = await read(payload, req)
  const ok = Boolean(g.igUserId && g.pageTokenEnc)
  return {
    connected: ok,
    igConnected: ok,
    pageName: '',
    igUsername: g.igUsername ?? '',
    connectedAt: g.connectedAt ?? null,
  }
}

/** The decrypted token and account ID for server-side publishing. Null when not connected. */
export async function metaCredentials(payload: Payload): Promise<MetaCredentials | null> {
  const g = await read(payload)
  if (!g.igUserId || !g.pageTokenEnc) return null
  return {
    igUserId: g.igUserId,
    accessToken: decryptSecret(g.pageTokenEnc),
    igUsername: g.igUsername ?? '',
  }
}

export async function saveMetaConnection(
  payload: Payload,
  input: { igUserId: string; igUsername: string; accessToken: string; expiresInSeconds: number | null; userId: number },
) {
  await payload.updateGlobal({
    slug: SLUG,
    overrideAccess: true,
    data: {
      pageId: null,
      pageName: null,
      pageTokenEnc: encryptSecret(input.accessToken),
      igUserId: input.igUserId,
      igUsername: input.igUsername,
      connectedBy: input.userId,
      connectedAt: new Date().toISOString(),
    },
  })
}
