import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "youtube_connection" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"channel_id" varchar,
  	"channel_title" varchar,
  	"channel_thumbnail" varchar,
  	"refresh_token_enc" varchar,
  	"connected_by" numeric,
  	"connected_at" timestamp(3) with time zone,
  	"pending_token_enc" varchar,
  	"pending_channels" jsonb,
  	"pending_by" numeric,
  	"pending_at" timestamp(3) with time zone,
  	"updated_at" timestamp(3) with time zone,
  	"created_at" timestamp(3) with time zone
  );
  `)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "youtube_connection" CASCADE;`)
}
