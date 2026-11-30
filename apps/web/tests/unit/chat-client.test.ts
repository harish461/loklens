import { describe, expect, it } from 'vitest'

import { answerLines, citedNumbers, parseSse, splitCitations } from '@/lib/chat/client'
import { isReservedSlug } from '@/lib/slug/reserved'

describe('parseSse', () => {
  it('returns complete events and keeps the unfinished rest', () => {
    const { events, rest } = parseSse('event: meta\ndata: {"language":"hi","sources":[]}\n\nevent: delta\ndata: {"text":"नम')
    expect(events).toEqual([{ event: 'meta', data: { language: 'hi', sources: [] } }])
    expect(rest).toBe('event: delta\ndata: {"text":"नम')
    const next = parseSse(rest + 'स्ते"}\n\n')
    expect(next.events).toEqual([{ event: 'delta', data: { text: 'नमस्ते' } }])
    expect(next.rest).toBe('')
  })

  it('handles CRLF line endings, skips comments and malformed blocks', () => {
    const { events } = parseSse(': keep-alive\r\n\r\nevent: delta\r\ndata: {"text":"a"}\r\n\r\nevent: delta\r\ndata: {broken\r\n\r\n')
    expect(events).toEqual([{ event: 'delta', data: { text: 'a' } }])
  })
})

describe('answer rendering helpers', () => {
  it('splits [n] citations, ignoring numbers without a source', () => {
    expect(splitCitations('A [1] B [3].', 2)).toEqual([
      { type: 'text', text: 'A ' },
      { type: 'cite', n: 1 },
      { type: 'text', text: ' B [3].' },
    ])
  })

  it('softens Markdown into plain lines and never keeps HTML-like markup as markup', () => {
    expect(answerLines('शीर्षक:\n\n\n* पहला **ज़रूरी** बिंदु [1]\n- दूसरा\n<b>x</b>')).toEqual([
      'शीर्षक:',
      '',
      '• पहला ज़रूरी बिंदु [1]',
      '• दूसरा',
      '<b>x</b>',
    ])
  })

  it('lists cited sources once, in first-use order', () => {
    expect(citedNumbers('x [2] y [1] z [2] w [9]', 3)).toEqual([2, 1])
  })

  it('reserves the /ask slug so no category or page can take it', () => {
    expect(isReservedSlug('ask')).toBe(true)
  })
})
