import type { GlobalConfig } from 'payload'

import { adminsOnly } from '../access'
import { openingProblem } from '../lib/survey/rules'

/**
 * Switch of the Almora survey (api-contract §11). Answers are not stored here or in any Payload collection.
 * The survey opens only with a closing time and a named sponsor, and closes by itself at that time.
 */
export const SurveySettings: GlobalConfig = {
  slug: 'survey-settings',
  label: 'Election survey settings',
  admin: { group: 'Survey', description: 'Results: /admin/survey' },
  access: { read: adminsOnly, update: adminsOnly },
  fields: [
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'closed',
      options: [
        { label: 'Closed', value: 'closed' },
        { label: 'Open', value: 'open' },
      ],
      validate: (value: unknown, { siblingData }: { siblingData: unknown }) => {
        if (value !== 'open' && value !== 'closed') return 'Choose open or closed.'
        return value === 'open' ? (openingProblem((siblingData ?? {}) as Record<string, unknown>) ?? true) : true
      },
    },
    {
      name: 'closesAt',
      type: 'date',
      admin: {
        date: { pickerAppearance: 'dayAndTime', timeFormat: 'HH:mm' },
        description:
          'The survey stops by itself at this time. It must be at least 48 hours before voting ends in the district (Section 126, RP Act).',
      },
    },
    {
      name: 'sponsor',
      type: 'text',
      maxLength: 200,
      admin: { description: 'Who runs or pays for the survey, e.g. "लोक Lens न्यूज़ (स्वयं)". Shown to readers.' },
    },
  ],
}
