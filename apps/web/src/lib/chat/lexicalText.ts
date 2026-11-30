/**
 * Lexical rich text → plain text for embedding and for the model's sources (AI chat, api-contract §10).
 *
 * One line per block (paragraph, heading, quote, list item); line breaks inside a block become new lines.
 * Images, embeds and related-article blocks carry no article text and are skipped. Output is NFC-normalised.
 * Accepts the stored Payload value (`{ root: { children } }`) or a node list (the v1 API `body`).
 */

interface LexicalNode {
  type?: string
  text?: string
  children?: LexicalNode[]
}

const BLOCK_TYPES = new Set(['paragraph', 'heading', 'quote', 'listitem'])
const SKIP_TYPES = new Set(['upload', 'block', 'inlineBlock', 'relatedArticle', 'embed', 'horizontalrule'])

function topLevelNodes(value: unknown): LexicalNode[] {
  if (Array.isArray(value)) return value as LexicalNode[]
  const root = (value as { root?: LexicalNode } | null | undefined)?.root
  return Array.isArray(root?.children) ? root.children : []
}

function inlineText(node: LexicalNode): string {
  if (!node || SKIP_TYPES.has(node.type ?? '')) return ''
  if (node.type === 'text') return node.text ?? ''
  if (node.type === 'linebreak') return '\n'
  if (node.type === 'tab') return ' '
  return (node.children ?? []).map(inlineText).join('')
}

export function lexicalToText(value: unknown): string {
  const lines: string[] = []
  const walk = (node: LexicalNode) => {
    if (!node || SKIP_TYPES.has(node.type ?? '')) return
    if (BLOCK_TYPES.has(node.type ?? '')) {
      for (const part of inlineText(node).split('\n')) {
        const line = part.replace(/\s+/g, ' ').trim()
        if (line) lines.push(line)
      }
      return
    }
    for (const child of node.children ?? []) walk(child)
  }
  for (const node of topLevelNodes(value)) walk(node)
  return lines.join('\n').normalize('NFC')
}
