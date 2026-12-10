ALTER TABLE "gradebook_heads" ADD COLUMN IF NOT EXISTS "class_rank_consent_key" text;--> statement-breakpoint
ALTER TABLE "gradebook_heads" ADD COLUMN IF NOT EXISTS "class_rank_scores" jsonb;