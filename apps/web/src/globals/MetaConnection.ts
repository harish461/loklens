import type { GlobalConfig } from 'payload'

const nobody = () => false

/**
 * The one LokLens Facebook Page and Instagram account used by every reporter's Facebook and Instagram publishing.
 * Written only by server code (the Meta connect routes). Hidden from the admin navigation. The Page access token
 * is stored encrypted, and no API or screen can read it.
 */
export const MetaConnection: GlobalConfig = {
  slug: 'meta-connection',
  label: 'Meta connection',
  admin: { hidden: true },
  access: { read: nobody, update: nobody },
  fields: [
    { name: 'pageId', type: 'text', maxLength: 40, access: { read: nobody, update: nobody } },
    { name: 'pageName', type: 'text', maxLength: 200, access: { read: nobody, update: nobody } },
    { name: 'pageTokenEnc', type: 'text', maxLength: 2000, access: { read: nobody, update: nobody } },
    { name: 'igUserId', type: 'text', maxLength: 40, access: { read: nobody, update: nobody } },
    { name: 'igUsername', type: 'text', maxLength: 200, access: { read: nobody, update: nobody } },
    { name: 'connectedBy', type: 'number', access: { read: nobody, update: nobody } },
    { name: 'connectedAt', type: 'date', access: { read: nobody, update: nobody } },
  ],
}
