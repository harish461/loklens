/** Google Analytics 4 property of loklensnews.com. Public value: it is visible in every page that uses it. */
export const GA_MEASUREMENT_ID = 'G-MDDS1N9Y5J'

/**
 * Pages that must never load analytics: their address holds something private (the password-reset token) or an
 * unpublished story, and analytics would send that address to Google. The election survey is excluded so that Google
 * never learns who opened it.
 */
const PRIVATE_PATHS = ['/app', '/preview', '/account', '/survey'] as const

export function isAnalyticsPath(pathname: string): boolean {
  return !PRIVATE_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))
}
