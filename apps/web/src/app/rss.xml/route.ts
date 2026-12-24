import { getSiteSettings, listArticles } from '@/lib/data'
import { getSiteOrigin, toAbsoluteSiteUrl } from '@/lib/seo'
import { escapeXml } from '@/lib/seo/rules'

/** RSS 2.0 feed of the latest published stories, for news apps and social posting tools. */
export const dynamic = 'force-dynamic'

const FEED_SIZE = 30

export async function GET(): Promise<Response> {
  const origin = getSiteOrigin()
  const [settings, latest] = await Promise.all([getSiteSettings(), listArticles({ pageSize: FEED_SIZE })])

  const items = latest.items.map((a) => {
    const url = escapeXml(`${origin}${a.url}`)
    const image = a.image.isFallback ? null : (a.image.sizes.wide?.url ?? a.image.url)
    return [
      '    <item>',
      `      <title>${escapeXml(a.title)}</title>`,
      `      <link>${url}</link>`,
      `      <guid isPermaLink="true">${url}</guid>`,
      `      <pubDate>${new Date(a.publishedAt).toUTCString()}</pubDate>`,
      `      <category>${escapeXml(a.category.name)}</category>`,
      `      <description>${escapeXml(a.summary)}</description>`,
      ...(image ? [`      <media:content url="${escapeXml(toAbsoluteSiteUrl(image))}" medium="image" />`] : []),
      '    </item>',
    ].join('\n')
  })

  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">',
    '  <channel>',
    '    <title>लोक Lens न्यूज़</title>',
    `    <link>${origin}/</link>`,
    `    <description>${escapeXml(settings.tagline || 'आपकी आवाज़, आपकी खबर')}</description>`,
    '    <language>hi</language>',
    `    <atom:link href="${origin}/rss.xml" rel="self" type="application/rss+xml" />`,
    ...items,
    '  </channel>',
    '</rss>',
  ].join('\n')

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=300',
    },
  })
}
