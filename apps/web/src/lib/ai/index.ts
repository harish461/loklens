/**
 * Shared AI provider layer (server-only). Used by the AI news chat (docs/api-contract.md §10) and meant to be reused
 * by the AI News Studio (docs/ai-news-studio-plan.md), which would add its own providers here.
 */
export * from './types'
export { EMBEDDING_DIMENSIONS, isAiConfigured, readAiConfig, type AiConfig, type ThinkingLevel } from './config'
export { withRetry, type RetryOptions } from './retry'
export { getChatProvider, getEmbeddingProvider } from './registry'
