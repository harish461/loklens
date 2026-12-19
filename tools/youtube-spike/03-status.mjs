// Shows the processing state and the real privacy of spike uploads, and flags the "private lock" that YouTube
// applied to uploads from unverified API projects (requested unlisted, shown as private).
// Quota: 1 unit per call (up to 50 ids). Usage: npm run status [-- <videoId> ...]   (default: all spike uploads)
import { getJson, googleAccessToken, readUploads } from './common.mjs'

const uploads = readUploads()
const ids = process.argv.slice(2).length ? process.argv.slice(2) : uploads.map((u) => u.videoId)
if (!ids.length) {
  console.log('No spike uploads yet (out/uploads.json). Run `npm run upload` first.')
  process.exit(0)
}
const token = await googleAccessToken()
const json = await getJson(
  `https://www.googleapis.com/youtube/v3/videos?part=status,processingDetails,contentDetails,snippet&id=${ids.slice(0, 50).join(',')}`,
  { headers: { Authorization: `Bearer ${token}` } },
)
for (const id of ids) {
  const v = json.items?.find((x) => x.id === id)
  if (!v) {
    console.log(`${id}: not found (deleted, or not visible to this account)`)
    continue
  }
  const requested = uploads.find((u) => u.videoId === id)?.requestedPrivacy
  const locked = requested === 'unlisted' && v.status.privacyStatus === 'private'
  console.log(`${id}: upload ${v.status.uploadStatus}, privacy ${v.status.privacyStatus}${requested ? ` (requested ${requested})` : ''}${locked ? '  ← LOCKED PRIVATE? check YouTube Studio for "Private (locked)"' : ''}`)
  console.log(`   processing ${v.processingDetails?.processingStatus ?? 'n/a'}${v.status.failureReason ? `, failure ${v.status.failureReason}` : ''}${v.status.rejectionReason ? `, rejection ${v.status.rejectionReason}` : ''}`)
  console.log(`   duration ${v.contentDetails?.duration ?? '?'}, definition ${v.contentDetails?.definition ?? '?'}; https://youtu.be/${id}`)
}
