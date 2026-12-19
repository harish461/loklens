/**
 * Minimal Meta Graph API client (fetch only, no SDK). Every call has a timeout.
 *
 * Tokens are sent in the Authorization header, never in the URL, so they do not end up in logs or proxies.
 * Errors never include a token; they carry Meta's error code and the kind of failure, which decides whether
 * the publisher retries, asks the reporter to reconnect, or stops.
 */

export type GraphErrorKind = 'auth' | 'retry' | 'permanent'

export class MetaApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: number | null,
    readonly kind: GraphErrorKind,
  ) {
    super(message)
    this.name = 'MetaApiError'
  }
}

/** Meta error codes. Source: https://developers.facebook.com/docs/graph-api/guides/error-handling/ (verify on go-live). */
const AUTH_CODES = new Set([190, 102, 10, 200, 201, 202, 203, 210, 294])
const RETRY_CODES = new Set([1, 2, 4, 17, 32, 613, 80001, 80002, 80006])

/** Decide what to do with a Graph error: reconnect (auth), try again later (retry), or stop (permanent). */
export function classifyGraphError(status: number, code: number | null, transient: boolean): GraphErrorKind {
  if (code !== null && AUTH_CODES.has(code)) return 'auth'
  if (status === 401 || status === 403) return 'auth'
  if (transient || status === 429 || status >= 500) return 'retry'
  if (code !== null && RETRY_CODES.has(code)) return 'retry'
  return 'permanent'
}

/** Keep error text short and free of anything that looks like a token. */
export function safeMetaMessage(text: string): string {
  return text
    .replace(/EAA[A-Za-z0-9]{10,}/g, '[token]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [token]')
    .slice(0, 300)
}

export function graphUrl(version: string, path: string): string {
  return `https://graph.facebook.com/${version}/${path.replace(/^\//, '')}`
}

const TIMEOUT_MS = 60_000

export type FetchLike = typeof fetch

/** Parse a Graph response. Throws a MetaApiError with the classified kind when Meta reports an error. */
export async function readGraph<T>(res: Response, what: string): Promise<T> {
  const text = await res.text().catch(() => '')
  let body: { error?: { message?: string; code?: number; is_transient?: boolean; error_user_msg?: string } } = {}
  try {
    body = text ? (JSON.parse(text) as typeof body) : {}
  } catch {
    body = {}
  }
  if (!res.ok || body.error) {
    const code = typeof body.error?.code === 'number' ? body.error.code : null
    const kind = classifyGraphError(res.status, code, Boolean(body.error?.is_transient))
    const detail = body.error?.error_user_msg || body.error?.message || text.slice(0, 200)
    throw new MetaApiError(`${what}: HTTP ${res.status}${code !== null ? ` (code ${code})` : ''}${detail ? ` – ${safeMetaMessage(detail)}` : ''}`, res.status, code, kind)
  }
  return body as T
}

/** A form-encoded POST with the token in the header. */
export async function graphPost<T>(
  version: string,
  token: string,
  path: string,
  fields: Record<string, string>,
  what: string,
  fetchImpl: FetchLike = fetch,
): Promise<T> {
  const res = await fetchImpl(graphUrl(version, path), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  return readGraph<T>(res, what)
}

/** A GET with the token in the header and the requested fields in the query. */
export async function graphGet<T>(
  version: string,
  token: string,
  path: string,
  fields: Record<string, string>,
  what: string,
  fetchImpl: FetchLike = fetch,
): Promise<T> {
  const url = new URL(graphUrl(version, path))
  for (const [k, v] of Object.entries(fields)) url.searchParams.set(k, v)
  const res = await fetchImpl(url.toString(), {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  return readGraph<T>(res, what)
}
