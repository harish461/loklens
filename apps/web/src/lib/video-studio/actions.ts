'use server'

/**
 * AI Video Studio server action: saves the AI's website article as a DRAFT waiting for review (the normal
 * article Review Queue). It is never published here: an editor checks it against the video and publishes it
 * through the usual workflow. Runs as the signed-in editor/admin (overrideAccess: false), so the article access
 * rules and workflow hooks apply. No push is sent unless an editor later chooses to.
 */
import { revalidatePath } from 'next/cache'

import { isEditorOrAdmin, type MaybeUser } from '@/access'
import { getSessionUser } from '@/lib/reporter/session'
import { errorText } from '@/lib/youtube/postService'
import type { Article } from '@/payload-types'

import { paragraphsToLexical } from './articleBody'
import { cleanBlock, cleanLine, LIMITS } from './plan'

export type ActionResult<T = object> = ({ ok: true } & T) | { ok: false; error: string }

export interface ArticleDraftInput {
  title: unknown
  summary: unknown
  paragraphs: unknown
  factsToVerify: unknown
  categorySlug: unknown
  location: unknown
  /** A media image uploaded first through /api/media (a frame from the video, at least 1200 px wide). */
  featuredImage: unknown
}

const relId = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null)

export async function createAiArticleDraft(input: ArticleDraftInput): Promise<ActionResult<{ id: number }>> {
  const { payload, user } = await getSessionUser()
  if (!user || user.isActive === false || !isEditorOrAdmin(user as unknown as MaybeUser)) {
    return { ok: false, error: 'Only editors and admins can save AI articles.' }
  }

  const title = cleanLine(input.title, LIMITS.articleTitleChars)
  const summary = cleanLine(input.summary, LIMITS.articleSummaryChars)
  const paragraphs = (Array.isArray(input.paragraphs) ? input.paragraphs : [])
    .map((p) => cleanBlock(p, LIMITS.paragraphChars).replace(/\n+/g, ' '))
    .filter(Boolean)
    .slice(0, LIMITS.articleParagraphs)
  const facts = (Array.isArray(input.factsToVerify) ? input.factsToVerify : []).map((f) => cleanLine(f, 160)).filter(Boolean).slice(0, 8)
  const imageId = relId(input.featuredImage)
  if (!title || !summary || paragraphs.length < 2) return { ok: false, error: 'The article is incomplete.' }
  if (!imageId) return { ok: false, error: 'The article image is missing.' }

  try {
    const as = { user, overrideAccess: false as const }
    const image = await payload.findByID({ collection: 'media', id: imageId, depth: 0, disableErrors: true, ...as })
    if (!image) return { ok: false, error: 'The article image was not found.' }

    // The AI's category if it exists, else प्रदेश, else the first category.
    const slug = typeof input.categorySlug === 'string' ? input.categorySlug : ''
    const cats = await payload.find({ collection: 'categories', depth: 0, limit: 100, pagination: false, sort: 'order', ...as })
    const category = cats.docs.find((c) => c.slug === slug) ?? cats.docs.find((c) => c.slug === 'pradesh') ?? cats.docs[0]
    if (!category) return { ok: false, error: 'Create a category first.' }

    const place = cleanLine(input.location, LIMITS.locationChars)
    const loc = place
      ? (await payload.find({ collection: 'locations', where: { name: { equals: place } }, depth: 0, limit: 1, ...as })).docs[0]
      : undefined

    const note = [
      'एआई ड्राफ्ट (AI Video Studio, रिपोर्टर के वीडियो से)। प्रकाशित करने से पहले नाम, संख्याएँ, स्थान और उद्धरण वीडियो से मिलाएँ।',
      ...facts.map((f) => `• ${f}`),
    ]
      .join('\n')
      .slice(0, 1000)

    const data = {
      title,
      summary,
      body: paragraphsToLexical(paragraphs),
      featuredImage: imageId,
      category: category.id,
      location: loc?.id ?? null,
      authors: [],
      isBreaking: false,
      isTrending: false,
      isFeatured: false,
      pushOnPublish: 'skip',
      articleType: 'news',
      language: 'hi',
      workflowStatus: 'pending_review',
      reviewNote: note,
      _status: 'draft',
    } as unknown as Omit<Article, 'id' | 'createdAt' | 'updatedAt'>
    const doc = await payload.create({ collection: 'articles', data, draft: true, ...as })
    revalidatePath('/admin/review')
    return { ok: true, id: doc.id }
  } catch (err) {
    console.error('[video-studio] article draft', err)
    return { ok: false, error: errorText(err) }
  }
}
