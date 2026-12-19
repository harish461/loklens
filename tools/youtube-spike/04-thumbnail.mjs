// Sets a custom thumbnail on a spike upload, converting any image (e.g. a WebP original from Media) to JPEG
// the way the app will. A 403 means the channel is not verified for custom thumbnails.
// Also answers: does thumbnails.set work on a Short? (pass a vertical video id + --short)
// Quota: ~50 units. Usage: npm run thumbnail -- <videoId> <image.webp|jpg|png> [--short]
import { readFileSync } from 'node:fs'

import sharp from 'sharp'

import { googleAccessToken, mb, parseArgs, requireSpikeVideo } from './common.mjs'

const args = parseArgs(process.argv.slice(2))
const [videoId, imagePath] = args._
if (!videoId || !imagePath) {
  console.error('Usage: npm run thumbnail -- <videoId> <image> [--short]')
  process.exit(1)
}
const entry = requireSpikeVideo(videoId)
const vertical = Boolean(args.short ?? entry.short)
const [width, height] = vertical ? [1080, 1920] : [1280, 720]

// JPEG, cover-cropped, quality stepped down until it is under 2 MB (YouTube allows more; small is faster).
let quality = 88
let jpeg
do {
  jpeg = await sharp(readFileSync(imagePath)).rotate().resize(width, height, { fit: 'cover', position: 'attention' }).jpeg({ quality, mozjpeg: true }).toBuffer()
  quality -= 8
} while (jpeg.length > 2 * 1024 * 1024 && quality > 40)
console.log(`thumbnail ${width}×${height} JPEG, ${mb(jpeg.length)} MB`)

const token = await googleAccessToken()
const started = Date.now()
const res = await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(videoId)}&uploadType=media`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/jpeg' },
  body: jpeg,
  signal: AbortSignal.timeout(60_000),
})
const text = await res.text()
if (res.ok) {
  console.log(`thumbnail set in ${((Date.now() - started) / 1000).toFixed(1)} s`)
} else {
  console.log(`thumbnails.set failed: HTTP ${res.status} ${text.slice(0, 400)}`)
  if (res.status === 403) console.log('403 → the channel is probably not verified for custom thumbnails (see `npm run channel`).')
}
