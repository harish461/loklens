'use client'

import { usePathname } from 'next/navigation'
import Script from 'next/script'

import { GA_MEASUREMENT_ID, isAnalyticsPath } from '@/lib/analytics'

/**
 * Google Analytics 4, loaded after the page is usable. Rendered by the public site layout on the live site only.
 * Moving between pages without a reload is counted by GA4's own "enhanced measurement" (on by default).
 */
export function GoogleAnalytics() {
  const pathname = usePathname()
  if (!isAnalyticsPath(pathname)) return null
  return (
    <>
      <Script src={`https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`} strategy="afterInteractive" />
      <Script id="google-analytics" strategy="afterInteractive">
        {`window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', '${GA_MEASUREMENT_ID}');`}
      </Script>
    </>
  )
}
