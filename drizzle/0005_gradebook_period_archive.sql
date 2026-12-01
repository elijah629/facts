CREATE TABLE IF NOT EXISTS "gradebook_periods" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"stream_id" uuid NOT NULL,
	"year_start" integer NOT NULL,
	"year_end" integer NOT NULL,
	"term" text NOT NULL,
	"latest_revision_id" uuid NOT NULL,
	"latest_sequence" integer NOT NULL,
	"latest_state_hash" text NOT NULL,
	"latest_observed_at" timestamp with time zone NOT NULL,
	"latest_state" jsonb NOT NULL,
	"closing_revision_id" uuid,
	"closing_sequence" integer,
	"closed_at" timestamp with time zone,
	"closing_state" jsonb,
	CONSTRAINT "gradebook_periods_stream_id_gradebook_streams_id_fk" FOREIGN KEY ("stream_id") REFERENCES "public"."gradebook_streams"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "gradebook_periods_latest_revision_id_gradebook_revisions_id_fk" FOREIGN KEY ("latest_revision_id") REFERENCES "public"."gradebook_revisions"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "gradebook_periods_closing_revision_id_gradebook_revisions_id_fk" FOREIGN KEY ("closing_revision_id") REFERENCES "public"."gradebook_revisions"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "gradebook_period_revisions" (
	"revision_id" uuid PRIMARY KEY NOT NULL,
	"period_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"state_hash" text NOT NULL,
	"reverse_delta" "bytea",
	CONSTRAINT "gradebook_period_revisions_revision_id_gradebook_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."gradebook_revisions"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "gradebook_period_revisions_period_id_gradebook_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."gradebook_periods"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "gradebook_period_checkpoints" (
	"stream_id" uuid PRIMARY KEY NOT NULL,
	"through_sequence" integer NOT NULL,
	CONSTRAINT "gradebook_period_checkpoints_stream_id_gradebook_streams_id_fk" FOREIGN KEY ("stream_id") REFERENCES "public"."gradebook_streams"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "gradebook_period_revisions_period_sequence_uidx" ON "gradebook_period_revisions" USING btree ("period_id","sequence");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "gradebook_periods_stream_year_term_uidx" ON "gradebook_periods" USING btree ("stream_id","year_start","year_end","term");
