// Resumable upload to the channel, done the way the Payload job would do it on Hostinger: in "steps" that each
// start from scratch (fresh access token, ask YouTube for the offset), send chunks for at most --step-seconds,
// then stop. Measures MB/s per step so we can size chunks for the 120 s (Hostinger) / ~100 s (Cloudflare) limit.
//
// Source: a local file, or --from-s3 spike/<id> to read segmented footage from the private Supabase bucket with
// ranged GETs across segments (the real production path: S3 → app → YouTube).
//
// Always PRIVATE or UNLISTED (never public). notifySubscribers=false. Records the video in out/uploads.json.
// Quota: 1 unit in the "Video Uploads" bucket (100 per day by default).
//
// Usage: npm run upload -- <file.mp4> [--privacy unlisted|private] [--short] [--chunk-mb 16] [--step-seconds 60]
//        npm run upload -- --from-s3 spike/<id> [...same flags]
import { openSync, readSync, closeSync, statSync } from 'node:fs'
import path from 'node:path'

import { GetObjectCommand } from '@aws-sdk/client-s3'

import { googleAccessToken, mb, parseArgs, recordUpload, requireEnv, s3Client } from './common.mjs'

const args = parseArgs(process.argv.slice(2))
const privacy = args.privacy ?? 'unlisted'
if (!['unlisted', 'private'].includes(privacy)) {
  console.error('--privacy must be unlisted or private (the spike never uploads public videos).')
  process.exit(1)
}
const CHUNK_UNIT = 256 * 1024 // YouTube: every chunk except the last must be a multiple of 256 KiB
const chunkBytes = Math.max(1, Math.round((Number(args['chunk-mb']) || 16) * 1024 * 1024 / CHUNK_UNIT)) * CHUNK_UNIT
const stepSeconds = Number(args['step-seconds']) || 60
const MIME = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.m4v': 'video/mp4' }

// ---- source -----------------------------------------------------------------------------------------------
let size, mimeType, name, readRange, closeSource
if (args['from-s3']) {
  // Segmented footage (05-footage-s3.mjs): spike/<id>/manifest.json + seg-NNNN objects of segmentBytes each.
  // A byte range may span two segments; each part is a ranged GET on its segment.
  const prefix = String(args['from-s3']).replace(/\/+$/, '')
  const { FOOTAGE_S3_BUCKET: bucket } = requireEnv('FOOTAGE_S3_BUCKET')
  const s3 = s3Client()
  const mres = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: `${prefix}/manifest.json` }))
  const manifest = JSON.parse(await mres.Body.transformToString())
  size = manifest.size
  mimeType = manifest.type || MIME[path.extname(manifest.name ?? '').toLowerCase()] || 'video/mp4'
  name = `s3:${prefix} (${manifest.segments.length} segments)`
  const seg = manifest.segmentBytes
  readRange = async (start, endInclusive) => {
    const parts = []
    for (let pos = start; pos <= endInclusive; ) {
      const i = Math.floor(pos / seg)
      const segStart = i * seg
      const segEnd = Math.min(endInclusive, segStart + seg - 1)
      const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: manifest.segments[i].key, Range: `bytes=${pos - segStart}-${segEnd - segStart}` }))
      parts.push(Buffer.from(await res.Body.transformToByteArray()))
      pos = segEnd + 1
    }
    const buf = Buffer.concat(parts)
    if (buf.length !== endInclusive - start + 1) throw new Error(`S3 read returned ${buf.length} bytes, expected ${endInclusive - start + 1}`)
    return buf
  }
  closeSource = () => {}
} else {
  const file = args._[0]
  if (!file) {
    console.error('Usage: npm run upload -- <file.mp4> [--privacy unlisted|private] [--short] [--chunk-mb 16] [--step-seconds 60]')
    process.exit(1)
  }
  size = statSync(file).size
  mimeType = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream'
  name = path.basename(file)
  const fd = openSync(file, 'r')
  readRange = async (start, endInclusive) => {
    const buf = Buffer.alloc(endInclusive - start + 1)
    readSync(fd, buf, 0, buf.length, start)
    return buf
  }
  closeSource = () => closeSync(fd)
}
console.log(`source ${name}: ${mb(size)} MB, ${mimeType}; chunk ${mb(chunkBytes)} MB; step ≤ ${stepSeconds} s; privacy ${privacy}`)

// ---- 1. open the resumable session --------------------------------------------------------------------------
const metadata = {
  snippet: {
    title: `LokLens spike test ${new Date().toISOString().slice(0, 16)} – please delete`,
    description: 'YouTube Studio Phase 0 test upload. Safe to delete.',
    categoryId: '25',
    defaultLanguage: 'hi',
    defaultAudioLanguage: 'hi',
    tags: ['loklens-spike'],
  },
  status: { privacyStatus: privacy, selfDeclaredMadeForKids: false, containsSyntheticMedia: false },
}
let token = await googleAccessToken()
const init = await fetch(
  'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status&notifySubscribers=false',
  {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Length': String(size),
      'X-Upload-Content-Type': mimeType,
    },
    body: JSON.stringify(metadata),
    signal: AbortSignal.timeout(30_000),
  },
)
if (!init.ok) {
  console.error(`Could not open the upload session: HTTP ${init.status} ${(await init.text()).slice(0, 400)}`)
  process.exit(1)
}
const sessionUri = init.headers.get('location') // kept in memory only; in the app it is a server-only field
console.log('upload session opened (URI not printed)')

// ---- 2. steps ---------------------------------------------------------------------------------------------
/** Asks YouTube how many bytes it has. Returns { offset } or { video } when the upload is already complete. */
async function queryOffset() {
  const res = await fetch(sessionUri, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Range': `bytes */${size}` },
    body: '',
    signal: AbortSignal.timeout(30_000),
  })
  if (res.status === 200 || res.status === 201) return { video: await res.json() }
  if (res.status !== 308) throw new Error(`offset query: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`)
  const range = res.headers.get('range') // "bytes=0-12345"
  return { offset: range ? Number(range.split('-')[1]) + 1 : 0 }
}

const steps = []
let video = null
let failures = 0
const totalStart = Date.now()
while (!video) {
  const stepStart = Date.now()
  let sentThisStep = 0
  let s3Ms = 0
  try {
    token = await googleAccessToken() // a real job step starts cold
    let q = await queryOffset()
    if (q.video) {
      video = q.video
      break
    }
    let offset = q.offset
    while (offset < size && (Date.now() - stepStart) / 1000 < stepSeconds) {
      const end = Math.min(offset + chunkBytes, size) - 1
      const r0 = Date.now()
      const chunk = await readRange(offset, end)
      s3Ms += Date.now() - r0
      const res = await fetch(sessionUri, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Range': `bytes ${offset}-${end}/${size}`, 'Content-Type': mimeType },
        body: chunk,
        signal: AbortSignal.timeout(90_000),
      })
      if (res.status === 200 || res.status === 201) {
        sentThisStep += chunk.length
        video = await res.json()
        break
      }
      if (res.status !== 308) throw new Error(`chunk: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`)
      const range = res.headers.get('range')
      const next = range ? Number(range.split('-')[1]) + 1 : 0
      sentThisStep += next - offset
      offset = next
    }
    failures = 0
  } catch (err) {
    failures++
    console.log(`  step error (${failures}/5): ${err.message}`)
    if (failures >= 5) {
      console.error('Giving up. The session URI stays valid for about a week; the app would resume it in a later cron run.')
      closeSource()
      process.exit(1)
    }
    await new Promise((r) => setTimeout(r, 2000 * failures))
  }
  const secs = (Date.now() - stepStart) / 1000
  steps.push({ step: steps.length + 1, mb: Number(mb(sentThisStep)), seconds: Number(secs.toFixed(1)), s3Seconds: Number((s3Ms / 1000).toFixed(1)) })
  const done = video ? size : undefined
  console.log(`  step ${steps.length}: ${mb(sentThisStep)} MB in ${secs.toFixed(1)} s (${(sentThisStep / 1024 / 1024 / Math.max(secs, 0.1)).toFixed(2)} MB/s; source read ${(s3Ms / 1000).toFixed(1)} s)${done ? ' – complete' : ''}`)
}
closeSource()

const totalSecs = (Date.now() - totalStart) / 1000
console.log(`\nuploaded ${mb(size)} MB in ${totalSecs.toFixed(1)} s over ${steps.length} step(s) → ${(size / 1024 / 1024 / totalSecs).toFixed(2)} MB/s`)
console.log(`video id ${video.id}; privacy returned: ${video.status?.privacyStatus} (requested ${privacy}); uploadStatus ${video.status?.uploadStatus}`)
if (privacy === 'unlisted' && video.status?.privacyStatus === 'private') {
  console.log('NOTE: requested unlisted but got private → the unverified-project private lock may still apply. Check with `npm run status`.')
}
recordUpload({
  videoId: video.id,
  requestedPrivacy: privacy,
  short: Boolean(args.short),
  source: name,
  bytes: size,
  chunkMb: Number(mb(chunkBytes)),
  stepSeconds,
  totalSeconds: Number(totalSecs.toFixed(1)),
  steps,
  at: new Date().toISOString(),
})
console.log('recorded in out/uploads.json; next: npm run status -- ' + video.id)
