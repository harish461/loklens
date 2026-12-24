import type { Metadata } from 'next'
import { notFound } from 'next/navigation'

import { LISTING_PAGE_SIZE, ListingView } from '@/components/ListingView'
import { getAuthor, getSiteSettings, listArticles } from '@/lib/data'
import { buildListingMetadata } from '@/lib/seo'

export const revalidate = 300

export async function generateStaticParams() {
  return []
}

type Props = { params: Promise<{ slug: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  const author = await getAuthor(slug)
  if (!author) return {}
  return buildListingMetadata({
    title: `${author.name} — लेखक`,
    description: author.bio || `${author.name} की सभी खबरें लोक Lens न्यूज़ पर पढ़ें।`,
    path: `/author/${slug}`,
    settings: await getSiteSettings(),
  })
}

// Architecture §3 lists only /author/{slug} (no pagination route); the first page shows the latest 12.
export default async function AuthorPage({ params }: Props) {
  const { slug } = await params
  const author = await getAuthor(slug)
  if (!author) notFound()
  const result = await listArticles({ author: slug, page: 1, pageSize: LISTING_PAGE_SIZE })
  return (
    <ListingView
      title={author.name}
      description={author.bio}
      crumbs={[{ label: 'होम', href: '/' }, { label: 'लेखक' }, { label: author.name }]}
      result={{ ...result, totalPages: 1, hasNextPage: false }}
      basePath={`/author/${slug}`}
    />
  )
}
