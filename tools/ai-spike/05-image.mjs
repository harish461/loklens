// Generates one 16:9 editorial illustration with a Gemini image model and checks the width (the publish rule
// needs ≥ 1200 px). Writes out/image-<time>.png. Needs: GEMINI_API_KEY, IMAGE_MODEL (copy the exact model ID
// from https://aistudio.google.com/docs/pricing; Imagen 4 is shut down). Optional: IMAGE_SIZE (default 2K;
// 1K images are ~1024 px wide and too small).
// Usage: npm run image -- out/<videoId>.article.json      (uses its imagePrompt)
//    or: npm run image -- "an English prompt"
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { getJson, OUT, requireEnv } from './common.mjs'

const { GEMINI_API_KEY, IMAGE_MODEL } = requireEnv('GEMINI_API_KEY', 'IMAGE_MODEL')
const IMAGE_SIZE = process.env.IMAGE_SIZE?.trim() || '2K'

const arg = process.argv.slice(2).join(' ')
if (!arg) {
  console.error('Usage: npm run image -- out/<id>.article.json | "prompt"')
  process.exit(1)
}
const prompt = existsSync(arg) ? JSON.parse(readFileSync(arg, 'utf8')).article.imagePrompt : arg
const fullPrompt = `${prompt}\n\nStyle: flat editorial illustration for a news website, muted colours, no text, no logos, no real people, clearly not a photograph.`

const started = Date.now()
const json = await getJson(
  `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(IMAGE_MODEL)}:generateContent`,
  {
    method: 'POST',
    headers: { 'x-goog-api-key': GEMINI_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: fullPrompt }] }],
      generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '16:9', imageSize: IMAGE_SIZE } },
    }),
  },
  120_000,
)
const seconds = (Date.now() - started) / 1000
const part = json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)
if (!part) {
  console.log('No image returned:', JSON.stringify(json.candidates?.[0]?.finishReason ?? json.promptFeedback ?? json).slice(0, 300))
  process.exit(1)
}
const buf = Buffer.from(part.inlineData.data, 'base64')
const mime = part.inlineData.mimeType
// PNG: width/height at bytes 16-23. JPEG/WebP: report the size only; the app checks with sharp.
const dims = mime === 'image/png' ? `${buf.readUInt32BE(16)}×${buf.readUInt32BE(20)}` : 'unknown (not PNG)'
const file = path.join(OUT, `image-${Date.now()}.${mime === 'image/png' ? 'png' : 'jpg'}`)
writeFileSync(file, buf)
const width = mime === 'image/png' ? buf.readUInt32BE(16) : null
console.log(`${IMAGE_MODEL} ${IMAGE_SIZE}: ${dims}, ${(buf.length / 1024).toFixed(0)} KB, ${seconds.toFixed(1)} s → ${file}`)
if (width !== null && width < 1200) console.log('WARNING: narrower than 1200 px; the publish rule would reject it.')
console.log('usage:', JSON.stringify(json.usageMetadata ?? {}))
