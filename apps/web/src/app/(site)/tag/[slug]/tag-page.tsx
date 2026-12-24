// Shared by /tag/[slug] and /tag/[slug]/page/[page].
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'

import { LISTING_PAGE_SIZE, ListingView } from '@/components/ListingView'
import { getSiteSettings, getTag, listArticles } from '@/lib/data'
import { buildListingMetadata } from '@/lib/seo'
import { isTagIndexable, splitTagInput } from '@/lib/seo/rules'

export async function TagPage({ slug, page }: { slug: string; page: number }) {
  const tag = await getTag(slug)
  if (!tag) notFound()
  const result = await listArticles({ tag: tag.slug, page, pageSize: LISTING_PAGE_SIZE })
  if (page > 1 && page > result.totalPages) notFound()
  return (
    <ListingView
      title={`#${tag.name}`}
      description={`“${tag.name}” से जुड़ी सभी खबरें`}
      crumbs={[{ label: 'होम', href: '/' }, { label: 'टैग' }, { label: tag.name }]}
      result={result}
      basePath={`/tag/${tag.slug}`}
    />
  )
}

export async function tagMetadata(slug: string, page: number): Promise<Metadata> {
  const tag = await getTag(slug)
  if (!tag) return {}
  const [{ totalItems }, settings] = await Promise.all([listArticles({ tag: tag.slug, pageSize: 1 }), getSiteSettings()])
  const name = splitTagInput(tag.name)[0] ?? tag.name
  return buildListingMetadata({
    title: `${name} — ताज़ा खबरें${page > 1 ? ` — पेज ${page}` : ''}`,
    description: `“${name}” से जुड़ी सभी ताज़ा हिंदी खबरें लोक Lens न्यूज़ पर पढ़ें।`,
    path: page > 1 ? `/tag/${tag.slug}/page/${page}` : `/tag/${tag.slug}`,
    settings,
    noindex: !isTagIndexable(tag.name, totalItems),
  })
}
