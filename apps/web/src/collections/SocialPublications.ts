import type { Access, CollectionConfig } from 'payload'

import { isAdmin, type MaybeUser } from '../access/roles'

/**
 * One row per Facebook or Instagram publish of one reporter submission (YouTube keeps its own `youtube-posts`).
 * Rows that belong to one submission share a `groupId`. Only server code writes them; a reporter reads their own
 * rows, and admins read all rows.
 */
const read: Access = ({ req }) => {
  const user = req.user as MaybeUser
  if (!user) return false
  if (isAdmin(user)) return true
  return { requestedBy: { equals: user.id } }
}
const nobody: Access = () => false

export const SocialPublications: CollectionConfig = {
  slug: 'social-publications',
  labels: { singular: 'Social publication', plural: 'Social publications' },
  admin: {
    group: 'Social',
    defaultColumns: ['title', 'platform', 'status', 'requestedBy', 'updatedAt'],
    useAsTitle: 'title',
  },
  access: { read, create: nobody, update: nobody, delete: nobody },
  fields: [
    { name: 'groupId', type: 'text', required: true, maxLength: 64, index: true },
    { name: 'platform', type: 'select', required: true, options: ['facebook', 'instagram'], index: true },
    { name: 'requestedBy', type: 'relationship', relationTo: 'users', required: true, index: true },
    { name: 'footage', type: 'relationship', relationTo: 'footage', required: true },
    { name: 'thumbnail', type: 'relationship', relationTo: 'media' },
    { name: 'title', type: 'text', required: true, maxLength: 200 },
    { name: 'description', type: 'textarea', maxLength: 5000 },
    { name: 'hashtags', type: 'text', hasMany: true, maxLength: 60 },
    { name: 'postType', type: 'select', required: true, options: ['video', 'reel'] },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'pending',
      options: ['pending', 'uploading', 'processing', 'published', 'failed'],
      index: true,
    },
    { name: 'retryable', type: 'checkbox', defaultValue: false },
    { name: 'attempts', type: 'number', defaultValue: 0 },
    { name: 'lastError', type: 'text', maxLength: 500 },
    { name: 'externalId', type: 'text', maxLength: 100 },
    { name: 'url', type: 'text', maxLength: 500 },
    { name: 'accountName', type: 'text', maxLength: 200 },
    { name: 'publishedAt', type: 'date' },
  ],
}
