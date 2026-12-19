// Phase 0, script 3: chunking + gemini-embedding-2 at 768 dims + retrieval quality for Hindi / English / Hinglish.
// Reads published articles from the public v1 API, embeds their chunks, asks the chat model to write one question per
// article in each language, and measures whether the right article comes back first (recall@1 / @3).
// Writes out/embeddings-report.json. Nothing is stored anywhere else.
import { GoogleGenAI } from '@google/genai'

import { CHAT_MODEL, EMBED_DIMS, EMBED_MODEL, chunkArticle, cosine, fetchArticles, norm, requireEnv, saveOut, withRetry } from './common.mjs'

const { GEMINI_API_KEY } = requireEnv('GEMINI_API_KEY')
const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY })
const N = Number(process.argv[2] || 15)

/** The API accepts at most 100 texts per embedContent call (Phase 0 finding). */
const EMBED_BATCH = 100
let lastBatchAt = 0

async function embed(texts) {
  const t0 = Date.now()
  const vectors = []
  for (let i = 0; i < texts.length; i += EMBED_BATCH) {
    // Free tier: 100 embeddings per minute per project (every text counts), so one full batch per minute.
    if (lastBatchAt && Date.now() - lastBatchAt < 61_000) {
      const wait = 61_000 - (Date.now() - lastBatchAt)
      console.log(`  pacing: waiting ${Math.round(wait / 1000)} s for the per-minute embedding quota`)
      await new Promise((r) => setTimeout(r, wait))
    }
    lastBatchAt = Date.now()
    const batch = texts.slice(i, i + EMBED_BATCH)
    // One Content object per text: with gemini-embedding-2, several parts in ONE content give ONE aggregated vector.
    const res = await withRetry(() =>
      ai.models.embedContent({
        model: EMBED_MODEL,
        contents: batch.map((text) => ({ role: 'user', parts: [{ text }] })),
        config: { outputDimensionality: EMBED_DIMS },
      }),
    )
    if (res.embeddings.length !== batch.length) throw new Error(`asked ${batch.length} embeddings, got ${res.embeddings.length}`)
    vectors.push(...res.embeddings.map((e) => e.values))
  }
  return { vectors, ms: Date.now() - t0 }
}

console.log(`Fetching ${N} published articles…`)
const articles = await fetchArticles(N)

const chunks = []
for (const a of articles) chunkArticle(a).forEach((text, i) => chunks.push({ articleId: a.id, i, text }))
console.log(`${articles.length} articles → ${chunks.length} chunks (avg ${Math.round(chunks.reduce((s, c) => s + c.text.length, 0) / chunks.length)} chars)`)

const docTexts = chunks.map((c) => `title: ${articles.find((a) => a.id === c.articleId).title} | text: ${c.text}`)
const docTokens = await ai.models.countTokens({ model: EMBED_MODEL, contents: docTexts.join('\n') }).catch(() => null)
const { vectors: docVecs, ms: docMs } = await embed(docTexts)
chunks.forEach((c, i) => (c.vec = docVecs[i]))
console.log(`embedded in ${docMs} ms; dims=${docVecs[0].length}; norm≈${norm(docVecs[0]).toFixed(4)}; tokens≈${docTokens?.totalTokens ?? 'n/a'}`)

// Ask the chat model for test questions (one per language per article).
const qRes = await withRetry(() =>
  ai.models.generateContent({
    model: CHAT_MODEL,
    contents: articles.map((a) => `ID ${a.id}: ${a.title} — ${a.summary}`).join('\n'),
    config: {
      systemInstruction:
        'For each news item write three short questions a reader might ask whose answer is in that item: ' +
        '"hi" in Hindi (Devanagari), "en" in English, "hinglish" in Hindi written in Latin letters. ' +
        'Do not copy the headline word for word.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: { id: { type: 'INTEGER' }, hi: { type: 'STRING' }, en: { type: 'STRING' }, hinglish: { type: 'STRING' } },
          required: ['id', 'hi', 'en', 'hinglish'],
        },
      },
    },
  }),
)
const questions = JSON.parse(qRes.text)

const offTopic = ['आज मुंबई में मौसम कैसा रहेगा?', 'Who won the football world cup in 1998?', 'mujhe pizza ki recipe batao']
const queryList = [
  ...questions.flatMap((q) => ['hi', 'en', 'hinglish'].map((lang) => ({ expected: q.id, lang, text: q[lang] }))),
  ...offTopic.map((text) => ({ expected: null, lang: 'off-topic', text })),
]
const { vectors: qVecs, ms: qMs } = await embed(queryList.map((q) => `task: search result | query: ${q.text}`))
console.log(`${queryList.length} queries embedded in ${qMs} ms`)

const results = queryList.map((q, i) => {
  const best = new Map()
  for (const c of chunks) {
    const s = cosine(qVecs[i], c.vec)
    if (!best.has(c.articleId) || best.get(c.articleId) < s) best.set(c.articleId, s)
  }
  const ranked = [...best.entries()].sort((a, b) => b[1] - a[1])
  const rank = q.expected === null ? null : ranked.findIndex(([id]) => id === q.expected) + 1
  return { ...q, rank, top: ranked.slice(0, 3).map(([id, s]) => ({ id, s: +s.toFixed(4) })) }
})

const summary = {}
for (const lang of ['hi', 'en', 'hinglish']) {
  const r = results.filter((x) => x.lang === lang)
  const hitScores = r.filter((x) => x.rank === 1).map((x) => x.top[0].s)
  summary[lang] = {
    n: r.length,
    recallAt1: +(r.filter((x) => x.rank === 1).length / r.length).toFixed(2),
    recallAt3: +(r.filter((x) => x.rank >= 1 && x.rank <= 3).length / r.length).toFixed(2),
    minCorrectTopScore: hitScores.length ? Math.min(...hitScores) : null,
  }
}
summary.offTopicTopScores = results.filter((x) => x.lang === 'off-topic').map((x) => x.top[0].s)
console.table(summary)
console.log('Threshold idea: between the highest off-topic score and the lowest correct top score.')

saveOut('embeddings-report.json', {
  model: EMBED_MODEL,
  dims: docVecs[0].length,
  chatModel: CHAT_MODEL,
  articles: articles.length,
  chunks: chunks.map(({ vec, ...c }) => ({ ...c, chars: c.text.length })),
  embedMs: { docs: docMs, queries: qMs },
  summary,
  results,
})
