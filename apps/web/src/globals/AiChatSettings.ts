import type { GlobalConfig } from 'payload'

import { adminsOnly } from '../access'

/**
 * AI news chat switches and limits (api-contract §10). Chat runs only when `enabled` is on AND GEMINI_API_KEY is set.
 * Defaults come from Phase 0 (tools/chat-spike/README.md): threshold 0.70 separated real matches (≥ 0.76) from
 * off-topic questions (≤ 0.66); an answer costs about $0.001 on the paid tier.
 */
export const AiChatSettings: GlobalConfig = {
  slug: 'ai-chat-settings',
  label: 'AI chat settings',
  admin: { group: 'AI' },
  access: { read: adminsOnly, update: adminsOnly },
  fields: [
    { name: 'enabled', type: 'checkbox', defaultValue: false, admin: { description: 'Allow readers to use the AI chat.' } },
    {
      type: 'row',
      fields: [
        { name: 'questionsPerReaderPerDay', type: 'number', defaultValue: 20, min: 1, max: 500, required: true },
        { name: 'questionsPerReaderPerMinute', type: 'number', defaultValue: 3, min: 1, max: 30, required: true },
      ],
    },
    {
      type: 'row',
      fields: [
        {
          name: 'questionsPerDay',
          type: 'number',
          defaultValue: 1000,
          min: 1,
          max: 100000,
          required: true,
          admin: { description: 'All readers together (India day). Chat pauses when reached.' },
        },
        {
          name: 'tokensPerDay',
          type: 'number',
          defaultValue: 5000000,
          min: 10000,
          required: true,
          admin: { description: 'Input + output tokens for chat, all readers (≈ 2,300 per answer).' },
        },
      ],
    },
    {
      type: 'row',
      fields: [
        {
          name: 'similarityThreshold',
          type: 'number',
          defaultValue: 0.7,
          min: 0.3,
          max: 0.95,
          required: true,
          admin: { step: 0.01, description: 'Below this, the reader gets "not found" without an AI call.' },
        },
        { name: 'maxSources', type: 'number', defaultValue: 6, min: 1, max: 10, required: true },
      ],
    },
  ],
}
