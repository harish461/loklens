import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * Almora election survey (docs/api-contract.md §11). Only adds tables; no existing data is read or changed.
 *
 * Written by hand. Payload's generated version also contained the AI chat tables again, because the snapshot of
 * 20261218 was taken before that branch was merged; the .json next to this file is complete, so later migrations
 * are generated correctly.
 *
 * - `survey_settings`: Payload global (switch, closing time, sponsor).
 * - `survey_responses`, `survey_submission_guards`, `survey_rate_limits`: NOT Payload collections, so no API can
 *   return an answer. There is no reference between a guard and a response, and a response stores only the date.
 * - Row Level Security without policies on every new table: Supabase's REST roles see nothing.
 * - The same protection for four tables of 20261218 that were created without it.
 */
export async function up({ db, payload }: MigrateUpArgs): Promise<void> {
  // dev.loklensnews.com and the live site share one database and may start this at the same moment: take turns, and
  // skip when the other site has already done it.
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('loklens:migration:election_survey'))`)
  const applied = (await db.execute(sql`SELECT to_regclass('public.survey_settings') IS NOT NULL AS done`)) as unknown as {
    rows: { done: boolean }[]
  }
  if (applied.rows[0]?.done) {
    payload.logger.info('[survey] already applied by the other site; skipping')
    return
  }

  await db.execute(sql`
  CREATE TYPE "public"."enum_survey_settings_status" AS ENUM('closed', 'open');
  CREATE TABLE "survey_settings" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"status" "enum_survey_settings_status" DEFAULT 'closed' NOT NULL,
  	"closes_at" timestamp(3) with time zone,
  	"sponsor" varchar,
  	"updated_at" timestamp(3) with time zone,
  	"created_at" timestamp(3) with time zone
  );
  ALTER TABLE "survey_settings" ENABLE ROW LEVEL SECURITY;

  CREATE TABLE "survey_responses" (
  	"id" uuid PRIMARY KEY NOT NULL,
  	"survey" varchar(40) NOT NULL,
  	"version" smallint NOT NULL,
  	"answers" jsonb NOT NULL,
  	"submitted_on" date NOT NULL
  );
  CREATE INDEX "survey_responses_survey_version_idx" ON "survey_responses" USING btree ("survey", "version");
  ALTER TABLE "survey_responses" ENABLE ROW LEVEL SECURITY;

  CREATE TABLE "survey_submission_guards" (
  	"survey" varchar(40) NOT NULL,
  	"token_hash" char(64) NOT NULL,
  	CONSTRAINT "survey_submission_guards_pkey" PRIMARY KEY ("survey", "token_hash")
  );
  ALTER TABLE "survey_submission_guards" ENABLE ROW LEVEL SECURITY;

  CREATE TABLE "survey_rate_limits" (
  	"key" varchar(80) NOT NULL,
  	"window_start" timestamp(3) with time zone NOT NULL,
  	"count" integer DEFAULT 0 NOT NULL,
  	CONSTRAINT "survey_rate_limits_pkey" PRIMARY KEY ("key", "window_start")
  );
  CREATE INDEX "survey_rate_limits_window_start_idx" ON "survey_rate_limits" USING btree ("window_start");
  ALTER TABLE "survey_rate_limits" ENABLE ROW LEVEL SECURITY;

  ALTER TABLE IF EXISTS "youtube_connection" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE IF EXISTS "meta_connection" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE IF EXISTS "social_publications" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE IF EXISTS "social_publications_texts" ENABLE ROW LEVEL SECURITY;`)
}

/**
 * Deletes every survey answer. Never run this on the live database once the survey has opened; redeploy older code
 * instead, which simply ignores these tables. Row Level Security on the four older tables stays on.
 */
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  DROP TABLE IF EXISTS "survey_responses";
  DROP TABLE IF EXISTS "survey_submission_guards";
  DROP TABLE IF EXISTS "survey_rate_limits";
  DROP TABLE IF EXISTS "survey_settings";
  DROP TYPE IF EXISTS "public"."enum_survey_settings_status";`)
}
