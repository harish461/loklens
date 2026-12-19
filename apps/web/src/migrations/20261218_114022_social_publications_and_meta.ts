import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "public"."enum_social_publications_platform" AS ENUM('facebook', 'instagram');
  CREATE TYPE "public"."enum_social_publications_post_type" AS ENUM('video', 'reel');
  CREATE TYPE "public"."enum_social_publications_status" AS ENUM('pending', 'uploading', 'processing', 'published', 'failed');
  CREATE TABLE "social_publications" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"group_id" varchar NOT NULL,
  	"platform" "enum_social_publications_platform" NOT NULL,
  	"requested_by_id" integer NOT NULL,
  	"footage_id" integer NOT NULL,
  	"thumbnail_id" integer,
  	"title" varchar NOT NULL,
  	"description" varchar,
  	"post_type" "enum_social_publications_post_type" NOT NULL,
  	"status" "enum_social_publications_status" DEFAULT 'pending' NOT NULL,
  	"retryable" boolean DEFAULT false,
  	"attempts" numeric DEFAULT 0,
  	"last_error" varchar,
  	"external_id" varchar,
  	"url" varchar,
  	"account_name" varchar,
  	"published_at" timestamp(3) with time zone,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  CREATE TABLE "social_publications_texts" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"path" varchar NOT NULL,
  	"text" varchar
  );
  
  CREATE TABLE "meta_connection" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"page_id" varchar,
  	"page_name" varchar,
  	"page_token_enc" varchar,
  	"ig_user_id" varchar,
  	"ig_username" varchar,
  	"connected_by" numeric,
  	"connected_at" timestamp(3) with time zone,
  	"updated_at" timestamp(3) with time zone,
  	"created_at" timestamp(3) with time zone
  );
  
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "social_publications_id" integer;
  ALTER TABLE "social_publications" ADD CONSTRAINT "social_publications_requested_by_id_users_id_fk" FOREIGN KEY ("requested_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "social_publications" ADD CONSTRAINT "social_publications_footage_id_footage_id_fk" FOREIGN KEY ("footage_id") REFERENCES "public"."footage"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "social_publications" ADD CONSTRAINT "social_publications_thumbnail_id_media_id_fk" FOREIGN KEY ("thumbnail_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "social_publications_texts" ADD CONSTRAINT "social_publications_texts_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."social_publications"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "social_publications_group_id_idx" ON "social_publications" USING btree ("group_id");
  CREATE INDEX "social_publications_platform_idx" ON "social_publications" USING btree ("platform");
  CREATE INDEX "social_publications_requested_by_idx" ON "social_publications" USING btree ("requested_by_id");
  CREATE INDEX "social_publications_footage_idx" ON "social_publications" USING btree ("footage_id");
  CREATE INDEX "social_publications_thumbnail_idx" ON "social_publications" USING btree ("thumbnail_id");
  CREATE INDEX "social_publications_status_idx" ON "social_publications" USING btree ("status");
  CREATE INDEX "social_publications_updated_at_idx" ON "social_publications" USING btree ("updated_at");
  CREATE INDEX "social_publications_created_at_idx" ON "social_publications" USING btree ("created_at");
  CREATE INDEX "social_publications_texts_order_parent" ON "social_publications_texts" USING btree ("order","parent_id");
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_social_publications_fk" FOREIGN KEY ("social_publications_id") REFERENCES "public"."social_publications"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "payload_locked_documents_rels_social_publications_id_idx" ON "payload_locked_documents_rels" USING btree ("social_publications_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "social_publications" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "social_publications_texts" DISABLE ROW LEVEL SECURITY;
  ALTER TABLE "meta_connection" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "social_publications" CASCADE;
  DROP TABLE "social_publications_texts" CASCADE;
  DROP TABLE "meta_connection" CASCADE;
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_social_publications_fk";
  
  DROP INDEX "payload_locked_documents_rels_social_publications_id_idx";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "social_publications_id";
  DROP TYPE "public"."enum_social_publications_platform";
  DROP TYPE "public"."enum_social_publications_post_type";
  DROP TYPE "public"."enum_social_publications_status";`)
}
