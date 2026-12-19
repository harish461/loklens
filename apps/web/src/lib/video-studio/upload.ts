/**
 * Browser side of "Send to review": images go to the media library, finished videos to footage storage in
 * ≤45 MiB segments through presigned PUTs (as the footage uploader does: 2 at a time, each retried; a retry
 * with the same footage ID only sends the missing segments).
 */
import { completeFootage, resumeFootage, startFootage } from '@/lib/footage/actions'

const PARALLEL = 2
const RETRIES = 4

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Uploads an image to the media library; `alt` is the Hindi description the media library requires. */
export async function uploadImage(blob: Blob, filename: string, alt: string): Promise<number> {
  const form = new FormData()
  form.append('file', new File([blob], filename, { type: blob.type || 'image/jpeg' }))
  form.append('_payload', JSON.stringify({ alt: alt.slice(0, 250) || 'लोकलेंस न्यूज़ वीडियो' }))
  const res = await fetch('/api/media', { method: 'POST', credentials: 'include', body: form }).catch(() => null)
  const body = (await res?.json().catch(() => null)) as { doc?: { id?: number }; errors?: { message?: string }[] } | null
  if (!res?.ok || typeof body?.doc?.id !== 'number') throw new Error(body?.errors?.[0]?.message || 'The image could not be uploaded.')
  return body.doc.id
}

function putSegment(url: string, body: Blob, onProgress: (sent: number) => void, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.upload.onprogress = (e) => onProgress(e.loaded)
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`HTTP ${xhr.status}`)))
    xhr.onerror = () => reject(new Error('network'))
    xhr.onabort = () => reject(new DOMException('Cancelled', 'AbortError'))
    signal?.addEventListener('abort', () => xhr.abort(), { once: true })
    xhr.send(body)
  })
}

export interface FootageFile {
  blob: Blob
  filename: string
  title: string
  notes: string
  hashtags: string
  imageId: number | null
  facts: { durationSeconds: number; width: number; height: number }
}

/** Uploads a finished video as footage and returns its ID. Pass the ID from a failed try as `resumeId`. */
export async function uploadFootage(
  f: FootageFile,
  opts: { resumeId?: number | null; onStarted?: (footageId: number) => void; onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<number> {
  const size = f.blob.size
  let plan = opts.resumeId ? await resumeFootage(opts.resumeId, size) : null
  if (!plan || !plan.ok) {
    plan = await startFootage({
      filename: f.filename,
      sizeBytes: size,
      mimeType: f.blob.type,
      title: f.title,
      notes: f.notes,
      hashtags: f.hashtags,
      image: f.imageId,
      rightsConfirmed: true,
    })
  }
  if (!plan.ok) throw new Error(plan.error)
  const { footageId, segmentBytes, segments } = plan
  opts.onStarted?.(footageId)

  const pendingBytes = segments.reduce((n, s) => n + Math.min(segmentBytes, size - (s.n - 1) * segmentBytes), 0)
  const base = size - pendingBytes
  const inFlight = new Map<number, number>()
  let finished = 0
  const report = () => opts.onProgress?.(Math.min(1, (base + finished + [...inFlight.values()].reduce((a, b) => a + b, 0)) / size))
  report()

  let next = 0
  const worker = async () => {
    while (next < segments.length) {
      const s = segments[next++]
      const part = f.blob.slice((s.n - 1) * segmentBytes, s.n * segmentBytes)
      for (let attempt = 1; ; attempt++) {
        try {
          await putSegment(s.url, part, (b) => (inFlight.set(s.n, b), report()), opts.signal)
          inFlight.delete(s.n)
          finished += part.size
          report()
          break
        } catch (err) {
          inFlight.delete(s.n)
          report()
          if ((err as Error).name === 'AbortError' || attempt > RETRIES) throw err
          await sleep(2000 * 2 ** (attempt - 1))
        }
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(PARALLEL, segments.length) }, worker))
  } catch (err) {
    const msg = (err as Error).message
    if (msg === 'network' || /^HTTP /.test(msg)) throw new Error('The connection dropped. Press "Try again": parts already sent are not sent again.')
    throw err
  }
  const done = await completeFootage(footageId, f.facts)
  if (!done.ok) throw new Error(done.error)
  return footageId
}
