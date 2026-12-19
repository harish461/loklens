// For each video ID: captions.list (50 units) and captions.download as VTT (200 units). Reports which tracks
// exist (standard vs ASR), whether download works, and the transcript size. Writes out/<id>.vtt and
// out/<id>.txt (plain text with [mm:ss] markers, the format the studio would store).
// Needs: YOUTUBE_OAUTH_* (see 02-oauth.mjs).  Usage: npm run captions -- <videoId> [<videoId> ...]
import { writeFileSync } from 'node:fs'
import path from 'node:path'

import { getJson, googleAccessToken, OUT } from './common.mjs'

const ids = process.argv.slice(2).filter((x) => /^[\w-]{11}$/.test(x))
if (!ids.length) {
  console.error('Usage: npm run captions -- <videoId> [<videoId> ...]')
  process.exit(1)
}
const token = await googleAccessToken()
const auth = { headers: { Authorization: `Bearer ${token}` } }

/** WebVTT → "[mm:ss] text" lines, de-duplicating the rolling repeats auto-captions produce. */
function vttToText(vtt) {
  const lines = []
  let last = ''
  for (const block of vtt.split(/\r?\n\r?\n/)) {
    const m = /(\d{2}):(\d{2}):(\d{2})\.\d{3} -->/.exec(block)
    if (!m) continue
    const text = block
      .split(/\r?\n/)
      .filter((l) => !l.includes('-->') && !/^\d+$/.test(l.trim()))
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (!text || text === last) continue
    last = text
    const mm = Number(m[1]) * 60 + Number(m[2])
    lines.push(`[${String(mm).padStart(2, '0')}:${m[3]}] ${text}`)
  }
  return lines.join('\n')
}

for (const id of ids) {
  try {
    const list = await getJson(`https://www.googleapis.com/youtube/v3/captions?part=snippet&videoId=${id}`, auth)
    const tracks = list.items.map((t) => ({ id: t.id, lang: t.snippet.language, kind: t.snippet.trackKind, name: t.snippet.name }))
    console.log(`\n== ${id}: ${tracks.length} track(s): ${tracks.map((t) => `${t.lang}/${t.kind}`).join(', ') || 'none'}`)
    const pick =
      tracks.find((t) => t.lang?.startsWith('hi') && t.kind === 'standard') ??
      tracks.find((t) => t.lang?.startsWith('hi')) ??
      tracks[0]
    if (!pick) continue
    const res = await fetch(`https://www.googleapis.com/youtube/v3/captions/${pick.id}?tfmt=vtt`, {
      ...auth,
      signal: AbortSignal.timeout(30_000),
    })
    if (!res.ok) {
      console.log(`download ${pick.lang}/${pick.kind}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`)
      continue
    }
    const vtt = await res.text()
    const text = vttToText(vtt)
    writeFileSync(path.join(OUT, `${id}.vtt`), vtt)
    writeFileSync(path.join(OUT, `${id}.txt`), text)
    const words = text.replace(/\[\d+:\d+\]/g, '').split(/\s+/).filter(Boolean).length
    console.log(`download ${pick.lang}/${pick.kind}: OK, ${words} words, ${text.length} chars → out/${id}.txt`)
  } catch (err) {
    console.log(`== ${id}: ${err.message}`)
  }
}
console.log('\nNext: npm run article -- out/<id>.txt')
