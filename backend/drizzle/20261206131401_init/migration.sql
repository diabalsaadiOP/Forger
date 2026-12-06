CREATE TABLE "conversations" (
	"id" text PRIMARY KEY,
	"team_id" text NOT NULL,
	"project_id" text NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" text PRIMARY KEY,
	"team_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"role" text NOT NULL,
	"text" text NOT NULL,
	"speaker" text,
	"tool_calls" jsonb,
	"sources" jsonb,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"team_id" text,
	"id" text,
	"name" text NOT NULL,
	"repo_url" text NOT NULL,
	"persona_id" text NOT NULL,
	CONSTRAINT "projects_pkey" PRIMARY KEY("team_id","id")
);
--> statement-breakpoint
CREATE TABLE "run_counters" (
	"team_id" text PRIMARY KEY,
	"last" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"team_id" text,
	"id" text,
	"project_id" text NOT NULL,
	"request" text NOT NULL,
	"status" text NOT NULL,
	"stage" text NOT NULL,
	"branch" text NOT NULL,
	"persona_name" text NOT NULL,
	"started_by" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"stages" jsonb NOT NULL,
	"notice" text,
	"plan" jsonb,
	"result" jsonb,
	CONSTRAINT "runs_pkey" PRIMARY KEY("team_id","id")
);
--> statement-breakpoint
CREATE TABLE "settings_items" (
	"id" text PRIMARY KEY,
	"team_id" text NOT NULL,
	"project_id" text,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"detail" text,
	"enabled" boolean,
	"config" jsonb DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "settings_items_scope_name_uq" UNIQUE NULLS NOT DISTINCT("team_id","kind","name","project_id")
);
--> statement-breakpoint
CREATE INDEX "conversations_team_project_idx" ON "conversations" ("team_id","project_id","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "messages_conversation_position_idx" ON "messages" ("conversation_id","position");--> statement-breakpoint
CREATE INDEX "settings_items_team_kind_idx" ON "settings_items" ("team_id","kind");--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_conversations_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE;