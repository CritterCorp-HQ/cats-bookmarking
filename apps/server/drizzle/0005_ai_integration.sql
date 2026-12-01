CREATE TABLE "ai_dismissals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"bookmark_id" uuid,
	"category_id" uuid,
	"new_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_integrations" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"base_url" text NOT NULL,
	"api_key" text,
	"model" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"tags" boolean DEFAULT true NOT NULL,
	"categories" boolean DEFAULT true NOT NULL,
	"description" boolean DEFAULT true NOT NULL,
	"auto" boolean DEFAULT true NOT NULL,
	"allow_new_tags" boolean DEFAULT true NOT NULL,
	"description_language" text,
	"hints" text,
	"last_error" text,
	"last_error_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_suggestions" (
	"bookmark_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"category_id" uuid,
	"new_name" text,
	"new_parent_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bookmarks" ADD COLUMN "description_source" text DEFAULT 'page' NOT NULL;--> statement-breakpoint
ALTER TABLE "bookmarks" ADD COLUMN "ai_status" text;--> statement-breakpoint
ALTER TABLE "bookmarks" ADD COLUMN "ai_trigger" text;--> statement-breakpoint
ALTER TABLE "bookmarks" ADD COLUMN "ai_error" text;--> statement-breakpoint
ALTER TABLE "bookmarks" ADD COLUMN "ai_ran_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ai_dismissals" ADD CONSTRAINT "ai_dismissals_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_dismissals" ADD CONSTRAINT "ai_dismissals_bookmark_id_bookmarks_id_fk" FOREIGN KEY ("bookmark_id") REFERENCES "public"."bookmarks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_dismissals" ADD CONSTRAINT "ai_dismissals_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_integrations" ADD CONSTRAINT "ai_integrations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_bookmark_id_bookmarks_id_fk" FOREIGN KEY ("bookmark_id") REFERENCES "public"."bookmarks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_new_parent_id_categories_id_fk" FOREIGN KEY ("new_parent_id") REFERENCES "public"."categories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_dismissals_move_key" ON "ai_dismissals" USING btree ("bookmark_id","category_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_dismissals_name_key" ON "ai_dismissals" USING btree ("workspace_id",lower("new_name"));--> statement-breakpoint
CREATE INDEX "ai_suggestions_workspace_id_index" ON "ai_suggestions" USING btree ("workspace_id");--> statement-breakpoint
UPDATE "bookmarks" SET "description_source" = 'user' WHERE "description_edited";--> statement-breakpoint
ALTER TABLE "bookmarks" DROP COLUMN "description_edited";
