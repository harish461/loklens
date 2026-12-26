import { describe, expect, it } from 'vitest'

import { GA_MEASUREMENT_ID, isAnalyticsPath } from '../../src/lib/analytics'

describe('Google Analytics', () => {
  it('uses a GA4 measurement ID', () => {
    expect(GA_MEASUREMENT_ID).toMatch(/^G-[A-Z0-9]{10}$/)
  })
  it.each(['/', '/pradesh', '/pradesh/khabar-134', '/search', '/apple-news-1'])('counts %s', (p) => expect(isAnalyticsPath(p)).toBe(true))
  it.each(['/app/reset', '/preview/12', '/account/delete', '/survey/almora'])('never loads on %s', (p) => expect(isAnalyticsPath(p)).toBe(false))
})
