import type { CollectionConfig } from 'payload'

import { isAdmin, type MaybeUser } from '../access/roles'

/**
 * AI usage log (api-contract §10): one row per AI call, for cost control and limits. Written only by the server
 * (overrideAccess); admins can read it. Never stores the reader's question, the answer or article text.
 * Deleting a reader keeps the row but clears the link (foreign key ON DELETE SET NULL).
 */
const adminOnly = ({ req }: { req: { user?: unknown } }): boolean => isAdmin(req.user as MaybeUser)

export const AI_USAGE_FEATURES = ['chat', 'embed_query', 'embed_documents'] as const
export const AI_USAGE_OUTCOMES = ['ok', 'not_found', 'blocked', 'rate_limited', 'error', 'aborted'] as const

export const AiUsage: CollectionConfig = {
  slug: 'ai-usage',
  labels: { singular: 'AI usage', plural: 'AI usage' },
  admin: {
    group: 'AI',
    useAsTitle: 'feature',
    defaultColumns: ['createdAt', 'feature', 'outcome', 'model', 'inputTokens', 'outputTokens', 'latencyMs'],
    description: 'One row per AI call. No questions or answers are stored.',
  },
  access: {
    create: () => false,
    read: adminOnly,
    update: () => false,
    delete: adminOnly,
    admin: adminOnly,
  },
  defaultSort: '-createdAt',
  timestamps: true,
  fields: [
    { name: 'feature', type: 'select', required: true, index: true, options: AI_USAGE_FEATURES.map((v) => ({ label: v, value: v })) },
    { name: 'outcome', type: 'select', required: true, index: true, options: AI_USAGE_OUTCOMES.map((v) => ({ label: v, value: v })) },
    { name: 'provider', type: 'text', required: true, maxLength: 40 },
    { name: 'model', type: 'text', required: true, maxLength: 100 },
    { name: 'errorCode', type: 'text', maxLength: 40 },
    { name: 'inputTokens', type: 'number', defaultValue: 0, min: 0 },
    { name: 'outputTokens', type: 'number', defaultValue: 0, min: 0 },
    { name: 'thoughtTokens', type: 'number', defaultValue: 0, min: 0 },
    { name: 'latencyMs', type: 'number', min: 0 },
    { name: 'sourceCount', type: 'number', min: 0, admin: { description: 'Articles given to the model (chat only).' } },
    { name: 'appUser', type: 'relationship', relationTo: 'app-users', index: true },
    { name: 'article', type: 'relationship', relationTo: 'articles', admin: { description: 'Embedding jobs only.' } },
  ],
}
