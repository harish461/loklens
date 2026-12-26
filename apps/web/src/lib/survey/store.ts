/**
 * Database side of the survey (server only). The three tables are created by hand in the migration and are not
 * Payload collections, so Payload has no endpoint that could return an answer (docs/election-survey/00-*.md).
 *
 * An answer row holds a random ID, the answers and the date (no time). Nothing links it to the guard that stops the
 * same browser from answering twice, or to the address-based limit.
 */
import { createHmac, randomUUID } from 'node:crypto'

import { sql } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'

import { SURVEY_SLUG, SURVEY_VERSION } from './questions'
import { buildResults, toSurveySettings, type CountRow, type SurveyAnswers, type SurveyResults, type SurveySettings } from './rules'

/** Always read fresh: closing the survey must take effect at once. */
export async function getSurveySettings(payload: Payload): Promise<SurveySettings> {
  const doc = await payload.findGlobal({ slug: 'survey-settings', depth: 0, overrideAccess: true })
  return toSurveySettings(doc as unknown as Record<string, unknown>)
}

/** Keyed hash; the key is derived from PAYLOAD_SECRET, so a copy of the table alone reveals nothing. */
export function surveyHash(purpose: 'guard' | 'rate', value: string, secret = process.env.PAYLOAD_SECRET): string {
  if (!secret) throw new Error('PAYLOAD_SECRET is not set.')
  const key = createHmac('sha256', secret).update(`loklens-survey:${purpose}:v1`).digest()
  return createHmac('sha256', key).update(value).digest('hex')
}

export const LIMITS = {
  /** Generous on purpose: many people on one mobile network share an address. */
  perAddressPerHour: 60,
  /** Protects the small database connection pool the whole news site depends on. */
  allPerMinute: 300,
} as const

/** Counts this attempt. False when a limit is reached. `address` is hashed with a key that changes every day. */
export async function withinLimits(payload: Payload, address: string | null, now = new Date()): Promise<boolean> {
  const day = now.toISOString().slice(0, 10)
  const allKey = `${SURVEY_SLUG}:all`
  const addressKey = address ? surveyHash('rate', `${day}:${SURVEY_SLUG}:${address}`) : null
  const res = (await payload.db.drizzle.execute(sql`
    INSERT INTO "survey_rate_limits" ("key", "window_start", "count") VALUES
      (${allKey}, date_trunc('minute', now()), 1)
      ${addressKey ? sql`, (${addressKey}, date_trunc('hour', now()), 1)` : sql``}
    ON CONFLICT ("key", "window_start") DO UPDATE SET "count" = "survey_rate_limits"."count" + 1
    RETURNING "key", "count"`)) as unknown as { rows: { key: string; count: number }[] }
  const get = (key: string | null) => Number(res.rows.find((r) => r.key === key)?.count ?? 0)
  return get(allKey) <= LIMITS.allPerMinute && get(addressKey) <= LIMITS.perAddressPerHour
}

/** Saves one answer. False when this browser (or this same form) has already been counted. One atomic statement. */
export async function saveResponse(payload: Payload, token: string, answers: SurveyAnswers): Promise<boolean> {
  const res = (await payload.db.drizzle.execute(sql`
    WITH guard AS (
      INSERT INTO "survey_submission_guards" ("survey", "token_hash") VALUES (${SURVEY_SLUG}, ${surveyHash('guard', token)})
      ON CONFLICT DO NOTHING RETURNING 1
    )
    INSERT INTO "survey_responses" ("id", "survey", "version", "answers", "submitted_on")
    SELECT ${randomUUID()}::uuid, ${SURVEY_SLUG}, ${SURVEY_VERSION}, ${JSON.stringify(answers)}::jsonb, (now() AT TIME ZONE 'Asia/Kolkata')::date
    FROM guard
    RETURNING 1`)) as unknown as { rows: unknown[] }
  return res.rows.length === 1
}

/** Totals only. There is deliberately no function that returns single answers. */
export async function getSurveyResults(payload: Payload, area: string | null): Promise<SurveyResults> {
  const res = (await payload.db.drizzle.execute(sql`
    SELECT r."answers"->>'area' AS area, a.key AS question, a.value AS option, count(*)::int AS count
    FROM "survey_responses" r, jsonb_each_text(r."answers") a
    WHERE r."survey" = ${SURVEY_SLUG} AND r."version" = ${SURVEY_VERSION}
    GROUP BY 1, 2, 3`)) as unknown as { rows: CountRow[] }
  return buildResults(res.rows.map((r) => ({ ...r, count: Number(r.count) })), area)
}

/** Deletes address-based counters after 48 hours. Called every minute by the expireBreaking job. */
export async function pruneSurveyLimits(payload: Payload): Promise<void> {
  await payload.db.drizzle.execute(sql`DELETE FROM "survey_rate_limits" WHERE "window_start" < now() - interval '47 hours'`)
}
