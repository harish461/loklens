import type { MetadataRoute } from 'next'

import { getSiteOrigin, isStagingEnvironment } from '@/lib/seo'
import { BLOCKED_PATHS, CRAWLABLE_API_PATHS } from '@/lib/seo/rules'

export const dynamic = 'force-dynamic'

export default function robots(): MetadataRoute.Robots {
  const origin = getSiteOrigin()

  // Block all crawlers on staging (dev.loklensnews.com)
  if (isStagingEnvironment()) {
    return {
      rules: [
        {
          userAgent: '*',
          disallow: '/',
        },
      ],
    }
  }

  return {
    rules: [
      {
        userAgent: '*',
        // The longer rule wins, so article photos stay crawlable although /api is blocked.
        allow: ['/', ...CRAWLABLE_API_PATHS],
        disallow: [...BLOCKED_PATHS],
      },
    ],
    sitemap: [`${origin}/sitemap.xml`, `${origin}/news-sitemap.xml`],
    host: origin,
  }
}
