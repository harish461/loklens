/** Plain paragraphs → the Lexical JSON Payload stores for article bodies (pure; text only, no links or embeds). */

interface TextNode {
  type: 'text'
  text: string
  detail: 0
  format: 0
  mode: 'normal'
  style: ''
  version: 1
}

interface ParagraphNode {
  type: 'paragraph'
  children: TextNode[]
  direction: 'ltr'
  format: ''
  indent: 0
  textFormat: 0
  textStyle: ''
  version: 1
}

export interface LexicalBody {
  root: {
    type: 'root'
    children: ParagraphNode[]
    direction: 'ltr'
    format: ''
    indent: 0
    version: 1
  }
}

const paragraph = (text: string): ParagraphNode => ({
  type: 'paragraph',
  children: [{ type: 'text', text, detail: 0, format: 0, mode: 'normal', style: '', version: 1 }],
  direction: 'ltr',
  format: '',
  indent: 0,
  textFormat: 0,
  textStyle: '',
  version: 1,
})

export function paragraphsToLexical(paragraphs: string[]): LexicalBody {
  const children = paragraphs.map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean).map(paragraph)
  return { root: { type: 'root', children, direction: 'ltr', format: '', indent: 0, version: 1 } }
}
