// Deletes a test video that THIS spike uploaded (listed in out/uploads.json). It refuses any other video id.
// Deleting from YouTube cannot be undone, so it also needs --yes. Quota: ~50 units.
// Usage: npm run delete -- <videoId> --yes
import { googleAccessToken, parseArgs, requireSpikeVideo } from './common.mjs'

const args = parseArgs(process.argv.slice(2))
const videoId = args._[0]
if (!videoId) {
  console.error('Usage: npm run delete -- <videoId> --yes')
  process.exit(1)
}
const entry = requireSpikeVideo(videoId)
if (!args.yes) {
  console.log(`Would delete spike upload ${videoId} (${entry.source}, ${entry.at}). This cannot be undone. Add --yes to delete.`)
  process.exit(0)
}
const token = await googleAccessToken()
const res = await fetch(`https://www.googleapis.com/youtube/v3/videos?id=${encodeURIComponent(videoId)}`, {
  method: 'DELETE',
  headers: { Authorization: `Bearer ${token}` },
  signal: AbortSignal.timeout(30_000),
})
console.log(res.status === 204 ? `deleted ${videoId}` : `delete failed: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`)
