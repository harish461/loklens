// Shared helpers for the YouTube Studio Phase 0 spike (docs/youtube-studio-plan.md). Not part of the app.
// Secrets come only from env files (see package.json) and are never printed.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { S3Client } from '@aws-sdk/client-s3'

export const HERE = path.dirname(fileURLToPath(import.meta.url))
export const OUT = path.join(HERE, 'out')
mkdirSync(OUT, { recursive: true })

/** @loklensnews (same as lib/social/youtube.ts). */
export const CHANNEL_ID = 'UCQ9BfhKRBEESTPyscj1JmCg'

/** Returns the named env vars or exits, naming (never printing) the missing ones. */
export function requireEnv(...names) {
  const missing = names.filter((n) => !process.env[n]?.trim())
  if (missing.length) {
    console.error(`Missing: ${missing.join(', ')} (tools/youtube-spike/.env, or tools/ai-spike/.env + .env.oauth)`)
    process.exit(1)
  }
  return Object.fromEntries(names.map((n) => [n, process.env[n].trim()]))
}

/** fetch with a timeout; throws with status and a short body excerpt (never headers, so never tokens). */
export async function getJson(url, init = {}, timeoutMs = 30_000) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) })
  const text = await res.text()
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 400)}`)
  return text ? JSON.parse(text) : null
}

/** Exchanges the refresh token (shared with the AI spike) for a short-lived access token. */
export async function googleAccessToken() {
  const env = requireEnv('YOUTUBE_OAUTH_CLIENT_ID', 'YOUTUBE_OAUTH_CLIENT_SECRET', 'YOUTUBE_OAUTH_REFRESH_TOKEN')
  const json = await getJson('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: env.YOUTUBE_OAUTH_CLIENT_ID,
      client_secret: env.YOUTUBE_OAUTH_CLIENT_SECRET,
      refresh_token: env.YOUTUBE_OAUTH_REFRESH_TOKEN,
      grant_type: 'refresh_token',
    }),
  })
  return json.access_token
}

const S3_NAMES = ['S3_BUCKET', 'S3_REGION', 'S3_ENDPOINT', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY']

/**
 * The Supabase S3 settings: from this process's env, else ONLY the S3_* lines of apps/web/.env (nothing else
 * from that file is loaded). Values are never printed.
 */
export function s3Env() {
  const env = Object.fromEntries(S3_NAMES.map((n) => [n, process.env[n]?.trim() || '']))
  const appEnv = path.resolve(HERE, '../../apps/web/.env')
  if (S3_NAMES.some((n) => !env[n]) && existsSync(appEnv)) {
    for (const line of readFileSync(appEnv, 'utf8').split(/\r?\n/)) {
      const m = /^\s*(S3_[A-Z_]+)\s*=\s*(.*)\s*$/.exec(line)
      if (m && S3_NAMES.includes(m[1]) && !env[m[1]]) env[m[1]] = m[2].replace(/^["']|["']$/g, '').trim()
    }
  }
  const missing = S3_NAMES.filter((n) => !env[n])
  if (missing.length) {
    console.error(`Missing S3 settings: ${missing.join(', ')} (set them in tools/youtube-spike/.env or apps/web/.env)`)
    process.exit(1)
  }
  return env
}

export function s3Client(env = s3Env()) {
  return new S3Client({
    region: env.S3_REGION,
    endpoint: env.S3_ENDPOINT,
    forcePathStyle: true,
    credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
  })
}

/** Supabase public-object URL for a bucket/key, derived from the S3 endpoint (used only to prove privacy). */
export function supabasePublicUrl(endpoint, bucket, key) {
  const base = endpoint.replace(/\.storage\.supabase\.co\/storage\/v1\/s3\/?$/, '.supabase.co/storage/v1/object/public')
  return `${base}/${encodeURIComponent(bucket)}/${key.split('/').map(encodeURIComponent).join('/')}`
}

// ---- test uploads made by this spike (so the thumbnail/delete scripts touch nothing else) ----------------

const UPLOADS = path.join(OUT, 'uploads.json')

export function readUploads() {
  return existsSync(UPLOADS) ? JSON.parse(readFileSync(UPLOADS, 'utf8')) : []
}

export function recordUpload(entry) {
  writeFileSync(UPLOADS, JSON.stringify([...readUploads(), entry], null, 2))
}

export function requireSpikeVideo(videoId) {
  const entry = readUploads().find((u) => u.videoId === videoId)
  if (!entry) {
    console.error(`${videoId} was not uploaded by this spike (out/uploads.json). Refusing to touch it.`)
    process.exit(1)
  }
  return entry
}

export const mb = (bytes) => (bytes / 1024 / 1024).toFixed(1)

/** Simple --flag / --key value parser. */
export function parseArgs(argv) {
  const args = { _: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) args._.push(a)
    else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) args[a.slice(2)] = argv[++i]
    else args[a.slice(2)] = true
  }
  return args
}
