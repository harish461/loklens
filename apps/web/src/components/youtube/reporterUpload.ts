/**
 * Browser-side uploads for the reporter's New Post form. The thumbnail goes to the media library, and the video goes
 * straight from the browser to the private bucket in segments, using the same server actions as the footage
 * uploader. Kept separate so the admin's uploader is not changed.
 */
import { completeFootage, startFootage } from '@/lib/footage/actions'

export type Facts = { durationSeconds: number | null; width: number | null; height: number | null }
export type Outcome<T> = { ok: true; value: T } | { ok: false; error: string }

export const VIDEO_ACCEPT = 'video/mp4,video/quicktime,video/webm,.mp4,.mov,.m4v,.webm'
export const IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp'

const PARALLEL = 2
const RETRIES = 4
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function readFacts(file: File): Promise<Facts> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    const done = (facts: Facts) => {
      URL.revokeObjectURL(url)
      resolve(facts)
    }
    const timer = setTimeout(() => done({ durationSeconds: null, width: null, height: null }), 8000)
    video.preload = 'metadata'
    video.muted = true
    video.onloadedmetadata = () => {
      clearTimeout(timer)
      done({
        durationSeconds: Number.isFinite(video.duration) ? video.duration : null,
        width: video.videoWidth || null,
        height: video.videoHeight || null,
      })
    }
    video.onerror = () => {
      clearTimeout(timer)
      done({ durationSeconds: null, width: null, height: null })
    }
    video.src = url
  })
}

function putSegment(url: string, body: Blob, onProgress: (sent: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.upload.onprogress = (e) => onProgress(e.loaded)
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`HTTP ${xhr.status}`)))
    xhr.onerror = () => reject(new Error('network'))
    xhr.send(body)
  })
}

/** Uploads the thumbnail to the media library. Returns its ID. */
export async function uploadThumbnail(file: File, alt: string): Promise<Outcome<number>> {
  const form = new FormData()
  form.append('file', file)
  form.append('_payload', JSON.stringify({ alt: alt.trim() || 'Thumbnail' }))
  const res = await fetch('/api/media', { method: 'POST', credentials: 'include', body: form }).catch(() => null)
  const body = (await res?.json().catch(() => null)) as { doc?: { id: number }; errors?: { message?: string }[] } | null
  if (!res?.ok || !body?.doc) return { ok: false, error: body?.errors?.[0]?.message || 'The thumbnail could not be uploaded.' }
  return { ok: true, value: body.doc.id }
}

export interface VideoMeta {
  title: string
  notes: string
  hashtags: string
  image: number | null
}

/** Sends the video to the private bucket in segments, then marks it ready. Returns the footage ID. */
export async function uploadVideo(file: File, meta: VideoMeta, onProgress: (sent: number) => void): Promise<Outcome<number>> {
  try {
    const facts = await readFacts(file)
    const start = await startFootage({
      filename: file.name,
      sizeBytes: file.size,
      mimeType: file.type,
      title: meta.title,
      notes: meta.notes,
      hashtags: meta.hashtags,
      image: meta.image,
      rightsConfirmed: true,
    })
    if (!start.ok) return { ok: false, error: start.error }
    const { footageId, segmentBytes, segments } = start

    const inFlight = new Map<number, number>()
    let finished = 0
    const report = () => onProgress(finished + [...inFlight.values()].reduce((a, b) => a + b, 0))
    let next = 0
    const worker = async () => {
      while (next < segments.length) {
        const s = segments[next++]
        const blob = file.slice((s.n - 1) * segmentBytes, s.n * segmentBytes)
        for (let attempt = 1; ; attempt++) {
          try {
            await putSegment(s.url, blob, (b) => {
              inFlight.set(s.n, b)
              report()
            })
            inFlight.delete(s.n)
            finished += blob.size
            report()
            break
          } catch (err) {
            inFlight.delete(s.n)
            report()
            if (attempt > RETRIES) throw err
            await sleep(2000 * 2 ** (attempt - 1))
          }
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(PARALLEL, segments.length) }, worker))

    const done = await completeFootage(footageId, facts)
    if (!done.ok) return { ok: false, error: done.error }
    return { ok: true, value: footageId }
  } catch (err) {
    const msg = (err as Error).message
    return {
      ok: false,
      error:
        msg === 'network' || /^HTTP /.test(msg)
          ? 'The connection dropped while uploading the video. Please try again.'
          : msg || 'The video could not be uploaded.',
    }
  }
}
