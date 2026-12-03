/**
 * Browser-safe helpers for the AI chat UI (api-contract §10). No server imports: this file ships to the browser
 * (and its logic is what the Expo app needs too).
 */

export interface SseEvent {
  event: string
  data: unknown
}

/**
 * Splits streamed text into complete Server-Sent Events. Returns the parsed events and the unfinished rest, which
 * the caller keeps and prepends to the next chunk. Blocks without a JSON `data:` line are skipped.
 */
export function parseSse(buffer: string): { events: SseEvent[]; rest: string } {
  const events: SseEvent[] = []
  const normalised = buffer.replace(/\r\n/g, '\n')
  const blocks = normalised.split('\n\n')
  const rest = blocks.pop() ?? ''
  for (const block of blocks) {
    let event = 'message'
    const data: string[] = []
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) data.push(line.slice(5).trimStart())
    }
    if (!data.length) continue
    try {
      events.push({ event, data: JSON.parse(data.join('\n')) })
    } catch {
      // A malformed block is ignored rather than breaking the whole answer.
    }
  }
  return { events, rest }
}

export type AnswerPart = { type: 'text'; text: string } | { type: 'cite'; n: number }

/** A citation: "[1]" or a list "[1, 2]" / "[1,2,3]". */
const CITATION = /\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\]/g

function citationNumbers(inside: string, sourceCount: number): number[] {
  return inside
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => n >= 1 && n <= sourceCount)
}

/** Splits one line of the answer into text and citations (only numbers that exist as sources). */
export function splitCitations(line: string, sourceCount: number): AnswerPart[] {
  const parts: AnswerPart[] = []
  let last = 0
  for (const m of line.matchAll(CITATION)) {
    const ns = citationNumbers(m[1], sourceCount)
    if (!ns.length) continue
    if (m.index > last) parts.push({ type: 'text', text: line.slice(last, m.index) })
    for (const n of ns) parts.push({ type: 'cite', n })
    last = m.index + m[0].length
  }
  if (last < line.length) parts.push({ type: 'text', text: line.slice(last) })
  return parts
}

/**
 * Plain-text answer → display lines. Markdown the model sometimes writes is softened, never rendered as HTML:
 * "* " / "- " bullets become "•", **bold** markers are removed, markers that are not sources ("[Context]",
 * "[Today]") are dropped, and runs of blank lines collapse to one.
 */
export function answerLines(answer: string): string[] {
  return answer
    .replace(/\r\n/g, '\n')
    .replace(/\s*\[(?:context|today|स्रोत नहीं)\]/gi, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .split('\n')
    .map((l) => l.replace(/^\s*[*-]\s+/, '• ').trimEnd())
    .filter((l, i, all) => l !== '' || (i > 0 && all[i - 1] !== ''))
}

/** Source numbers cited in the answer, in first-use order. */
export function citedNumbers(answer: string, sourceCount: number): number[] {
  const seen = new Set<number>()
  for (const m of answer.matchAll(CITATION)) for (const n of citationNumbers(m[1], sourceCount)) seen.add(n)
  return [...seen]
}
