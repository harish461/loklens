/** Pure SEO rules with no Payload imports, so they can be unit-tested. */

/**
 * Public paths crawlers must reach although they sit under the blocked /api: every article photo and share image is
 * served from here. Without this, Google cannot index the images and link previews can lose them.
 */
export const CRAWLABLE_API_PATHS = ['/api/media/file/'] as const

export const BLOCKED_PATHS = ['/admin', '/api', '/preview', '/reporter'] as const

/**
 * The full headline when the stored SEO title is only its cut-off beginning (the editor used to save the first 70
 * characters of the headline, often ending mid-word). A title written by an editor is kept as it is.
 */
export function resolveSeoTitle(seoTitle: string | null | undefined, headline: string): string {
  const custom = (seoTitle ?? '').trim()
  const full = headline.trim()
  if (!custom) return full
  return full.length > custom.length && full.startsWith(custom) ? full : custom
}

/** Shortens text at a word boundary, never inside a word. */
export function truncateWords(text: string, max: number): string {
  const t = text.trim()
  if (t.length <= max) return t
  const cut = t.slice(0, max + 1)
  const space = cut.lastIndexOf(' ')
  return (space > 0 ? cut.slice(0, space) : t.slice(0, max)).replace(/[\s,;:|–—-]+$/u, '')
}

const TAG_SEPARATORS = /[,،;|\n]+/u

/** Splits a pasted keyword list into single tags: trimmed, without "#", no duplicates. */
export function splitTagInput(input: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of input.split(TAG_SEPARATORS)) {
    const name = part.replace(/^[\s#]+/u, '').replace(/\s+/gu, ' ').trim()
    const key = name.toLowerCase()
    if (!name || seen.has(key)) continue
    seen.add(key)
    out.push(name)
  }
  return out
}

/** A whole keyword list saved as one tag ("Almora News, Jageshwar News, …"). */
export function isCombinedTag(name: string): boolean {
  return splitTagInput(name).length > 1
}

/** Tag pages with fewer stories than this are too thin for search results. */
export const MIN_TAG_STORIES = 2

export function isTagIndexable(name: string, stories: number): boolean {
  return !isCombinedTag(name) && stories >= MIN_TAG_STORIES
}

/** JSON for a <script> element: "<" is escaped so text can never close the script tag. */
export function jsonLdString(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c')
}

export function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}
