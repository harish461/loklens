'use server'

/**
 * Reporter actions for the LokLens YouTube connection. Every call re-checks the signed-in reporter. Tokens never
 * leave the server; the client only gets the channel name, picture and an error message.
 */
import { revalidatePath } from 'next/cache'

import { clearPending, connectionStatus, disconnect, readPending, saveConnection, type ConnectionStatus } from '@/lib/google/connection'
import { checkReporter } from '@/lib/reporter/session'

import { youtubeStudioEnabled } from './flags'

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string }

type Session = Extract<Awaited<ReturnType<typeof checkReporter>>, { ok: true }>['session']

async function reporter(): Promise<{ error: string } | { session: Session }> {
  if (!youtubeStudioEnabled()) return { error: 'YouTube Studio is switched off.' }
  const check = await checkReporter()
  if (!check.ok) return { error: 'Your session has ended. Please sign in again.' }
  return { session: check.session }
}

const PATH = '/reporter/social'

/** Saves the channel the reporter picked from the list. Only a channel from this consent can be chosen. */
export async function chooseYoutubeChannel(channelId: string): Promise<Result> {
  const r = await reporter()
  if ('error' in r) return { ok: false, error: r.error }
  const { payload, user } = r.session
  const pending = await readPending(payload, user.id as number)
  if (!pending) return { ok: false, error: 'The sign-in has expired. Connect again.' }
  const channel = pending.channels.find((c) => c.id === channelId)
  if (!channel) return { ok: false, error: 'That channel is not on the account you signed in with.' }
  await saveConnection(payload, { refreshToken: pending.refreshToken, channel, userId: user.id as number })
  revalidatePath(PATH)
  return { ok: true }
}

export async function cancelYoutubeChannel(): Promise<Result> {
  const r = await reporter()
  if ('error' in r) return { ok: false, error: r.error }
  await clearPending(r.session.payload)
  revalidatePath(PATH)
  return { ok: true }
}

export async function disconnectYoutube(): Promise<Result> {
  const r = await reporter()
  if ('error' in r) return { ok: false, error: r.error }
  await disconnect(r.session.payload)
  revalidatePath(PATH)
  return { ok: true }
}

/** What the connect panel shows: the stored connection and, if any, the waiting channel choices for this reporter. */
export async function youtubeConnectState(): Promise<
  Result<{ status: ConnectionStatus; choices: { id: string; title: string; thumbnail: string }[] }>
> {
  const r = await reporter()
  if ('error' in r) return { ok: false, error: r.error }
  const { payload, user } = r.session
  const status = await connectionStatus(payload)
  const pending = await readPending(payload, user.id as number)
  return { ok: true, status, choices: pending?.channels ?? [] }
}
