import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/**
 * AI news chat, Phase 2 (docs/api-contract.md §10, tools/chat-spike/README.md).
 *
 * Generated part (Payload): the `ai-usage` collection, the `ai-chat-settings` global and `app_users.ai_chat_consent_at`
 * (nullable, so the running app keeps working before and after).
 *
 * Hand-written part (not Payload collections, so Payload's schema diff never touches them):
 * - pgvector. Supabase keeps extensions in the `extensions` schema (Phase 0: 0.8.2 available, `postgres` may create
 *   it). If the extension already exists in another schema, that schema is used.
 * - `article_chunks`: one row per chunk of a PUBLISHED article (drafts are never written here), vector(768) with an
 *   HNSW cosine index (pgvector's HNSW supports up to 2,000 dimensions). Deleting an article deletes its chunks.
 * - `ai_rate_limits`: per-reader counters (one upsert per question).
 * - Row Level Security on every new table, with no policies: Supabase's REST roles see nothing, while Payload
 *   connects as the table owner, which RLS does not apply to (see 20261127_081621_enable_rls_public_tables).
 */

/** Double-quotes an identifier for raw SQL (it comes from pg_namespace, but quote it anyway). */
function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  // dev.loklensnews.com and production deploy from the same branch and share one database, so both may start this
  // migration at the same moment. Payload runs it in a transaction and exits the process on failure, so serialise
  // with a transaction-scoped advisory lock and skip if the other instance has already applied it.
  await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('loklens:migration:20261130_084142_ai_chat'))`)
  const applied = (await db.execute(sql`SELECT to_regclass('public.ai_usage') IS NOT NULL AS done`)) as unknown as {
    rows: { done: boolean }[]
  }
  if (applied.rows[0]?.done) {
    payload.logger.info('[ai_chat] already applied by another instance; skipping')
    return
  }

  await db.execute(sql`
   CREATE TYPE "public"."enum_ai_usage_feature" AS ENUM('chat', 'embed_query', 'embed_documents');
  CREATE TYPE "public"."enum_ai_usage_outcome" AS ENUM('ok', 'not_found', 'blocked', 'rate_limited', 'error', 'aborted');
  CREATE TABLE "ai_usage" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"feature" "enum_ai_usage_feature" NOT NULL,
  	"outcome" "enum_ai_usage_outcome" NOT NULL,
  	"provider" varchar NOT NULL,
  	"model" varchar NOT NULL,
  	"error_code" varchar,
  	"input_tokens" numeric DEFAULT 0,
  	"output_tokens" numeric DEFAULT 0,
  	"thought_tokens" numeric DEFAULT 0,
  	"latency_ms" numeric,
  	"source_count" numeric,
  	"app_user_id" integer,
  	"article_id" integer,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "ai_chat_settings" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"enabled" boolean DEFAULT false,
  	"questions_per_reader_per_day" numeric DEFAULT 20 NOT NULL,
  	"questions_per_reader_per_minute" numeric DEFAULT 3 NOT NULL,
  	"questions_per_day" numeric DEFAULT 1000 NOT NULL,
  	"tokens_per_day" numeric DEFAULT 5000000 NOT NULL,
  	"similarity_threshold" numeric DEFAULT 0.7 NOT NULL,
  	"max_sources" numeric DEFAULT 6 NOT NULL,
  	"updated_at" timestamp(3) with time zone,
  	"created_at" timestamp(3) with time zone
  );
  
  ALTER TABLE "app_users" ADD COLUMN "ai_chat_consent_at" timestamp(3) with time zone;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "ai_usage_id" integer;
  ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_app_user_id_app_users_id_fk" FOREIGN KEY ("app_user_id") REFERENCES "public"."app_users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "ai_usage_feature_idx" ON "ai_usage" USING btree ("feature");
  CREATE INDEX "ai_usage_outcome_idx" ON "ai_usage" USING btree ("outcome");
  CREATE INDEX "ai_usage_app_user_idx" ON "ai_usage" USING btree ("app_user_id");
  CREATE INDEX "ai_usage_article_idx" ON "ai_usage" USING btree ("article_id");
  CREATE INDEX "ai_usage_updated_at_idx" ON "ai_usage" USING btree ("updated_at");
  CREATE INDEX "ai_usage_created_at_idx" ON "ai_usage" USING btree ("created_at");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_ai_usage_fk" FOREIGN KEY ("ai_usage_id") REFERENCES "public"."ai_usage"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_ai_usage_id_idx" ON "payload_locked_documents_rels" USING btree ("ai_usage_id");
  ALTER TABLE "ai_usage" ENABLE ROW LEVEL SECURITY;
  ALTER TABLE "ai_chat_settings" ENABLE ROW LEVEL SECURITY;`)

  // pgvector: create it once, then use whichever schema it lives in.
  await db.execute(sql`CREATE SCHEMA IF NOT EXISTS extensions`)
  await db.execute(sql`CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions`)
  const found = (await db.execute(sql`
    SELECT n.nspname AS schema, e.extversion AS version
    FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'vector'`)) as unknown as { rows: { schema: string; version: string }[] }
  const ext = found.rows[0]
  if (!ext) throw new Error('[ai_chat] pgvector could not be enabled')
  const vectorType = sql.raw(`${quoteIdent(ext.schema)}.vector(768)`)
  const cosineOps = sql.raw(`${quoteIdent(ext.schema)}.vector_cosine_ops`)
  payload.logger.info(`[ai_chat] pgvector ${ext.version} in schema ${ext.schema}`)

  await db.execute(sql`
  CREATE TABLE "article_chunks" (
  	"id" bigserial PRIMARY KEY NOT NULL,
  	"article_id" integer NOT NULL REFERENCES "public"."articles"("id") ON DELETE CASCADE,
  	"chunk_index" smallint NOT NULL CHECK ("chunk_index" >= 0),
  	"content" text NOT NULL,
  	"source_hash" varchar(64) NOT NULL,
  	"embedding" ${vectorType} NOT NULL,
  	"embed_model" varchar(100) NOT NULL,
  	"category_id" integer REFERENCES "public"."categories"("id") ON DELETE SET NULL,
  	"published_at" timestamp(3) with time zone,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	CONSTRAINT "article_chunks_article_chunk_unique" UNIQUE ("article_id", "chunk_index")
  );
  CREATE INDEX "article_chunks_embedding_hnsw_idx" ON "article_chunks" USING hnsw ("embedding" ${cosineOps});
  CREATE INDEX "article_chunks_published_at_idx" ON "article_chunks" USING btree ("published_at");
  ALTER TABLE "article_chunks" ENABLE ROW LEVEL SECURITY;

  CREATE TABLE "ai_rate_limits" (
  	"key" varchar(120) NOT NULL,
  	"window_start" timestamp(3) with time zone NOT NULL,
  	"count" integer DEFAULT 0 NOT NULL,
  	CONSTRAINT "ai_rate_limits_pkey" PRIMARY KEY ("key", "window_start")
  );
  CREATE INDEX "ai_rate_limits_window_start_idx" ON "ai_rate_limits" USING btree ("window_start");
  ALTER TABLE "ai_rate_limits" ENABLE ROW LEVEL SECURITY;`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  // The vector extension stays installed: dropping it is not needed to roll back, and other features may use it.
  // Order fixed by hand: Payload's generated version dropped ai_usage (CASCADE removes the foreign key) before
  // dropping that same constraint, which failed. Everything is IF EXISTS so a partial state can still roll back.
  await db.execute(sql`
  DROP TABLE IF EXISTS "article_chunks";
  DROP TABLE IF EXISTS "ai_rate_limits";
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_ai_usage_fk";
  DROP INDEX IF EXISTS "payload_locked_documents_rels_ai_usage_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN IF EXISTS "ai_usage_id";
  DROP TABLE IF EXISTS "ai_usage" CASCADE;
  DROP TABLE IF EXISTS "ai_chat_settings" CASCADE;
  ALTER TABLE "app_users" DROP COLUMN IF EXISTS "ai_chat_consent_at";
  DROP TYPE IF EXISTS "public"."enum_ai_usage_feature";
  DROP TYPE IF EXISTS "public"."enum_ai_usage_outcome";`)
}
