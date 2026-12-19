import type { GlobalConfig } from 'payload'

const nobody = () => false

/**
 * The one LokLens YouTube connection used by every reporter's uploads. Written only by server code (the connect
 * routes and the publisher). Hidden from the admin navigation, and no API or admin screen can read or change the
 * refresh token.
 */
export const YoutubeConnection: GlobalConfig = {
  slug: 'youtube-connection',
  label: 'YouTube connection',
  admin: { hidden: true },
  access: { read: nobody, update: nobody },
  fields: [
    { name: 'channelId', type: 'text', maxLength: 40, access: { read: nobody, update: nobody } },
    { name: 'channelTitle', type: 'text', maxLength: 200, access: { read: nobody, update: nobody } },
    { name: 'channelThumbnail', type: 'text', maxLength: 500, access: { read: nobody, update: nobody } },
    { name: 'refreshTokenEnc', type: 'text', maxLength: 1000, access: { read: nobody, update: nobody } },
    { name: 'connectedBy', type: 'number', access: { read: nobody, update: nobody } },
    { name: 'connectedAt', type: 'date', access: { read: nobody, update: nobody } },
    // A consent waiting for the reporter to pick a channel. Cleared on pick, cancel or after 30 minutes.
    { name: 'pendingTokenEnc', type: 'text', maxLength: 1000, access: { read: nobody, update: nobody } },
    { name: 'pendingChannels', type: 'json', access: { read: nobody, update: nobody } },
    { name: 'pendingBy', type: 'number', access: { read: nobody, update: nobody } },
    { name: 'pendingAt', type: 'date', access: { read: nobody, update: nobody } },
  ],
}
