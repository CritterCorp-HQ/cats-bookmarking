/**
 * `/api/workspaces/:workspaceId/bookmarks` (docs/domain/bookmarks.md).
 *
 * Roles: any member reads, editors and owners add, change and delete. Duplicates are allowed and
 * flagged in the list (ADR 0103).
 */

import {
  fallbackBookmarkTitle,
  MAX_BOOKMARK_DESCRIPTION_LENGTH,
  MAX_BOOKMARK_NOTE_LENGTH,
  MAX_BOOKMARK_TITLE_LENGTH,
  MAX_BOOKMARK_URL_LENGTH,
  normalizeBookmarkUrl,
  optionalText,
  parseBookmarkUrl,
} from "@cats-bookmarking/core";
import { and, desc, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { authMiddleware, SessionEnv } from "../auth/middleware.ts";
import type { Database } from "../db/client.ts";
import { bookmarks, users } from "../db/schema.ts";
import { jsonBody } from "../lib/validate.ts";
import type { MetadataService } from "./metadata-service.ts";

const url = z
  .string()
  .max(MAX_BOOKMARK_URL_LENGTH)
  .transform((value, ctx) => {
    const parsed = parseBookmarkUrl(value);
    if (!parsed) {
      ctx.addIssue({ code: "custom", message: "not a valid http(s) URL" });
      return z.NEVER;
    }
    // A string, not the URL: the web client's request type is built from this schema's output.
    return parsed.href;
  });
const title = z
  .string()
  .max(MAX_BOOKMARK_TITLE_LENGTH)
  .transform((value) => optionalText(value, MAX_BOOKMARK_TITLE_LENGTH));
const description = z
  .string()
  .max(MAX_BOOKMARK_DESCRIPTION_LENGTH)
  .transform((value) => optionalText(value, MAX_BOOKMARK_DESCRIPTION_LENGTH));
const note = z
  .string()
  .max(MAX_BOOKMARK_NOTE_LENGTH)
  .transform((value) => optionalText(value, MAX_BOOKMARK_NOTE_LENGTH));

const createBookmark = z.object({
  url,
  title: title.optional(),
  description: description.optional(),
  note: note.optional(),
});
// `title` can't be cleared: an empty one falls back to the address, as when saving.
const updateBookmark = z.object({
  url: url.optional(),
  title: title.optional(),
  description: description
    .nullish()
    .transform((v) => v ?? null)
    .optional(),
  note: note
    .nullish()
    .transform((v) => v ?? null)
    .optional(),
});

export function bookmarkRoutes({
  db,
  metadata,
  mw: { requireSession, requireWorkspaceRole },
}: {
  db: Database;
  metadata: MetadataService;
  mw: ReturnType<typeof authMiddleware>;
}) {
  const columns = {
    id: bookmarks.id,
    url: bookmarks.url,
    title: bookmarks.title,
    description: bookmarks.description,
    note: bookmarks.note,
    faviconUrl: bookmarks.faviconUrl,
    imageUrl: bookmarks.imageUrl,
    metadataStatus: bookmarks.metadataStatus,
    createdBy: bookmarks.createdBy,
    createdByName: users.name,
    createdAt: bookmarks.createdAt,
    updatedAt: bookmarks.updatedAt,
    // Counted over the workspace's rows only (the where clause comes first).
    duplicate: sql<boolean>`(count(*) over (partition by ${bookmarks.normalizedUrl})) > 1`,
  };
  const select = () =>
    db.select(columns).from(bookmarks).leftJoin(users, eq(users.id, bookmarks.createdBy));

  const isId = (value: string) => /^[0-9a-f-]{36}$/i.test(value);
  const notFound = { error: "not_found" as const };

  async function load(workspaceId: string, bookmarkId: string) {
    const [row] = await select().where(
      and(eq(bookmarks.workspaceId, workspaceId), eq(bookmarks.id, bookmarkId)),
    );
    return row;
  }

  return (
    new Hono<SessionEnv>()
      .use("*", requireSession)
      .get("/:workspaceId/bookmarks", requireWorkspaceRole("viewer"), async (c) => {
        const rows = await select()
          .where(eq(bookmarks.workspaceId, c.get("workspace").id))
          .orderBy(desc(bookmarks.createdAt), desc(bookmarks.id));
        return c.json(rows);
      })
      .post(
        "/:workspaceId/bookmarks",
        requireWorkspaceRole("editor"),
        jsonBody(createBookmark),
        async (c) => {
          const input = c.req.valid("json");
          const parsedUrl = new URL(input.url);
          const [created] = await db
            .insert(bookmarks)
            .values({
              workspaceId: c.get("workspace").id,
              url: input.url,
              normalizedUrl: normalizeBookmarkUrl(parsedUrl),
              title: input.title ?? fallbackBookmarkTitle(parsedUrl),
              description: input.description ?? null,
              note: input.note ?? null,
              // What was typed in is never replaced by what the page says (ADR 0104).
              titleEdited: input.title !== undefined && input.title !== null,
              descriptionEdited: input.description !== undefined && input.description !== null,
              createdBy: c.get("user").id,
            })
            .returning({ id: bookmarks.id });
          if (!created) throw new Error("bookmark insert returned no row");
          metadata.schedule(c.get("workspace").id, created.id);
          const row = await load(c.get("workspace").id, created.id);
          return c.json(row, 201);
        },
      )
      .patch(
        "/:workspaceId/bookmarks/:bookmarkId",
        requireWorkspaceRole("editor"),
        jsonBody(updateBookmark),
        async (c) => {
          const workspaceId = c.get("workspace").id;
          const bookmarkId = c.req.param("bookmarkId");
          if (!isId(bookmarkId)) return c.json(notFound, 404);
          const input = c.req.valid("json");
          const current = await load(workspaceId, bookmarkId);
          if (!current) return c.json(notFound, 404);
          const [flags] = await db
            .select({ title: bookmarks.titleEdited, description: bookmarks.descriptionEdited })
            .from(bookmarks)
            .where(eq(bookmarks.id, bookmarkId));
          const urlChanged = input.url !== undefined && input.url !== current.url;
          // Only a value that differs from what is shown counts as an edit: the edit dialog sends
          // every field, also the ones the person did not touch.
          const titleEdited = !!input.title && input.title !== current.title;
          const descriptionEdited =
            input.description !== undefined && input.description !== current.description;
          const [updated] = await db
            .update(bookmarks)
            .set({
              ...(input.url && {
                url: input.url,
                normalizedUrl: normalizeBookmarkUrl(new URL(input.url)),
              }),
              ...(input.title && { title: input.title }),
              ...(input.description !== undefined && { description: input.description }),
              ...(input.note !== undefined && { note: input.note }),
              ...(titleEdited && { titleEdited: true }),
              ...(descriptionEdited && { descriptionEdited: true }),
              // Another page: what was read from the old one goes, the new one is fetched.
              ...(urlChanged && {
                faviconUrl: null,
                imageUrl: null,
                metadataStatus: "pending" as const,
                metadataFetchedAt: null,
                ...(!titleEdited &&
                  !flags?.title && { title: fallbackBookmarkTitle(new URL(input.url ?? "")) }),
                ...(!descriptionEdited && !flags?.description && { description: null }),
              }),
            })
            .where(and(eq(bookmarks.workspaceId, workspaceId), eq(bookmarks.id, bookmarkId)))
            .returning({ id: bookmarks.id });
          if (!updated) return c.json(notFound, 404);
          if (urlChanged) metadata.schedule(workspaceId, bookmarkId);
          return c.json(await load(workspaceId, bookmarkId));
        },
      )
      // Reads the page again; title and description a person edited are kept.
      .post(
        "/:workspaceId/bookmarks/:bookmarkId/refresh",
        requireWorkspaceRole("editor"),
        async (c) => {
          const workspaceId = c.get("workspace").id;
          const bookmarkId = c.req.param("bookmarkId");
          if (!isId(bookmarkId)) return c.json(notFound, 404);
          const [updated] = await db
            .update(bookmarks)
            .set({ metadataStatus: "pending", metadataFetchedAt: null })
            .where(and(eq(bookmarks.workspaceId, workspaceId), eq(bookmarks.id, bookmarkId)))
            .returning({ id: bookmarks.id });
          if (!updated) return c.json(notFound, 404);
          metadata.schedule(workspaceId, bookmarkId);
          return c.json(await load(workspaceId, bookmarkId), 202);
        },
      )
      .delete("/:workspaceId/bookmarks/:bookmarkId", requireWorkspaceRole("editor"), async (c) => {
        const bookmarkId = c.req.param("bookmarkId");
        if (!isId(bookmarkId)) return c.json(notFound, 404);
        const deleted = await db
          .delete(bookmarks)
          .where(
            and(eq(bookmarks.workspaceId, c.get("workspace").id), eq(bookmarks.id, bookmarkId)),
          )
          .returning({ id: bookmarks.id });
        if (deleted.length === 0) return c.json(notFound, 404);
        return c.body(null, 204);
      })
  );
}
