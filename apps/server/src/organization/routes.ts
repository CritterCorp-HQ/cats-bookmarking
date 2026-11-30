/**
 * `/api/workspaces/:workspaceId/categories` and `/tags` (docs/domain/organization.md).
 *
 * Roles: any member reads, editors and owners change. Every id from the client is looked up
 * inside the workspace; another collection's id is a 404.
 */

import {
  categoryAndDescendants,
  MAX_CATEGORY_NAME_LENGTH,
  MAX_TAG_NAME_LENGTH,
  moveProblem,
  normalizeCategoryName,
  normalizeTagName,
} from "@cats-bookmarking/core";
import { and, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { authMiddleware, SessionEnv } from "../auth/middleware.ts";
import type { Database } from "../db/client.ts";
import { bookmarks, bookmarkTags, categories, tags } from "../db/schema.ts";
import { jsonBody } from "../lib/validate.ts";

const categoryName = z
  .string()
  .max(MAX_CATEGORY_NAME_LENGTH * 2)
  .transform((value, ctx) => {
    const name = normalizeCategoryName(value);
    if (!name) {
      ctx.addIssue({ code: "custom", message: "name must not be empty" });
      return z.NEVER;
    }
    return name;
  });
const tagName = z
  .string()
  .max(MAX_TAG_NAME_LENGTH * 2)
  .transform((value, ctx) => {
    const name = normalizeTagName(value);
    if (!name) {
      ctx.addIssue({ code: "custom", message: "name must not be empty" });
      return z.NEVER;
    }
    return name;
  });

const createCategory = z.object({ name: categoryName, parentId: z.uuid().nullish() });
const updateCategory = z.object({ name: categoryName.optional(), parentId: z.uuid().nullish() });
const updateTag = z.object({ name: tagName });

export function organizationRoutes({
  db,
  mw: { requireSession, requireWorkspaceRole },
}: {
  db: Database;
  mw: ReturnType<typeof authMiddleware>;
}) {
  const isId = (value: string) => /^[0-9a-f-]{36}$/i.test(value);
  const notFound = { error: "not_found" as const };

  const allCategories = (workspaceId: string) =>
    db
      .select({ id: categories.id, parentId: categories.parentId, name: categories.name })
      .from(categories)
      .where(eq(categories.workspaceId, workspaceId));

  /** Flat list with the number of bookmarks directly in each category. */
  async function listCategories(workspaceId: string) {
    return db
      .select({
        id: categories.id,
        parentId: categories.parentId,
        name: categories.name,
        bookmarkCount: sql<number>`(
          select count(*)::int from ${bookmarks} where ${bookmarks.categoryId} = "categories"."id"
        )`,
      })
      .from(categories)
      .where(eq(categories.workspaceId, workspaceId));
  }

  async function listTags(workspaceId: string) {
    return db
      .select({
        id: tags.id,
        name: tags.name,
        bookmarkCount: sql<number>`(
          select count(*)::int from ${bookmarkTags} where ${bookmarkTags.tagId} = "tags"."id"
        )`,
      })
      .from(tags)
      .where(eq(tags.workspaceId, workspaceId));
  }

  /** A readable code when the new place is not allowed, the 404/400 body otherwise `null`. */
  const placementError = (problem: "cycle" | "too_deep") => ({ error: problem });

  return (
    new Hono<SessionEnv>()
      .use("*", requireSession)
      .get("/:workspaceId/categories", requireWorkspaceRole("viewer"), async (c) =>
        c.json(await listCategories(c.get("workspace").id)),
      )
      .post(
        "/:workspaceId/categories",
        requireWorkspaceRole("editor"),
        jsonBody(createCategory),
        async (c) => {
          const workspaceId = c.get("workspace").id;
          const input = c.req.valid("json");
          const existing = await allCategories(workspaceId);
          const parentId = input.parentId ?? null;
          if (parentId && !existing.some((category) => category.id === parentId)) {
            return c.json(notFound, 404);
          }
          const problem = moveProblem(existing, null, parentId);
          if (problem) return c.json(placementError(problem), 400);
          const [created] = await db
            .insert(categories)
            .values({ workspaceId, parentId, name: input.name })
            .returning();
          if (!created) throw new Error("category insert returned no row");
          return c.json(
            {
              id: created.id,
              parentId: created.parentId,
              name: created.name,
              bookmarkCount: 0,
            },
            201,
          );
        },
      )
      .patch(
        "/:workspaceId/categories/:categoryId",
        requireWorkspaceRole("editor"),
        jsonBody(updateCategory),
        async (c) => {
          const workspaceId = c.get("workspace").id;
          const categoryId = c.req.param("categoryId");
          if (!isId(categoryId)) return c.json(notFound, 404);
          const input = c.req.valid("json");
          const existing = await allCategories(workspaceId);
          const current = existing.find((category) => category.id === categoryId);
          if (!current) return c.json(notFound, 404);
          // `parentId: null` moves to the top level, leaving it out keeps the place.
          const moves = input.parentId !== undefined;
          const parentId = input.parentId ?? null;
          if (moves) {
            if (parentId && !existing.some((category) => category.id === parentId)) {
              return c.json(notFound, 404);
            }
            const problem = moveProblem(existing, categoryId, parentId);
            if (problem) return c.json(placementError(problem), 400);
          }
          await db
            .update(categories)
            .set({ ...(input.name && { name: input.name }), ...(moves && { parentId }) })
            .where(and(eq(categories.workspaceId, workspaceId), eq(categories.id, categoryId)));
          const [row] = (await listCategories(workspaceId)).filter((r) => r.id === categoryId);
          return c.json(row);
        },
      )
      // The categories below go with it; their bookmarks return to the inbox (ADR 0105).
      .delete("/:workspaceId/categories/:categoryId", requireWorkspaceRole("editor"), async (c) => {
        const workspaceId = c.get("workspace").id;
        const categoryId = c.req.param("categoryId");
        if (!isId(categoryId)) return c.json(notFound, 404);
        const existing = await allCategories(workspaceId);
        if (!existing.some((category) => category.id === categoryId)) {
          return c.json(notFound, 404);
        }
        const doomed = categoryAndDescendants(existing, categoryId);
        await db
          .delete(categories)
          .where(and(eq(categories.workspaceId, workspaceId), eq(categories.id, categoryId)));
        return c.json({ deletedCategories: doomed.length });
      })
      .get("/:workspaceId/tags", requireWorkspaceRole("viewer"), async (c) =>
        c.json(await listTags(c.get("workspace").id)),
      )
      // Renaming to the name of another tag merges the two (as in Raindrop.io).
      .patch(
        "/:workspaceId/tags/:tagId",
        requireWorkspaceRole("editor"),
        jsonBody(updateTag),
        async (c) => {
          const workspaceId = c.get("workspace").id;
          const tagId = c.req.param("tagId");
          if (!isId(tagId)) return c.json(notFound, 404);
          const { name } = c.req.valid("json");
          const [current] = await db
            .select({ id: tags.id })
            .from(tags)
            .where(and(eq(tags.workspaceId, workspaceId), eq(tags.id, tagId)));
          if (!current) return c.json(notFound, 404);
          const result = await db.transaction(async (tx) => {
            const [target] = await tx
              .select({ id: tags.id })
              .from(tags)
              .where(
                and(eq(tags.workspaceId, workspaceId), sql`lower(${tags.name}) = lower(${name})`),
              );
            if (target && target.id !== tagId) {
              // Bookmarks that carry both keep one link.
              await tx.execute(sql`
              insert into ${bookmarkTags} (bookmark_id, tag_id)
              select bookmark_id, ${target.id} from ${bookmarkTags} where tag_id = ${tagId}
              on conflict do nothing`);
              await tx.delete(tags).where(eq(tags.id, tagId));
              return target.id;
            }
            await tx.update(tags).set({ name }).where(eq(tags.id, tagId));
            return tagId;
          });
          const [row] = (await listTags(workspaceId)).filter((r) => r.id === result);
          return c.json(row);
        },
      )
      .delete("/:workspaceId/tags/:tagId", requireWorkspaceRole("editor"), async (c) => {
        const tagId = c.req.param("tagId");
        if (!isId(tagId)) return c.json(notFound, 404);
        const deleted = await db
          .delete(tags)
          .where(and(eq(tags.workspaceId, c.get("workspace").id), eq(tags.id, tagId)))
          .returning({ id: tags.id });
        if (deleted.length === 0) return c.json(notFound, 404);
        return c.body(null, 204);
      })
  );
}
