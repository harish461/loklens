// Checks which channel the shared refresh token belongs to and whether it is verified for long uploads
// (longUploadsStatus "allowed" means the channel is phone-verified: >15 min videos and custom thumbnails).
// Quota: 1 unit. Usage: npm run channel
import { CHANNEL_ID, getJson, googleAccessToken } from './common.mjs'

const token = await googleAccessToken()
const json = await getJson('https://www.googleapis.com/youtube/v3/channels?part=snippet,status&mine=true', {
  headers: { Authorization: `Bearer ${token}` },
})
const ch = json.items?.[0]
if (!ch) {
  console.log('No channel for this account. Re-run the OAuth consent and pick the @loklensnews brand account.')
  process.exit(1)
}
console.log(`channel: ${ch.snippet.title} (${ch.id})`)
console.log(`is @loklensnews: ${ch.id === CHANNEL_ID ? 'yes' : 'NO, wrong account chosen at consent'}`)
console.log(`longUploadsStatus: ${ch.status?.longUploadsStatus ?? 'unknown'} (allowed = verified; needed for custom thumbnails and >15 min)`)
console.log(`privacyStatus: ${ch.status?.privacyStatus}, isLinked: ${ch.status?.isLinked}, madeForKids: ${ch.status?.madeForKids ?? 'not set'}`)
