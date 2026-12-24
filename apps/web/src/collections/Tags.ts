import type { CollectionConfig } from 'payload'

import { anyone, editorsOnly } from '../access'
import { slugField } from '../fields/slug'
import { normalizeCollectionData } from '../hooks/normalize'
import { tagRevalidation } from '../hooks/revalidate'
import { isCombinedTag } from '../lib/seo/rules'

export const Tags: CollectionConfig = {
  slug: 'tags',
  labels: { singular: 'Tag', plural: 'Tags' },
  admin: { useAsTitle: 'name', defaultColumns: ['name', 'slug'], group: 'Taxonomy' },
  access: { read: anyone, create: editorsOnly, update: editorsOnly, delete: editorsOnly },
  hooks: {
    beforeValidate: [normalizeCollectionData],
    afterChange: tagRevalidation.afterChange,
    afterDelete: tagRevalidation.afterDelete,
  },
  fields: [
    {
      name: 'name',
      type: 'text',
      required: true,
      validate: (value: unknown) => {
        if (typeof value !== 'string' || !value.trim()) return 'Tag name is required.'
        return isCombinedTag(value) ? 'One tag only: add each keyword as its own tag, without commas.' : true
      },
    },
    slugField({ from: 'name', description: 'URL: /tag/{slug}.' }),
  ],
}
