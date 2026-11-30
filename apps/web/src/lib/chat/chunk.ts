/**
 * Splits an article into overlapping chunks for embedding (AI chat, api-contract §10).
 *
 * Sentences end at the Hindi danda (।), ? and !, or "." followed by a space (so "5.5" and "U.S." in the middle of a
 * sentence do not split it). Chunks are about `target` characters with one sentence of overlap; the first chunk starts
 * with the headline and summary so short questions about the story match it. A sentence longer than `max` is cut at
 * word boundaries. Phase 0: 46 live articles → 198 chunks, avg ≈ 860 characters ≈ 360 tokens.
 */
import { lexicalToText } from './lexicalText'

export interface ChunkOptions {
  /** Aim for chunks of about this many characters (default 1,000). */
  target?: number
  /** Hard upper bound per chunk (default 1,600). */
  max?: number
}

export interface ArticleText {
  title: string
  summary?: string | null
  body: unknown
}

export function splitSentences(text: string): string[] {
  return text
    .split(/\n+/)
    // A sentence is any run of text where "." only counts as an end when followed by a space or the line end.
    .flatMap((paragraph) => paragraph.match(/(?:[^।?!.]|\.(?!\s|$))+(?:[।?!]+|\.+(?=\s|$))?|[।?!.]+/g) ?? [])
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && /[\p{L}\p{N}]/u.test(s))
}

/** Cuts one over-long piece at spaces into parts of at most `max` characters. */
function cutLong(sentence: string, max: number): string[] {
  if (sentence.length <= max) return [sentence]
  const parts: string[] = []
  let current = ''
  for (const word of sentence.split(/\s+/)) {
    if (current && current.length + 1 + word.length > max) {
      parts.push(current)
      current = ''
    }
    current = current ? `${current} ${word}` : word.slice(0, max)
  }
  if (current) parts.push(current)
  return parts
}

export function chunkText(lead: string, body: string, options: ChunkOptions = {}): string[] {
  const target = options.target ?? 1000
  const max = options.max ?? 1600
  const sentences = [lead, ...splitSentences(body)].filter(Boolean).flatMap((s) => cutLong(s, max))
  const chunks: string[] = []
  let current: string[] = []
  let length = 0
  for (const sentence of sentences) {
    const next = length + 1 + sentence.length
    if (current.length && (next > max || (current.length > 1 && next > target))) {
      chunks.push(current.join(' '))
      const overlap = current[current.length - 1]
      // Overlap with the last sentence only if the chunk had more than one and there is room for the next one.
      current = current.length > 1 && overlap.length + 1 + sentence.length <= max ? [overlap] : []
      length = current.length ? overlap.length : 0
    }
    current.push(sentence)
    length += (length ? 1 : 0) + sentence.length
  }
  if (current.length) chunks.push(current.join(' '))
  return chunks
}

export function chunkArticle(article: ArticleText, options?: ChunkOptions): string[] {
  const title = article.title.normalize('NFC').trim()
  const summary = (article.summary ?? '').normalize('NFC').trim()
  const lead = summary ? `${title}। ${summary}` : title
  return chunkText(lead, lexicalToText(article.body), options)
}
