/**
 * The one LokLens YouTube connection (global `youtube-connection`). Server only. The refresh token is stored
 * encrypted; the UI only ever sees the channel name, its picture and when it was connected.
 */
import type { Payload, PayloadRequest } from 'payload'

import type { YoutubeConnection } from '@/payload-types'

import { decryptSecret, encryptSecret } from './crypto'

export const PENDING_MINUTES = 30

export interface ChannelChoice {
  id: string
  title: string
  thumbnail: string
}

export interface ConnectionStatus {
  connected: boolean
  channelTitle: string
  channelThumbnail: string
  connectedAt: string | null
}

type Global = YoutubeConnection

const SLUG = 'youtube-connection'

async function read(payload: Payload, req?: PayloadRequest): Promise<Global> {
  return (await payload.findGlobal({ slug: SLUG, depth: 0, overrideAccess: true, req })) as unknown as Global
}

/** The status shown to reporters. Contains no tokens. */
export async function connectionStatus(payload: Payload, req?: PayloadRequest): Promise<ConnectionStatus> {
  const g = await read(payload, req)
  return {
    connected: Boolean(g.refreshTokenEnc && g.channelId),
    channelTitle: g.channelTitle ?? '',
    channelThumbnail: g.channelThumbnail ?? '',
    connectedAt: g.connectedAt ?? null,
  }
}

/** The decrypted refresh token of the stored connection, or null. Used only by server code. */
export async function storedRefreshToken(payload: Payload, req?: PayloadRequest): Promise<string | null> {
  const g = await read(payload, req)
  if (!g.refreshTokenEnc) return null
  return decryptSecret(g.refreshTokenEnc)
}

/** Holds a consent until the reporter picks a channel. Replaces any earlier pending consent. */
export async function savePending(payload: Payload, input: { refreshToken: string; channels: ChannelChoice[]; userId: number }) {
  await payload.updateGlobal({
    slug: SLUG,
    overrideAccess: true,
    data: {
      pendingTokenEnc: encryptSecret(input.refreshToken),
      pendingChannels: input.channels,
      pendingBy: input.userId,
      pendingAt: new Date().toISOString(),
    },
  })
}

/** The waiting consent, if it belongs to this reporter and is recent. */
export async function readPending(payload: Payload, userId: number): Promise<{ refreshToken: string; channels: ChannelChoice[] } | null> {
  const g = await read(payload)
  if (!g.pendingTokenEnc || g.pendingBy !== userId || !g.pendingAt) return null
  if (Date.now() - new Date(g.pendingAt).getTime() > PENDING_MINUTES * 60_000) return null
  return { refreshToken: decryptSecret(g.pendingTokenEnc), channels: (g.pendingChannels as unknown as ChannelChoice[] | null) ?? [] }
}

export async function clearPending(payload: Payload) {
  await payload.updateGlobal({
    slug: SLUG,
    overrideAccess: true,
    data: { pendingTokenEnc: null, pendingChannels: null, pendingBy: null, pendingAt: null },
  })
}

/** Stores the chosen channel with its refresh token and clears the pending consent. */
export async function saveConnection(payload: Payload, input: { refreshToken: string; channel: ChannelChoice; userId: number }) {
  await payload.updateGlobal({
    slug: SLUG,
    overrideAccess: true,
    data: {
      channelId: input.channel.id,
      channelTitle: input.channel.title,
      channelThumbnail: input.channel.thumbnail,
      refreshTokenEnc: encryptSecret(input.refreshToken),
      connectedBy: input.userId,
      connectedAt: new Date().toISOString(),
      pendingTokenEnc: null,
      pendingChannels: null,
      pendingBy: null,
      pendingAt: null,
    },
  })
}

/** Removes the stored connection. Reporters can then connect again. */
export async function disconnect(payload: Payload) {
  await payload.updateGlobal({
    slug: SLUG,
    overrideAccess: true,
    data: {
      channelId: null,
      channelTitle: null,
      channelThumbnail: null,
      refreshTokenEnc: null,
      connectedBy: null,
      connectedAt: null,
      pendingTokenEnc: null,
      pendingChannels: null,
      pendingBy: null,
      pendingAt: null,
    },
  })
}
