// Lists the newest 50 uploads with duration and the "has uploaded captions" flag. Costs 2 quota units.
// Needs: YOUTUBE_API_KEY.  Writes out/videos.json.
import { writeFileSync } from 'node:fs'
import path from 'node:path'

import { getJson, isoDurationSeconds, OUT, requireEnv, UPLOADS_PLAYLIST } from './common.mjs'

const { YOUTUBE_API_KEY } = requireEnv('YOUTUBE_API_KEY')
const api = (p, q) =>
  getJson(`https://www.googleapis.com/youtube/v3/${p}?${new URLSearchParams(q)}`, {
    headers: { 'x-goog-api-key': YOUTUBE_API_KEY },
  })

const list = await api('playlistItems', { part: 'contentDetails', playlistId: UPLOADS_PLAYLIST, maxResults: '50' })
const ids = list.items.map((i) => i.contentDetails.videoId)
const details = await api('videos', { part: 'snippet,contentDetails', id: ids.join(',') })

const rows = details.items.map((v) => ({
  id: v.id,
  publishedAt: v.snippet.publishedAt,
  seconds: isoDurationSeconds(v.contentDetails.duration),
  caption: v.contentDetails.caption, // "true" = uploaded captions exist (auto-captions are not counted here)
  lang: v.snippet.defaultAudioLanguage ?? v.snippet.defaultLanguage ?? null,
  title: v.snippet.title,
}))
writeFileSync(path.join(OUT, 'videos.json'), JSON.stringify(rows, null, 2))

const long = rows.filter((r) => (r.seconds ?? 0) > 180)
const withCaptions = rows.filter((r) => r.caption === 'true')
const days = (Date.parse(rows[0].publishedAt) - Date.parse(rows.at(-1).publishedAt)) / 86_400_000
console.log(`${rows.length} uploads over ${days.toFixed(1)} days; ${long.length} longer than 3 min; ${withCaptions.length} with uploaded captions`)
for (const r of rows.slice(0, 15)) {
  console.log(`${r.publishedAt.slice(0, 10)} ${r.id} ${String(r.seconds).padStart(5)}s cap=${r.caption} ${r.lang ?? '-'} ${r.title.slice(0, 60)}`)
}
console.log('Pick 3 long videos (ideally one with uploaded captions) for: npm run captions -- <id> <id> <id>')
