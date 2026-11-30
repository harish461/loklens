import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * AI chat Phase 3: the `articleEmbed` and `articleEmbedBackfill` job types (src/jobs/aiEmbed.ts).
 *
 * dev.loklensnews.com and production deploy together and share one database, and Payload exits the process when a
 * migration fails. So: an advisory lock serialises the two sites, and `ADD VALUE IF NOT EXISTS` makes the second
 * run a no-op (edited by hand; Payload generated plain ADD VALUE).
 */
export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('loklens:migration:20261130_091026_ai_embed_jobs'))`)
  await db.execute(sql`
  ALTER TYPE "public"."enum_payload_jobs_log_task_slug" ADD VALUE IF NOT EXISTS 'articleEmbed' BEFORE 'schedulePublish';
  ALTER TYPE "public"."enum_payload_jobs_log_task_slug" ADD VALUE IF NOT EXISTS 'articleEmbedBackfill' BEFORE 'schedulePublish';
  ALTER TYPE "public"."enum_payload_jobs_task_slug" ADD VALUE IF NOT EXISTS 'articleEmbed' BEFORE 'schedulePublish';
  ALTER TYPE "public"."enum_payload_jobs_task_slug" ADD VALUE IF NOT EXISTS 'articleEmbedBackfill' BEFORE 'schedulePublish';`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  // Rows with the removed slugs would make the type change fail (added by hand, as in footage_retention_task).
  await db.execute(sql`
  DELETE FROM "payload_jobs_log" WHERE "task_slug" IN ('articleEmbed', 'articleEmbedBackfill');
  DELETE FROM "payload_jobs" WHERE "task_slug" IN ('articleEmbed', 'articleEmbedBackfill');`)
  await db.execute(sql`
   ALTER TABLE "payload_jobs_log" ALTER COLUMN "task_slug" SET DATA TYPE text;
  DROP TYPE "public"."enum_payload_jobs_log_task_slug";
  CREATE TYPE "public"."enum_payload_jobs_log_task_slug" AS ENUM('inline', 'expireBreaking', 'pushArticlePublish', 'pushSend', 'pushReceipts', 'footageRetention', 'youtubePublish', 'schedulePublish');
  ALTER TABLE "payload_jobs_log" ALTER COLUMN "task_slug" SET DATA TYPE "public"."enum_payload_jobs_log_task_slug" USING "task_slug"::"public"."enum_payload_jobs_log_task_slug";
  ALTER TABLE "payload_jobs" ALTER COLUMN "task_slug" SET DATA TYPE text;
  DROP TYPE "public"."enum_payload_jobs_task_slug";
  CREATE TYPE "public"."enum_payload_jobs_task_slug" AS ENUM('inline', 'expireBreaking', 'pushArticlePublish', 'pushSend', 'pushReceipts', 'footageRetention', 'youtubePublish', 'schedulePublish');
  ALTER TABLE "payload_jobs" ALTER COLUMN "task_slug" SET DATA TYPE "public"."enum_payload_jobs_task_slug" USING "task_slug"::"public"."enum_payload_jobs_task_slug";`)
}
