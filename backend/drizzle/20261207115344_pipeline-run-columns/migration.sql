ALTER TABLE "runs" ADD COLUMN "models" jsonb;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "artifacts" jsonb;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;