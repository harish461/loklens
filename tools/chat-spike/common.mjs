// Shared helpers for the chatbot Phase 0 spike. Secrets come only from tools/chat-spike/.env (git-ignored)
// and are never printed. Articles are read from the PUBLIC read-only v1 API (published content only).
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const HERE = path.dirname(fileURLToPath(import.meta.url))
export const OUT = path.join(HERE, 'out')
mkdirSync(OUT, { recursive: true })

export const SITE = (process.env.SITE_URL || 'https://loklensnews.com').replace(/\/+$/, '')
export const CHAT_MODEL = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite'
export const EMBED_MODEL = process.env.GEMINI_EMBEDDING_MODEL?.trim() || 'gemini-embedding-2'
export const EMBED_DIMS = 768

/** Returns the named env vars or exits, naming (never printing) the missing ones. */
export function requireEnv(...names) {
  const missing = names.filter((n) => !process.env[n]?.trim())
  if (missing.length) {
    console.error(`Missing in tools/chat-spike/.env: ${missing.join(', ')}`)
    process.exit(1)
  }
  return Object.fromEntries(names.map((n) => [n, process.env[n].trim()]))
}

export function saveOut(name, data) {
  const file = path.join(OUT, name)
  writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data, null, 2))
  console.log(`→ ${path.relative(HERE, file)}`)
}

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) })
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`)
  return res.json()
}

/** Newest published articles with their bodies (v1 list, then v1 detail per article). */
export async function fetchArticles(limit = 20) {
  const list = await getJson(`${SITE}/api/v1/articles?pageSize=${Math.min(limit, 50)}`)
  const out = []
  for (const card of list.items.slice(0, limit)) {
    const a = await getJson(`${SITE}/api/v1/articles/${card.id}`)
    out.push({ id: a.id, title: a.title, summary: a.summary, url: `${SITE}${a.url}`, publishedAt: a.publishedAt, body: a.body })
  }
  return out
}

// ---- prototype of lib/chat/lexicalText.ts + chunk.ts --------------------------------------------

const BLOCK = new Set(['paragraph', 'heading', 'quote', 'listitem'])
const SKIP = new Set(['upload', 'block', 'relatedArticle', 'embed'])

/** Lexical node list → plain text, one block per line. Images, embeds and related-article blocks are skipped. */
export function lexicalToText(nodes) {
  const lines = []
  const inline = (n) => {
    if (!n || SKIP.has(n.type)) return ''
    if (n.type === 'text') return n.text ?? ''
    if (n.type === 'linebreak') return '\n'
    return (n.children ?? []).map(inline).join('')
  }
  const walk = (n) => {
    if (!n || SKIP.has(n.type)) return
    if (BLOCK.has(n.type)) {
      for (const part of inline(n).split('\n')) if (part.trim()) lines.push(part.trim())
      return
    }
    for (const c of n.children ?? []) walk(c)
  }
  for (const n of nodes ?? []) walk(n)
  return lines.join('\n').normalize('NFC')
}

/** Sentence split for Hindi + English: danda, ?, !, and "." followed by a space. */
export function sentences(text) {
  return text
    .split(/\n+/)
    .flatMap((p) => p.match(/[^।?!.]+(?:[।?!]+|\.(?=\s|$))?/g) ?? [])
    .map((s) => s.trim())
    .filter(Boolean)
}

/** Chunks of ~target characters with one sentence of overlap. The first chunk starts with title + summary. */
export function chunkArticle({ title, summary, body }, target = 1000) {
  const sents = sentences(lexicalToText(body))
  const chunks = []
  let cur = [`${title}। ${summary}`]
  let len = cur[0].length
  for (const s of sents) {
    if (len + s.length > target && cur.length > 1) {
      chunks.push(cur.join(' '))
      const last = cur[cur.length - 1]
      cur = [last]
      len = last.length
    }
    cur.push(s)
    len += s.length + 1
  }
  if (cur.length) chunks.push(cur.join(' '))
  return chunks
}

// ---- prototype of lib/chat/language.ts ----------------------------------------------------------

const HINGLISH_WORDS = new Set(
  // Words that are also common English ("the", "to", "me", "is") are left out on purpose.
  ('hai hain ho tha thi kya kyu kyun kyon kaise kaisa kab kahan kaha kaun kisne kisko kitna kitne ki ka ke ko se mein ' +
    'aur ya nahi nahin bhi toh wala wali wale hua hui huye hue raha rahi rahe gaya gayi gaye batao bataiye bataye bata ' +
    'chahiye sakta sakti karo kare karna kiya kiye diya liye lekar baare bare ne ji jeeta jeeti hoga hogi honge ' +
    'khabar samachar jaankari abhi aaj sab kuch koi yeh ye woh wo unka iska uska apna')
    .split(' '),
)

/**
 * Reply language from the user's own words. Quoted headlines are dropped first, and the Latin words decide before the
 * script ratio, so a pasted Hindi headline does not decide it:
 * ≥ 2 common Hindi function words in Latin → 'hinglish'; ≥ 4 other Latin words → 'en'; mostly Devanagari → 'hi';
 * otherwise by the share of Hindi function words.
 */
export function detectLanguage(message) {
  const own = message.replace(/["“”'‘’«»][^"“”'‘’«»]{6,}["“”'‘’«»]/g, ' ')
  const words = own.toLowerCase().match(/[a-z]+/g) ?? []
  const hits = words.filter((w) => HINGLISH_WORDS.has(w)).length
  if (hits >= 2) return 'hinglish'
  if (words.length >= 4) return 'en'
  const letters = own.match(/\p{L}/gu) ?? []
  if (!letters.length) return 'hi'
  const deva = letters.filter((c) => /\p{Script=Devanagari}/u.test(c)).length
  if (deva / letters.length > 0.5) return 'hi'
  return words.length && hits / words.length >= 0.25 ? 'hinglish' : 'en'
}

export const LANGUAGE_INSTRUCTION = {
  hi: 'Reply in Hindi (Devanagari script).',
  en: 'Reply in English, even though the sources are in Hindi. Keep names of people and places as they are.',
  hinglish: 'Reply in Hinglish: Hindi words written in Latin (Roman) letters, the way the user wrote. Do not use Devanagari.',
}

export function cosine(a, b) {
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
  return dot / (Math.sqrt(na) * Math.sqrt(nb))
}

export const norm = (v) => Math.sqrt(v.reduce((s, x) => s + x * x, 0))

/** Retries 429/500/503 with backoff + jitter (prototype of lib/ai/retry.ts). */
export async function withRetry(fn, { tries = 4, baseMs = 800 } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn()
    } catch (err) {
      const status = err?.status ?? 0
      if (attempt >= tries || ![429, 500, 503].includes(status)) throw err
      // Quota errors carry RetryInfo ("retryDelay":"59s"); honour it (capped) instead of short backoff.
      const hinted = /"retryDelay":"(\d+(?:\.\d+)?)s"/.exec(String(err?.message ?? ''))
      const wait = hinted ? Math.min(Number(hinted[1]) * 1000 + 500, 75_000) : baseMs * 2 ** (attempt - 1) + Math.random() * 300
      console.warn(`  retry ${attempt} after HTTP ${status} in ${Math.round(wait)} ms`)
      await new Promise((r) => setTimeout(r, wait))
    }
  }
}
