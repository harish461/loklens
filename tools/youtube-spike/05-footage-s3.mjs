// Footage upload test, SEGMENT design (decision 2026-11-27: Supabase Free caps each object at 50 MB). The BROWSER
// slices the video into ≤45 MiB segments and PUTs each one straight to the private bucket with its own presigned
// URL, as reporters will on phones. Starts a local page at http://127.0.0.1:53683.
//
// Layout: spike/<id>/seg-0001, seg-0002, … plus spike/<id>/manifest.json ({ name, type, size, segmentBytes, segments }).
// Segment size is a multiple of 256 KiB, so YouTube chunks line up with segment boundaries.
//
// It answers:
//  1. Is the footage bucket reachable and PRIVATE (public URL must not serve a segment)?
//  2. Does a presigned single PUT per segment work from the browser (CORS), and stay under the plan limit?
//  3. Upload speed from your connection; retry per segment; RESUME after reload (segments already there are skipped).
//  Also, for information: is the existing media bucket public?
//
// Keys stay on this local server; the page only gets short-lived presigned URLs. Objects go under "spike/".
// Usage: npm run footage                      (open the printed URL; DevTools → Network → "Slow 4G" to test)
//        npm run footage -- --delete spike/<id>   (remove a test upload: all its segments and the manifest)
import { createServer } from 'node:http'

import {
  DeleteObjectsCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

import { mb, parseArgs, requireEnv, s3Client, s3Env, supabasePublicUrl } from './common.mjs'

const args = parseArgs(process.argv.slice(2))
const env = s3Env()
const s3 = s3Client(env)
const { FOOTAGE_S3_BUCKET: bucket } = requireEnv('FOOTAGE_S3_BUCKET')
const SEGMENT = 45 * 1024 * 1024 // 45 MiB = 180 × 256 KiB, under the 50 MB per-object cap
const PORT = 53683
const segKey = (prefix, n) => `${prefix}/seg-${String(n).padStart(4, '0')}`

async function listPrefix(prefix) {
  const out = []
  let token
  do {
    const r = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: `${prefix}/`, ContinuationToken: token }))
    out.push(...(r.Contents ?? []))
    token = r.IsTruncated ? r.NextContinuationToken : undefined
  } while (token)
  return out
}

if (args.delete) {
  const prefix = String(args.delete).replace(/\/+$/, '')
  if (!/^spike\/[a-z0-9-]+$/.test(prefix)) {
    console.error('Only spike/<id> uploads can be deleted by this script.')
    process.exit(1)
  }
  const objects = await listPrefix(prefix)
  if (objects.length) await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects.map((o) => ({ Key: o.Key })) } }))
  console.log(`deleted ${objects.length} object(s) under ${bucket}/${prefix}/`)
  process.exit(0)
}

// ---- pre-checks -----------------------------------------------------------------------------------------
try {
  await s3.send(new HeadBucketCommand({ Bucket: bucket }))
  console.log(`footage bucket "${bucket}": reachable`)
} catch (err) {
  console.error(`footage bucket "${bucket}" not reachable (${err.name}).`)
  process.exit(1)
}
try {
  const list = await s3.send(new ListObjectsV2Command({ Bucket: env.S3_BUCKET, Prefix: 'images/', MaxKeys: 1 }))
  const key = list.Contents?.[0]?.Key
  if (key) {
    const res = await fetch(supabasePublicUrl(env.S3_ENDPOINT, env.S3_BUCKET, key), { method: 'HEAD' })
    console.log(`media bucket "${env.S3_BUCKET}" public via Supabase URL: ${res.ok ? 'YES (files readable without Payload)' : `no (HTTP ${res.status})`}`)
  }
} catch (err) {
  console.log(`media bucket check skipped (${err.name})`)
}

// ---- local server -----------------------------------------------------------------------------------------
const json = (res, status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
const readBody = (req) => new Promise((resolve, reject) => {
  let data = ''
  req.on('data', (c) => (data += c))
  req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}) } catch (e) { reject(e) } })
})

const server = createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/') return void res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(PAGE)
    if (req.method !== 'POST') return void res.writeHead(404).end()
    const body = await readBody(req)
    const size = Number(body.size)

    if (req.url === '/start') {
      // Resume: the page passes back the id it stored for this file (name + size + lastModified).
      const id = /^[a-z0-9-]{4,80}$/.test(String(body.resumeId ?? '')) ? String(body.resumeId) : `${Date.now().toString(36)}-${String(body.filename || 'video').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(-40)}`
      const prefix = `spike/${id}`
      const count = Math.max(1, Math.ceil(size / SEGMENT))
      const existing = new Map((await listPrefix(prefix)).map((o) => [o.Key, Number(o.Size)]))
      const segments = []
      for (let n = 1; n <= count; n++) {
        const expected = Math.min(SEGMENT, size - (n - 1) * SEGMENT)
        if (existing.get(segKey(prefix, n)) === expected) {
          segments.push({ n, done: true })
          continue
        }
        const url = await getSignedUrl(s3, new PutObjectCommand({ Bucket: bucket, Key: segKey(prefix, n), ContentType: 'application/octet-stream' }), { expiresIn: 3600 })
        segments.push({ n, url })
      }
      const skipped = segments.filter((s) => s.done).length
      console.log(`start: ${body.filename} ${mb(size)} MB → ${prefix}/, ${count} segment(s)${skipped ? `, ${skipped} already there (resume)` : ''}`)
      return json(res, 200, { id, prefix, segmentBytes: SEGMENT, segments })
    }

    if (req.url === '/complete') {
      const prefix = `spike/${String(body.id)}`
      const count = Math.max(1, Math.ceil(size / SEGMENT))
      const objects = new Map((await listPrefix(prefix)).map((o) => [o.Key, Number(o.Size)]))
      const segments = []
      for (let n = 1; n <= count; n++) {
        const expected = Math.min(SEGMENT, size - (n - 1) * SEGMENT)
        const got = objects.get(segKey(prefix, n))
        if (got !== expected) throw new Error(`segment ${n}: stored ${got ?? 'missing'} bytes, expected ${expected}`)
        segments.push({ n, key: segKey(prefix, n), bytes: got })
      }
      const manifest = { name: body.filename, type: body.type || 'video/mp4', size, segmentBytes: SEGMENT, segments }
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: `${prefix}/manifest.json`, Body: JSON.stringify(manifest), ContentType: 'application/json' }))
      const pub = await fetch(supabasePublicUrl(env.S3_ENDPOINT, bucket, segments[0].key), { method: 'HEAD' })
      const result = { prefix, segments: count, storedBytes: size, publicUrlStatus: pub.status, private: !pub.ok }
      console.log(`complete: ${prefix}/ ${mb(size)} MB in ${count} segment(s); public URL HTTP ${pub.status} → ${result.private ? 'private OK' : 'PUBLIC – fix the bucket!'}`)
      console.log(`  next: npm run upload -- --from-s3 ${prefix}`)
      return json(res, 200, result)
    }
    res.writeHead(404).end()
  } catch (err) {
    console.log(`error: ${err.name}: ${err.message}`)
    json(res, 500, { error: `${err.name}: ${err.message}` })
  }
})
server.listen(PORT, '127.0.0.1', () => console.log(`open http://127.0.0.1:${PORT} (Ctrl+C to stop)`))

const PAGE = `<!doctype html><meta charset="utf-8"><title>Footage upload test</title>
<style>body{font:15px system-ui;max-width:720px;margin:2rem auto;padding:0 1rem}pre{background:#f4f4f4;padding:.75rem;white-space:pre-wrap}</style>
<h1>Footage upload test (Phase 0, segments)</h1>
<p>Pick a video. It is cut into 45 MB segments, uploaded 3 at a time straight to the private bucket, each retried
3 times. Reload and pick the same file to test resume: finished segments are skipped.</p>
<input type="file" id="f" accept="video/*"> <button id="go">Upload</button>
<p id="bar"></p><pre id="log"></pre>
<script>
const log = (m) => { document.getElementById('log').textContent += m + '\\n' }
const post = (url, body) => fetch(url, { method: 'POST', body: JSON.stringify(body) }).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); return j })
document.getElementById('go').onclick = async () => {
  const file = document.getElementById('f').files[0]
  if (!file) return
  const fileId = 'footage:' + file.name + ':' + file.size + ':' + file.lastModified
  const t0 = performance.now()
  try {
    const s = await post('/start', { filename: file.name, size: file.size, type: file.type, resumeId: localStorage.getItem(fileId) })
    localStorage.setItem(fileId, s.id)
    const todo = s.segments.filter((g) => !g.done)
    log('segments: ' + s.segments.length + ' (' + (s.segments.length - todo.length) + ' already uploaded), prefix ' + s.prefix)
    let next = 0, sent = (s.segments.length - todo.length) * s.segmentBytes, sentNow = 0
    async function worker() {
      while (next < todo.length) {
        const g = todo[next++]
        const blob = file.slice((g.n - 1) * s.segmentBytes, g.n * s.segmentBytes)
        for (let attempt = 1; ; attempt++) {
          try {
            const r = await fetch(g.url, { method: 'PUT', body: blob, headers: { 'Content-Type': 'application/octet-stream' } })
            if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200))
            sent += blob.size; sentNow += blob.size
            document.getElementById('bar').textContent = Math.min(100, Math.round(sent / file.size * 100)) + '% (' + (sent / 1048576).toFixed(1) + ' MB)'
            break
          } catch (e) {
            log('segment ' + g.n + ' attempt ' + attempt + ' failed: ' + e.message)
            if (attempt >= 3) throw e
            await new Promise((r) => setTimeout(r, 1500 * attempt))
          }
        }
      }
    }
    await Promise.all([worker(), worker(), worker()])
    const result = await post('/complete', { id: s.id, filename: file.name, size: file.size, type: file.type })
    localStorage.removeItem(fileId)
    const secs = (performance.now() - t0) / 1000
    log('done in ' + secs.toFixed(1) + ' s (' + (sentNow / 1048576 / secs).toFixed(2) + ' MB/s for this session)')
    log(JSON.stringify(result, null, 2))
  } catch (e) {
    log('FAILED: ' + e.message + (e.message.includes('Failed to fetch') ? ' (often a CORS block or a dropped connection: see the terminal). Pick the same file again to resume.' : ' Pick the same file again to resume.'))
  }
}
</script>`
