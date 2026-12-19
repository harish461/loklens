/**
 * Facebook Page publishing: landscape videos and Reels. Independent of YouTube and Instagram.
 *
 * - Reels: the resumable flow on /{page-id}/video_reels (start → upload to the rupload host → finish).
 * - Landscape video: a single multipart POST to /{page-id}/videos. Files over about 1 GB need the resumable
 *   flow for /videos; that is left for a later step and reported as a permanent error for now.
 *
 * The Page access token is passed in by the caller; it is never stored or logged here.
 * Docs: https://developers.facebook.com/docs/video-api/guides/reels-publishing/
 *       https://developers.facebook.com/docs/graph-api/reference/page/videos/
 */
import { graphGet, graphPost, graphUrl, MetaApiError, readGraph, type FetchLike } from './graph'

const SINGLE_REQUEST_MAX_BYTES = 1024 * 1024 * 1024

export type FacebookReelResult = { videoId: string }

/** Publish a vertical video as a Facebook Reel on the Page. */
export async function publishFacebookReel(input: {
  version: string
  pageId: string
  pageToken: string
  file: Uint8Array
  description: string
  /** false keeps the Reel as a draft on the Page (only admins see it). Development uses false. */
  published: boolean
  fetchImpl?: FetchLike
}): Promise<FacebookReelResult> {
  const f = input.fetchImpl ?? fetch
  const fileSize = input.file.byteLength
  if (fileSize === 0) throw new MetaApiError('The video file is empty.', 400, null, 'permanent')

  // 1. Start: Meta returns a video id and the upload address.
  const start = await graphPost<{ video_id: string; upload_url: string }>(
    input.version,
    input.pageToken,
    `${input.pageId}/video_reels`,
    { upload_phase: 'start' },
    'Facebook Reel start',
    f,
  )

  // 2. Upload the bytes to the upload host. This host uses the "OAuth" scheme with the same token.
  const up = await f(start.upload_url, {
    method: 'POST',
    headers: {
      Authorization: `OAuth ${input.pageToken}`,
      offset: '0',
      file_size: String(fileSize),
      'Content-Type': 'application/octet-stream',
    },
    body: input.file as unknown as BodyInit,
    signal: AbortSignal.timeout(10 * 60_000),
  })
  await readGraph<{ success?: boolean }>(up, 'Facebook Reel upload')

  // 3. Finish: publish the uploaded Reel with its description.
  await graphPost<{ success?: boolean }>(
    input.version,
    input.pageToken,
    `${input.pageId}/video_reels`,
    { upload_phase: 'finish', video_id: start.video_id, video_state: input.published ? 'PUBLISHED' : 'DRAFT', description: input.description },
    'Facebook Reel finish',
    f,
  )
  return { videoId: start.video_id }
}

/** Publish a landscape video to the Page (single request; see the size note above). */
export async function publishFacebookVideo(input: {
  version: string
  pageId: string
  pageToken: string
  file: Uint8Array
  fileName: string
  title: string
  description: string
  published: boolean
  fetchImpl?: FetchLike
}): Promise<FacebookReelResult> {
  if (input.file.byteLength > SINGLE_REQUEST_MAX_BYTES) {
    throw new MetaApiError('This video is larger than 1 GB; the resumable Facebook upload is not built yet.', 413, null, 'permanent')
  }
  const f = input.fetchImpl ?? fetch
  const form = new FormData()
  form.set('title', input.title)
  form.set('description', input.description)
  form.set('published', input.published ? 'true' : 'false')
  form.set('source', new Blob([input.file as BlobPart], { type: 'video/mp4' }), input.fileName)

  const res = await f(graphUrl(input.version, `${input.pageId}/videos`), {
    method: 'POST',
    headers: { Authorization: `Bearer ${input.pageToken}` },
    body: form,
    signal: AbortSignal.timeout(15 * 60_000),
  })
  const body = await readGraph<{ id: string }>(res, 'Facebook video upload')
  return { videoId: body.id }
}

export type FacebookVideoState = 'processing' | 'ready' | 'error'

/** Processing state of a Reel or video after upload. Field names: verify with a test video (see the setup guide). */
export async function facebookVideoState(input: {
  version: string
  videoId: string
  pageToken: string
  fetchImpl?: FetchLike
}): Promise<FacebookVideoState> {
  const body = await graphGet<{ status?: { video_status?: string } }>(
    input.version,
    input.pageToken,
    input.videoId,
    { fields: 'status' },
    'Facebook video status',
    input.fetchImpl,
  )
  const s = body.status?.video_status
  if (s === 'ready') return 'ready'
  if (s === 'error' || s === 'expired') return 'error'
  return 'processing'
}
