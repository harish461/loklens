import { describe, expect, it } from 'vitest'

import { sourceHash, vectorLiteral } from '@/lib/chat/embeddings'
import { affectsPublishedVersion } from '@/lib/chat/hooks'

describe('article embedding helpers', () => {
  it('queues only when the published version can change', () => {
    expect(affectsPublishedVersion('published', undefined)).toBe(true) // first publish
    expect(affectsPublishedVersion('published', 'published')).toBe(true) // edit of a published article
    expect(affectsPublishedVersion('draft', 'published')).toBe(true) // unpublish, or a draft saved over it
    expect(affectsPublishedVersion('draft', 'draft')).toBe(false) // never-published draft
    expect(affectsPublishedVersion('draft', undefined)).toBe(false) // new draft
  })

  it('hashes the model and the chunk texts, so either change forces a re-embed', () => {
    const base = sourceHash('gemini-embedding-2', ['a', 'b'])
    expect(base).toMatch(/^[0-9a-f]{64}$/)
    expect(sourceHash('gemini-embedding-2', ['a', 'b'])).toBe(base)
    expect(sourceHash('gemini-embedding-3', ['a', 'b'])).not.toBe(base)
    expect(sourceHash('gemini-embedding-2', ['a', 'c'])).not.toBe(base)
    // Chunk boundaries matter: ["ab"] is not ["a", "b"].
    expect(sourceHash('gemini-embedding-2', ['ab'])).not.toBe(base)
  })

  it('writes vectors in pgvector text form', () => {
    expect(vectorLiteral([0.5, -1, 0.25])).toBe('[0.5,-1,0.25]')
  })
})
