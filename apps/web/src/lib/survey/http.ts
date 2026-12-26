/** HTTP helpers of the survey route: errors, same-site check, cookie, limited body. No CORS headers on purpose. */
import { SURVEY_SLUG } from './questions'
import { isSubmissionId } from './rules'

export const SURVEY_COOKIE = `ll_survey_${SURVEY_SLUG}`
const MAX_BODY_BYTES = 4096
const COOKIE_DAYS = 180

export function surveyJson(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } })
}

export function surveyError(status: number, code: string, message: string, headers?: Record<string, string>): Response {
  return surveyJson(status, { error: { code, message } }, headers)
}

function hostOf(url: string | undefined | null): string | null {
  try {
    return url ? new URL(url).host.toLowerCase() : null
  } catch {
    return null
  }
}

/**
 * Only our own page may submit. Browsers set `Origin` and `Sec-Fetch-Site` themselves; a page cannot change them.
 * Without an Origin (a few browsers leave it out for the same site) `Sec-Fetch-Site` must say same-origin.
 */
export function isSameSite(headers: Headers, siteUrl = process.env.NEXT_PUBLIC_SITE_URL): boolean {
  const fetchSite = headers.get('sec-fetch-site')
  if (fetchSite && fetchSite !== 'same-origin') return false
  if (!headers.get('origin')) return fetchSite === 'same-origin'
  const origin = hostOf(headers.get('origin'))
  if (!origin) return false
  return origin === hostOf(siteUrl) || origin === headers.get('host')?.toLowerCase()
}

/** The visitor's address as the host reports it. It can be forged, so it only feeds a rate limit. */
export function clientAddress(headers: Headers): string | null {
  const first = headers.get('x-forwarded-for')?.split(',')[0]?.trim() || headers.get('x-real-ip')?.trim()
  return first && first.length <= 64 ? first : null
}

export function readToken(headers: Headers): string | null {
  const pair = (headers.get('cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(`${SURVEY_COOKIE}=`))
  const value = pair?.slice(SURVEY_COOKIE.length + 1)
  return isSubmissionId(value) ? value : null
}

export function tokenCookie(token: string): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  return `${SURVEY_COOKIE}=${token}; Path=/; Max-Age=${COOKIE_DAYS * 86400}; HttpOnly; SameSite=Lax${secure}`
}

/** Parsed JSON body, or undefined when it is not JSON, too large or not sent as JSON. */
export async function readSmallJson(request: Request): Promise<unknown> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) return undefined
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return undefined
  const reader = request.body?.getReader()
  if (!reader) return undefined
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BODY_BYTES) {
      await reader.cancel()
      return undefined
    }
    chunks.push(value)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return undefined
  }
}
