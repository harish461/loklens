/**
 * Picks the configured provider (AI_PROVIDER, default "gemini"). Callers depend on ChatProvider / EmbeddingProvider
 * only, so adding another provider is one `case` here plus its file in providers/.
 */
import { readAiConfig, type AiConfig } from './config'
import { GeminiProvider } from './providers/gemini'
import { AiError, type ChatProvider, type EmbeddingProvider } from './types'

let cached: { key: string; provider: GeminiProvider } | null = null

function gemini(config: AiConfig): GeminiProvider {
  const g = config.gemini
  // Rebuild only when the configuration changes (key rotation, model switch), otherwise reuse the client.
  const key = [g.apiKey, g.model, g.embeddingModel, g.thinkingLevel].join('\u0000')
  if (!cached || cached.key !== key) {
    cached = { key, provider: new GeminiProvider({ apiKey: g.apiKey, model: g.model, embeddingModel: g.embeddingModel, thinkingLevel: g.thinkingLevel }) }
  }
  return cached.provider
}

export function getChatProvider(config: AiConfig = readAiConfig()): ChatProvider {
  if (config.provider === 'gemini') return gemini(config)
  throw new AiError('config', `Unknown AI_PROVIDER "${config.provider.slice(0, 40)}".`)
}

export function getEmbeddingProvider(config: AiConfig = readAiConfig()): EmbeddingProvider {
  if (config.provider === 'gemini') return gemini(config)
  throw new AiError('config', `Unknown AI_PROVIDER "${config.provider.slice(0, 40)}".`)
}

/** Tests only. */
export function resetProviderCache(): void {
  cached = null
}
