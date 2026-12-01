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
  MAX_BULK_BOOKMARKS,
  MAX_TAG_NAME_LENGTH,
  MAX_TAGS_PER_BOOKMARK,
  normalizeBookmarkUrl,
  optionalText,
  parseBookmarkUrl,
} from "@cats-bookmarking/core";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { AiService } from "../ai/service.ts";
import type { authMiddleware, SessionEnv } from "../auth/middleware.ts";
import type { Database } from "../db/client.ts";
import { aiSuggestions, bookmarks, categories, users } from "../db/schema.ts";
import { jsonBody } from "../lib/validate.ts";
import { changeTags, removeUnusedTags, tagNamesOf } from "../organization/tags.ts";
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

const tagNames = z.array(z.string().max(MAX_TAG_NAME_LENGTH * 2)).max(MAX_TAGS_PER_BOOKMARK);
const bookmarkIds = z.array(z.uuid()).min(1).max(MAX_BULK_BOOKMARKS);

const createBookmark = z.object({
  url,
  title: title.optional(),
  description: description.optional(),
  note: note.optional(),
  categoryId: z.uuid().nullish(),
  tags: tagNames.optional(),
});
// One request, several bookmarks: move, tag or untag them (`categoryId: null` = inbox).
const bulkChange = z.object({
  ids: bookmarkIds,
  categoryId: z.uuid().nullable().optional(),
  addTags: tagNames.optional(),
  removeTags: tagNames.optional(),
});
const bulkDelete = z.object({ ids: bookmarkIds });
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
  // `null` moves to the inbox; leaving it out keeps the place. `tags` replaces all of them.
  categoryId: z.uuid().nullable().optional(),
  tags: tagNames.optional(),
});

export function bookmarkRoutes({
  db,
  metadata,
  ai,
  mw: { requireSession, requireWorkspaceRole },
}: {
  db: Database;
  metadata: MetadataService;
  ai: AiService;
  mw: ReturnType<typeof authMiddleware>;
}) {
  const columns = {
    id: bookmarks.id,
    url: bookmarks.url,
    title: bookmarks.title,
    description: bookmarks.description,
    descriptionSource: bookmarks.descriptionSource,
    note: bookmarks.note,
    faviconUrl: bookmarks.faviconUrl,
    imageUrl: bookmarks.imageUrl,
    metadataStatus: bookmarks.metadataStatus,
    aiStatus: bookmarks.aiStatus,
    aiError: bookmarks.aiError,
    createdBy: bookmarks.createdBy,
    categoryId: bookmarks.categoryId,
    tags: tagNamesOf(bookmarks.id),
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

  /** Every id must be a bookmark of the workspace (ids of other collections count as unknown). */
  async function allInWorkspace(workspaceId: string, ids: string[]) {
    const unique = [...new Set(ids)];
    const rows = await db
      .select({ id: bookmarks.id })
      .from(bookmarks)
      .where(and(eq(bookmarks.workspaceId, workspaceId), inArray(bookmarks.id, unique)));
    return rows.length === unique.length ? unique : null;
  }

  async function categoryExists(workspaceId: string, categoryId: string) {
    const [row] = await db
      .select({ id: categories.id })
      .from(categories)
      .where(and(eq(categories.workspaceId, workspaceId), eq(categories.id, categoryId)));
    return row !== undefined;
  }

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
      // Several bookmarks at once; all or nothing (an unknown id changes nothing).
      .post(
        "/:workspaceId/bookmarks/bulk",
        requireWorkspaceRole("editor"),
        jsonBody(bulkChange),
        async (c) => {
          const workspaceId = c.get("workspace").id;
          const input = c.req.valid("json");
          const ids = await allInWorkspace(workspaceId, input.ids);
          if (!ids) return c.json(notFound, 404);
          if (input.categoryId && !(await categoryExists(workspaceId, input.categoryId))) {
            return c.json(notFound, 404);
          }
          await db.transaction(async (tx) => {
            if (input.categoryId !== undefined) {
              await tx
                .update(bookmarks)
                .set({ categoryId: input.categoryId, updatedAt: new Date() })
                .where(and(eq(bookmarks.workspaceId, workspaceId), inArray(bookmarks.id, ids)));
              // Moved by hand: the AI's suggestions for these links lapse (ADR 0106).
              await tx.delete(aiSuggestions).where(inArray(aiSuggestions.bookmarkId, ids));
            }
            await changeTags(tx, workspaceId, ids, {
              add: input.addTags ?? [],
              remove: input.removeTags ?? [],
            });
          });
          return c.json({ changed: ids.length });
        },
      )
      .post(
        "/:workspaceId/bookmarks/bulk-delete",
        requireWorkspaceRole("editor"),
        jsonBody(bulkDelete),
        async (c) => {
          const workspaceId = c.get("workspace").id;
          const ids = await allInWorkspace(workspaceId, c.req.valid("json").ids);
          if (!ids) return c.json(notFound, 404);
          await db
            .delete(bookmarks)
            .where(and(eq(bookmarks.workspaceId, workspaceId), inArray(bookmarks.id, ids)));
          await removeUnusedTags(db, workspaceId);
          return c.json({ deleted: ids.length });
        },
      )
      .post(
        "/:workspaceId/bookmarks",
        requireWorkspaceRole("editor"),
        jsonBody(createBookmark),
        async (c) => {
          const input = c.req.valid("json");
          const workspaceId = c.get("workspace").id;
          if (input.categoryId && !(await categoryExists(workspaceId, input.categoryId))) {
            return c.json(notFound, 404);
          }
          const parsedUrl = new URL(input.url);
          const autoRun = await ai.autoRunValues(workspaceId);
          const created = await db.transaction(async (tx) => {
            const [row] = await tx
              .insert(bookmarks)
              .values({
                workspaceId,
                categoryId: input.categoryId ?? null,
                url: input.url,
                normalizedUrl: normalizeBookmarkUrl(parsedUrl),
                title: input.title ?? fallbackBookmarkTitle(parsedUrl),
                description: input.description ?? null,
                note: input.note ?? null,
                // What was typed in is never replaced by what the page says (ADR 0104).
                titleEdited: input.title !== undefined && input.title !== null,
                descriptionSource:
                  input.description !== undefined && input.description !== null ? "user" : "page",
                createdBy: c.get("user").id,
                ...autoRun,
              })
              .returning({ id: bookmarks.id });
            if (!row) throw new Error("bookmark insert returned no row");
            await changeTags(tx, workspaceId, [row.id], { set: input.tags ?? [] });
            return row;
          });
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
          if (input.categoryId && !(await categoryExists(workspaceId, input.categoryId))) {
            return c.json(notFound, 404);
          }
          const [flags] = await db
            .select({ title: bookmarks.titleEdited, description: bookmarks.descriptionSource })
            .from(bookmarks)
            .where(eq(bookmarks.id, bookmarkId));
          const urlChanged = input.url !== undefined && input.url !== current.url;
          // Only a value that differs from what is shown counts as an edit: the edit dialog sends
          // every field, also the ones the person did not touch.
          const titleEdited = !!input.title && input.title !== current.title;
          const descriptionEdited =
            input.description !== undefined && input.description !== current.description;
          const moved = input.categoryId !== undefined && input.categoryId !== current.categoryId;
          const [updated] = await db
            .update(bookmarks)
            .set({
              updatedAt: new Date(),
              ...(input.categoryId !== undefined && { categoryId: input.categoryId }),
              ...(input.url && {
                url: input.url,
                normalizedUrl: normalizeBookmarkUrl(new URL(input.url)),
              }),
              ...(input.title && { title: input.title }),
              ...(input.description !== undefined && { description: input.description }),
              ...(input.note !== undefined && { note: input.note }),
              ...(titleEdited && { titleEdited: true }),
              ...(descriptionEdited && { descriptionSource: "user" as const }),
              // Another page: what was read from the old one goes, the new one is fetched.
              ...(urlChanged && {
                faviconUrl: null,
                imageUrl: null,
                metadataStatus: "pending" as const,
                metadataFetchedAt: null,
                ...(!titleEdited &&
                  !flags?.title && { title: fallbackBookmarkTitle(new URL(input.url ?? "")) }),
                // The page's or the AI's description was about the old page.
                ...(!descriptionEdited &&
                  flags?.description !== "user" && {
                    description: null,
                    descriptionSource: "page" as const,
                  }),
              }),
            })
            .where(and(eq(bookmarks.workspaceId, workspaceId), eq(bookmarks.id, bookmarkId)))
            .returning({ id: bookmarks.id });
          if (!updated) return c.json(notFound, 404);
          if (moved) await db.delete(aiSuggestions).where(eq(aiSuggestions.bookmarkId, bookmarkId));
          if (input.tags) await changeTags(db, workspaceId, [bookmarkId], { set: input.tags });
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
        await removeUnusedTags(db, c.get("workspace").id);
        return c.body(null, 204);
      })
  );
}
