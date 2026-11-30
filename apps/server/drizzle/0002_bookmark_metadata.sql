ALTER TABLE "bookmarks" ADD COLUMN "title_edited" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "bookmarks" ADD COLUMN "description_edited" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "bookmarks" ADD COLUMN "favicon_url" text;--> statement-breakpoint
ALTER TABLE "bookmarks" ADD COLUMN "image_url" text;--> statement-breakpoint
ALTER TABLE "bookmarks" ADD COLUMN "metadata_status" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "bookmarks" ADD COLUMN "metadata_fetched_at" timestamp with time zone;
-- Bookmarks saved before the page fetch: what a person entered stays (a title may have been typed,
-- a description was), the fetch only fills the gaps (icon, image, description).
--> statement-breakpoint
UPDATE "bookmarks" SET "title_edited" = true, "description_edited" = ("description" IS NOT NULL);
