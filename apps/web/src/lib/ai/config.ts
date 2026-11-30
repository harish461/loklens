/**
 * AI configuration from environment variables (names in apps/web/.env.example). Read on each call so a changed
 * variable takes effect after a restart without code changes. Never log the values.
 */

/** Must equal the `article_chunks.embedding` column size (vector(768)); changing it needs a migration + re-embed. */
export const EMBEDDING_DIMENSIONS = 768

export const DEFAULTS = {
  provider: 'gemini',
  geminiModel: 'gemini-3.5-flash-lite',
  geminiEmbeddingModel: 'gemini-embedding-2',
  geminiThinkingLevel: 'minimal',
} as const

export type ThinkingLevel = 'minimal' | 'low' | 'medium' | 'high'
const THINKING_LEVELS: readonly ThinkingLevel[] = ['minimal', 'low', 'medium', 'high']

export interface AiConfig {
  provider: string
  gemini: {
    apiKey: string
    model: string
    embeddingModel: string
    thinkingLevel: ThinkingLevel
  }
}

type EnvSource = Record<string, string | undefined>

const env = (name: string, source: EnvSource) => source[name]?.trim() ?? ''

export function readAiConfig(source: EnvSource = process.env): AiConfig {
  const thinking = env('GEMINI_THINKING_LEVEL', source).toLowerCase() as ThinkingLevel
  return {
    provider: env('AI_PROVIDER', source).toLowerCase() || DEFAULTS.provider,
    gemini: {
      apiKey: env('GEMINI_API_KEY', source),
      model: env('GEMINI_MODEL', source) || DEFAULTS.geminiModel,
      embeddingModel: env('GEMINI_EMBEDDING_MODEL', source) || DEFAULTS.geminiEmbeddingModel,
      thinkingLevel: THINKING_LEVELS.includes(thinking) ? thinking : DEFAULTS.geminiThinkingLevel,
    },
  }
}

/** True when the configured provider has what it needs (used by GET /api/v1/chat/status). */
export function isAiConfigured(config: AiConfig = readAiConfig()): boolean {
  if (config.provider === 'gemini') return Boolean(config.gemini.apiKey)
  return false
}
