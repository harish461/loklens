/**
 * Picks the configured provider (AI_PROVIDER, default "gemini"). Callers depend on ChatProvider / EmbeddingProvider
 * only, so adding another provider is one `case` here plus its file in providers/.
 */
import { readAiConfig, type AiConfig } from './config'
import { createGeminiProviders } from './providers/gemini'
import { AiError, type ChatProvider, type EmbeddingProvider } from './types'

type Providers = { chat: ChatProvider; embeddings: EmbeddingProvider }
let cached: { key: string; providers: Providers } | null = null

function gemini(config: AiConfig): Providers {
  const g = config.gemini
  // Rebuild only when the configuration changes (key rotation, model switch), otherwise reuse the client.
  const key = [g.apiKey, g.model, g.embeddingModel, g.thinkingLevel].join('\u0000')
  if (!cached || cached.key !== key) {
    cached = { key, providers: createGeminiProviders({ apiKey: g.apiKey, model: g.model, embeddingModel: g.embeddingModel, thinkingLevel: g.thinkingLevel }) }
  }
  return cached.providers
}

function providers(config: AiConfig): Providers {
  if (config.provider === 'gemini') return gemini(config)
  throw new AiError('config', `Unknown AI_PROVIDER "${config.provider.slice(0, 40)}".`)
}

export function getChatProvider(config: AiConfig = readAiConfig()): ChatProvider {
  return providers(config).chat
}

export function getEmbeddingProvider(config: AiConfig = readAiConfig()): EmbeddingProvider {
  return providers(config).embeddings
}

/** Tests only. */
export function resetProviderCache(): void {
  cached = null
}
