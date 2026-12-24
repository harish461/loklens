import { afterEach, describe, expect, it, vi } from 'vitest'

import { escapeXml, isCombinedTag, isTagIndexable, jsonLdString, resolveSeoTitle, splitTagInput, truncateWords } from '../../src/lib/seo/rules'

vi.mock('@/lib/seo', () => ({
  getSiteOrigin: () => 'https://loklensnews.com',
  isStagingEnvironment: () => process.env.TEST_STAGING === '1',
}))

const HEADLINE = 'अल्मोड़ा, जागेश्वर और सोमेश्वर की 182 घोषणाओं का हिसाब मांगा, कांग्रेस ने धामी सरकार से पूछे सवाल'

describe('SEO title', () => {
  it('restores a headline that was cut at 70 characters', () => {
    expect(resolveSeoTitle(HEADLINE.slice(0, 70), HEADLINE)).toBe(HEADLINE)
  })
  it('keeps a title written by an editor and falls back to the headline', () => {
    expect(resolveSeoTitle('अल्मोड़ा: 182 घोषणाओं पर सवाल', HEADLINE)).toBe('अल्मोड़ा: 182 घोषणाओं पर सवाल')
    expect(resolveSeoTitle('  ', HEADLINE)).toBe(HEADLINE)
    expect(resolveSeoTitle(null, HEADLINE)).toBe(HEADLINE)
  })
  it('never cuts inside a word', () => {
    expect(truncateWords('एक दो, तीन', 6)).toBe('एक दो')
    expect(truncateWords('छोटा', 110)).toBe('छोटा')
    expect(HEADLINE.split(' ').slice(0, 5).join(' ').startsWith(truncateWords(HEADLINE, 20))).toBe(true)
  })
})

describe('tags', () => {
  it('splits a pasted keyword list', () => {
    expect(splitTagInput('Almora News, #Jageshwar News ,almora news,, अल्मोड़ा विकास')).toEqual(['Almora News', 'Jageshwar News', 'अल्मोड़ा विकास'])
    expect(splitTagInput(' , ')).toEqual([])
  })
  it('keeps combined and thin tag pages out of search', () => {
    expect(isCombinedTag('Almora News, Jageshwar News')).toBe(true)
    expect(isCombinedTag('अल्मोड़ा')).toBe(false)
    expect(isTagIndexable('अल्मोड़ा', 1)).toBe(false)
    expect(isTagIndexable('अल्मोड़ा', 2)).toBe(true)
    expect(isTagIndexable('Almora, Nainital', 9)).toBe(false)
  })
})

describe('output escaping', () => {
  it('cannot close a script tag and still parses', () => {
    const out = jsonLdString({ headline: '</script><b>' })
    expect(out).not.toContain('<')
    expect(JSON.parse(out)).toEqual({ headline: '</script><b>' })
  })
  it('escapes XML and drops control characters', () => {
    expect(escapeXml('A & B <"\'>\u0007')).toBe('A &amp; B &lt;&quot;&apos;&gt;')
  })
})

describe('robots.txt', () => {
  afterEach(() => {
    delete process.env.TEST_STAGING
  })
  it('lets crawlers read article photos but not the API or admin', async () => {
    const { default: robots } = await import('../../src/app/robots')
    const rule = [robots().rules].flat()[0]
    expect(rule.allow).toContain('/api/media/file/')
    expect(rule.disallow).toEqual(expect.arrayContaining(['/api', '/admin', '/reporter', '/preview']))
  })
  it('blocks everything on the dev site', async () => {
    process.env.TEST_STAGING = '1'
    const { default: robots } = await import('../../src/app/robots')
    expect([robots().rules].flat()[0]).toEqual({ userAgent: '*', disallow: '/' })
  })
})
