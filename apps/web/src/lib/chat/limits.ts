/**
 * Limits for the AI chat (api-contract §10): the admin settings, per-reader counters and the site-wide daily caps.
 *
 * Per-reader counters live in `ai_rate_limits` (one upsert per question, no connection held). Site-wide usage is
 * read from `ai-usage` (chat rows of the India day). "Day" is the India calendar day (Asia/Kolkata).
 */
import { sql } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'

export interface ChatSettings {
  enabled: boolean
  questionsPerReaderPerDay: number
  questionsPerReaderPerMinute: number
  questionsPerDay: number
  tokensPerDay: number
  similarityThreshold: number
  maxSources: number
}

export const DEFAULT_SETTINGS: ChatSettings = {
  enabled: false,
  questionsPerReaderPerDay: 20,
  questionsPerReaderPerMinute: 3,
  questionsPerDay: 1000,
  tokensPerDay: 5_000_000,
  similarityThreshold: 0.7,
  maxSources: 6,
}

const num = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)

export function toChatSettings(doc: Record<string, unknown> | null | undefined): ChatSettings {
  const d = doc ?? {}
  return {
    enabled: d.enabled === true,
    questionsPerReaderPerDay: num(d.questionsPerReaderPerDay, DEFAULT_SETTINGS.questionsPerReaderPerDay),
    questionsPerReaderPerMinute: num(d.questionsPerReaderPerMinute, DEFAULT_SETTINGS.questionsPerReaderPerMinute),
    questionsPerDay: num(d.questionsPerDay, DEFAULT_SETTINGS.questionsPerDay),
    tokensPerDay: num(d.tokensPerDay, DEFAULT_SETTINGS.tokensPerDay),
    similarityThreshold: num(d.similarityThreshold, DEFAULT_SETTINGS.similarityThreshold),
    maxSources: num(d.maxSources, DEFAULT_SETTINGS.maxSources),
  }
}

let settingsCache: { at: number; value: ChatSettings } | null = null
const SETTINGS_TTL_MS = 30_000

/** Admin settings, cached for 30 s per process (switching chat off takes effect within half a minute). */
export async function getChatSettings(payload: Payload): Promise<ChatSettings> {
  if (settingsCache && Date.now() - settingsCache.at < SETTINGS_TTL_MS) return settingsCache.value
  const doc = await payload.findGlobal({ slug: 'ai-chat-settings', depth: 0, overrideAccess: true }).catch(() => null)
  settingsCache = { at: Date.now(), value: toChatSettings(doc as Record<string, unknown> | null) }
  return settingsCache.value
}

export function resetSettingsCache(): void {
  settingsCache = null
}

export interface ReaderCounts {
  minute: number
  day: number
}

/** Counts this question (per minute and per India day) and returns the new totals. */
export async function countQuestion(payload: Payload, appUserId: number): Promise<ReaderCounts> {
  const minuteKey = `chat:u:${appUserId}:m`
  const dayKey = `chat:u:${appUserId}:d`
  const res = (await payload.db.drizzle.execute(sql`
    INSERT INTO "ai_rate_limits" ("key", "window_start", "count") VALUES
      (${minuteKey}, date_trunc('minute', now()), 1),
      (${dayKey}, (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'), 1)
    ON CONFLICT ("key", "window_start") DO UPDATE SET "count" = "ai_rate_limits"."count" + 1
    RETURNING "key", "count"`)) as unknown as { rows: { key: string; count: number }[] }
  const get = (key: string) => Number(res.rows.find((r) => r.key === key)?.count ?? 0)
  return { minute: get(minuteKey), day: get(dayKey) }
}

/** Takes back today's count for a question refused by the per-minute limit (it was never answered). */
export async function uncountDay(payload: Payload, appUserId: number): Promise<void> {
  await payload.db.drizzle.execute(sql`
    UPDATE "ai_rate_limits" SET "count" = greatest(0, "count" - 1)
    WHERE "key" = ${`chat:u:${appUserId}:d`}
      AND "window_start" = (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`)
}

/** Questions this reader has asked today (India day), without counting a new one. */
export async function questionsToday(payload: Payload, appUserId: number): Promise<number> {
  const res = (await payload.db.drizzle.execute(sql`
    SELECT "count" FROM "ai_rate_limits"
    WHERE "key" = ${`chat:u:${appUserId}:d`}
      AND "window_start" = (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`)) as unknown as {
    rows: { count: number }[]
  }
  return Number(res.rows[0]?.count ?? 0)
}

export interface SiteUsage {
  questions: number
  tokens: number
}

let siteCache: { at: number; value: SiteUsage } | null = null
const SITE_TTL_MS = 30_000

/** Chat questions and tokens across all readers today (India day). Cached for 30 s per process. */
export async function siteUsageToday(payload: Payload): Promise<SiteUsage> {
  if (siteCache && Date.now() - siteCache.at < SITE_TTL_MS) return siteCache.value
  const res = (await payload.db.drizzle.execute(sql`
    SELECT count(*)::int AS questions,
           coalesce(sum(coalesce("input_tokens", 0) + coalesce("output_tokens", 0) + coalesce("thought_tokens", 0)), 0)::bigint AS tokens
    FROM "ai_usage"
    WHERE "feature" = 'chat'
      AND "created_at" >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')`)) as unknown as {
    rows: { questions: number; tokens: number | string }[]
  }
  siteCache = { at: Date.now(), value: { questions: Number(res.rows[0]?.questions ?? 0), tokens: Number(res.rows[0]?.tokens ?? 0) } }
  return siteCache.value
}

export function resetSiteUsageCache(): void {
  siteCache = null
}

/** Deletes counter windows older than two days (leases, keyed at the epoch, are kept). */
export async function pruneRateLimits(payload: Payload): Promise<number> {
  const res = (await payload.db.drizzle.execute(sql`
    DELETE FROM "ai_rate_limits"
    WHERE "window_start" < now() - interval '2 days' AND "window_start" > to_timestamp(0)
    RETURNING 1`)) as unknown as { rows: unknown[] }
  return res.rows.length
}

/** Seconds until the next India midnight (Retry-After for the daily limit). */
export function secondsUntilIndiaMidnight(now: Date = new Date()): number {
  const ist = new Date(now.getTime() + 330 * 60_000)
  const next = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + 1) - 330 * 60_000
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000))
}
