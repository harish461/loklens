/**
 * Instagram Reels publishing through the Instagram API with Instagram Login (no Facebook Page needed).
 *
 * Flow: create a media container from a public video URL → poll its status until FINISHED → publish it → read the
 * permalink. Instagram cannot take a file upload here, so the video must be reachable at `videoUrl` while Meta
 * fetches it; our server serves it through a signed link (see lib/social/media.ts).
 *
 * Docs: https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/content-publishing
 * Limit: Meta applies a daily publishing limit per account. Check the current value in the Meta docs before go-live.
 */
import { MetaApiError, readGraph, type FetchLike } from './graph'

export const IG_GRAPH_HOST = 'https://graph.instagram.com'

export type ContainerStatus = 'IN_PROGRESS' | 'FINISHED' | 'ERROR' | 'EXPIRED' | 'PUBLISHED'

export type InstagramReelResult = { mediaId: string; permalink: string | null }

/** Wait between status checks, and how long to wait in total before giving up (the caller reports a retry). */
export const IG_POLL_MS = 15_000
export const IG_MAX_WAIT_MS = 5 * 60_000

const TIMEOUT_MS = 60_000

/** Instagram API call with the token in the header. Path is relative to the version, e.g. `IG_USER/media`. */
async function igCall<T>(version: string, token: string, method: 'GET' | 'POST', path: string, fields: Record<string, string>, what: string, f: FetchLike): Promise<T> {
  const url = new URL(`${IG_GRAPH_HOST}/${version}/${path.replace(/^\//, '')}`)
  const init: RequestInit = { method, headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT_MS) }
  if (method === 'GET') {
    for (const [k, v] of Object.entries(fields)) url.searchParams.set(k, v)
  } else {
    init.body = new URLSearchParams(fields)
    init.headers = { ...(init.headers as Record<string, string>), 'Content-Type': 'application/x-www-form-urlencoded' }
  }
  return readGraph<T>(await f(url, init), what)
}

export async function publishInstagramReel(input: {
  version: string
  igUserId: string
  token: string
  videoUrl: string
  caption: string
  coverUrl?: string
  fetchImpl?: FetchLike
  sleep?: (ms: number) => Promise<void>
  pollMs?: number
  maxWaitMs?: number
}): Promise<InstagramReelResult> {
  const f = input.fetchImpl ?? fetch
  const sleep = input.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  const pollMs = input.pollMs ?? IG_POLL_MS
  const maxWaitMs = input.maxWaitMs ?? IG_MAX_WAIT_MS

  if (!/^https:\/\//.test(input.videoUrl)) {
    throw new MetaApiError('The Instagram video link must be a https address.', 400, null, 'permanent')
  }

  // 1. Create the container (Meta fetches the video from videoUrl).
  const fields: Record<string, string> = {
    media_type: 'REELS',
    video_url: input.videoUrl,
    caption: input.caption,
    share_to_feed: 'true',
  }
  if (input.coverUrl) fields.cover_url = input.coverUrl
  const container = await igCall<{ id: string }>(input.version, input.token, 'POST', `${input.igUserId}/media`, fields, 'Instagram container', f)

  // 2. Wait until Meta has processed the video.
  const deadline = Date.now() + maxWaitMs
  for (;;) {
    const st = await igCall<{ status_code?: ContainerStatus; status?: string }>(
      input.version,
      input.token,
      'GET',
      container.id,
      { fields: 'status_code,status' },
      'Instagram container status',
      f,
    )
    if (st.status_code === 'FINISHED') break
    if (st.status_code === 'ERROR' || st.status_code === 'EXPIRED') {
      throw new MetaApiError(`Instagram could not process the Reel (${st.status_code}).`, 422, null, 'permanent')
    }
    if (Date.now() >= deadline) {
      throw new MetaApiError('Instagram is still processing the Reel; it will be checked again.', 504, null, 'retry')
    }
    await sleep(pollMs)
  }

  // 3. Publish the finished container.
  const pub = await igCall<{ id: string }>(input.version, input.token, 'POST', `${input.igUserId}/media_publish`, { creation_id: container.id }, 'Instagram publish', f)

  // 4. Read the permalink for My Posts.
  let permalink: string | null = null
  try {
    const m = await igCall<{ permalink?: string }>(input.version, input.token, 'GET', pub.id, { fields: 'permalink' }, 'Instagram permalink', f)
    permalink = m.permalink ?? null
  } catch {
    permalink = null // the post is live even if the link lookup fails
  }
  return { mediaId: pub.id, permalink }
}
