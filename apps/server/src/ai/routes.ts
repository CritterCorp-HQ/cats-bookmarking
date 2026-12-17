/**
 * `/api/workspaces/:workspaceId/ai…` (ADR 0106, docs/domain/ai.md): the collection's AI
 * integration (owners), manual runs and the category suggestions (editors and owners).
 *
 * The API key is write-only: it is sealed on the way in and never returned. Every bookmark and
 * category id from the client is looked up inside the workspace; another collection's is a 404.
 */
import {
  AI_DESCRIPTION_LANGUAGES,
  compareNames,
  MAX_AI_API_KEY_LENGTH,
  MAX_AI_BASE_URL_LENGTH,
  MAX_AI_HINTS_LENGTH,
  MAX_AI_MODEL_LENGTH,
  MAX_BULK_BOOKMARKS,
  MAX_CATEGORY_NAME_LENGTH,
  moveProblem,
  normalizeCategoryName,
  optionalText,
} from "@cats-bookmarking/core";
import { and, count, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { authMiddleware, SessionEnv } from "../auth/middleware.ts";
import type { Database } from "../db/client.ts";
import {
  aiDismissals,
  aiIntegrations,
  aiSuggestions,
  bookmarks,
  categories,
} from "../db/schema.ts";
import type { SecretBox } from "../lib/secret-box.ts";
import { jsonBody } from "../lib/validate.ts";
import type { AiService } from "./service.ts";

const baseUrl = z
  .string()
  .trim()
  .max(MAX_AI_BASE_URL_LENGTH)
  .transform((value, ctx) => {
    try {
      const url = new URL(value);
      if (
        (url.protocol === "http:" || url.protocol === "https:") &&
        !url.username &&
        !url.password &&
        !/[?#]/.test(value)
      ) {
        return url.href.replace(/\/+$/, "");
      }
    } catch {
      // Falls through to the issue below.
    }
    ctx.addIssue({ code: "custom", message: "not an http(s) base URL" });
    return z.NEVER;
  });

const settings = z.object({
  baseUrl,
  /** Left out: keep the stored key. `null` or empty: remove it. */
  apiKey: z.string().max(MAX_AI_API_KEY_LENGTH).nullable().optional(),
  model: z.string().trim().min(1).max(MAX_AI_MODEL_LENGTH),
  enabled: z.boolean(),
  tags: z.boolean(),
  categories: z.boolean(),
  description: z.boolean(),
  auto: z.boolean(),
  allowNewTags: z.boolean(),
  descriptionLanguage: z.enum(AI_DESCRIPTION_LANGUAGES).nullable(),
  hints: z
    .string()
    .max(MAX_AI_HINTS_LENGTH)
    .nullable()
    .transform((value) => optionalText(value ?? "", MAX_AI_HINTS_LENGTH)),
});

const bookmarkIds = z.array(z.uuid()).min(1).max(MAX_BULK_BOOKMARKS);
const accept = z.object({
  bookmarkIds,
  target: z.union([
    z.object({ categoryId: z.uuid() }),
    z.object({
      newName: z.string().max(MAX_CATEGORY_NAME_LENGTH * 2),
      parentId: z.uuid().nullable(),
    }),
  ]),
});
const dismiss = z.object({ bookmarkIds });

const notFound = { error: "not_found" as const };

export function aiRoutes({
  db,
  ai,
  secrets,
  mw: { requireSession, requireWorkspaceRole },
}: {
  db: Database;
  ai: AiService;
  secrets: SecretBox;
  mw: ReturnType<typeof authMiddleware>;
}) {
  /** What owners see of the integration; never the key. */
  async function settingsView(workspaceId: string) {
    const [row] = await db
      .select()
      .from(aiIntegrations)
      .where(eq(aiIntegrations.workspaceId, workspaceId));
    const [dismissed] = await db
      .select({ n: count() })
      .from(aiDismissals)
      .where(eq(aiDismissals.workspaceId, workspaceId));
    return {
      integration: row
        ? {
            baseUrl: row.baseUrl,
            hasApiKey: row.apiKey !== null,
            model: row.model,
            enabled: row.enabled,
            tags: row.tags,
            categories: row.categories,
            description: row.description,
            auto: row.auto,
            allowNewTags: row.allowNewTags,
            descriptionLanguage: row.descriptionLanguage as
              | (typeof AI_DESCRIPTION_LANGUAGES)[number]
              | null,
            hints: row.hints,
            lastError: row.lastError,
            lastErrorAt: row.lastErrorAt,
          }
        : null,
      dismissals: dismissed?.n ?? 0,
    };
  }

  /** Open suggestions that still make sense (the link isn't in the target already). */
  const openSuggestions = (workspaceId: string) =>
    and(
      eq(aiSuggestions.workspaceId, workspaceId),
      or(
        isNull(aiSuggestions.categoryId),
        sql`${bookmarks.categoryId} is distinct from ${aiSuggestions.categoryId}`,
      ),
    );

  /** The suggestions of these bookmarks, or `null` unless every one has one in the workspace. */
  async function suggestionsFor(workspaceId: string, ids: string[]) {
    const unique = [...new Set(ids)];
    const rows = await db
      .select({
        bookmarkId: aiSuggestions.bookmarkId,
        categoryId: aiSuggestions.categoryId,
        newName: aiSuggestions.newName,
        newParentId: aiSuggestions.newParentId,
      })
      .from(aiSuggestions)
      .innerJoin(bookmarks, eq(bookmarks.id, aiSuggestions.bookmarkId))
      .where(and(openSuggestions(workspaceId), inArray(aiSuggestions.bookmarkId, unique)));
    return rows.length === unique.length ? rows : null;
  }

  return (
    new Hono<SessionEnv>()
      .use("*", requireSession)
      // For the navigation and the run buttons.
      .get("/:workspaceId/ai", requireWorkspaceRole("editor"), async (c) => {
        const workspaceId = c.get("workspace").id;
        const [open] = await db
          .select({ n: count() })
          .from(aiSuggestions)
          .innerJoin(bookmarks, eq(bookmarks.id, aiSuggestions.bookmarkId))
          .where(openSuggestions(workspaceId));
        return c.json({ active: await ai.isActive(workspaceId), suggestions: open?.n ?? 0 });
      })
      .get("/:workspaceId/ai/settings", requireWorkspaceRole("owner"), async (c) =>
        c.json(await settingsView(c.get("workspace").id)),
      )
      .put(
        "/:workspaceId/ai/settings",
        requireWorkspaceRole("owner"),
        jsonBody(settings),
        async (c) => {
          const workspaceId = c.get("workspace").id;
          const { apiKey, ...input } = c.req.valid("json");
          const problem = await ai.endpointProblem(input.baseUrl);
          if (problem) return c.json({ error: problem }, 400);
          const [existing] = await db
            .select({ apiKey: aiIntegrations.apiKey })
            .from(aiIntegrations)
            .where(eq(aiIntegrations.workspaceId, workspaceId));
          const sealed =
            apiKey === undefined
              ? (existing?.apiKey ?? null)
              : apiKey === null || apiKey.trim() === ""
                ? null
                : secrets.seal(apiKey.trim());
          // Changed settings start without the old error.
          const values = { ...input, apiKey: sealed, lastError: null, lastErrorAt: null };
          await db
            .insert(aiIntegrations)
            .values({ workspaceId, ...values })
            .onConflictDoUpdate({ target: aiIntegrations.workspaceId, set: values });
          if (!(await ai.isActive(workspaceId))) await ai.dropPending(workspaceId);
          return c.json(await settingsView(workspaceId));
        },
      )
      // Disconnects; what the AI wrote and the open suggestions stay.
      .delete("/:workspaceId/ai/settings", requireWorkspaceRole("owner"), async (c) => {
        const workspaceId = c.get("workspace").id;
        await db.delete(aiIntegrations).where(eq(aiIntegrations.workspaceId, workspaceId));
        await ai.dropPending(workspaceId);
        return c.body(null, 204);
      })
      .post("/:workspaceId/ai/test", requireWorkspaceRole("owner"), async (c) =>
        c.json(await ai.test(c.get("workspace").id)),
      )
      .delete("/:workspaceId/ai/dismissals", requireWorkspaceRole("owner"), async (c) => {
        await db.delete(aiDismissals).where(eq(aiDismissals.workspaceId, c.get("workspace").id));
        return c.body(null, 204);
      })
      // A person asks for a run on one or many links (edit dialog, bulk bar).
      .post(
        "/:workspaceId/ai/run",
        requireWorkspaceRole("editor"),
        jsonBody(z.object({ ids: bookmarkIds })),
        async (c) => {
          const workspaceId = c.get("workspace").id;
          const ids = [...new Set(c.req.valid("json").ids)];
          const found = await db
            .select({ id: bookmarks.id })
            .from(bookmarks)
            .where(and(eq(bookmarks.workspaceId, workspaceId), inArray(bookmarks.id, ids)));
          if (found.length !== ids.length) return c.json(notFound, 404);
          if (!(await ai.isActive(workspaceId))) {
            return c.json({ error: "ai_inactive" as const }, 409);
          }
          await ai.request(workspaceId, ids);
          return c.json({ queued: ids.length }, 202);
        },
      )
      .get("/:workspaceId/ai/suggestions", requireWorkspaceRole("editor"), async (c) => {
        const rows = await db
          .select({
            bookmarkId: aiSuggestions.bookmarkId,
            title: bookmarks.title,
            url: bookmarks.url,
            faviconUrl: bookmarks.faviconUrl,
            currentCategoryId: bookmarks.categoryId,
            categoryId: aiSuggestions.categoryId,
            newName: aiSuggestions.newName,
            newParentId: aiSuggestions.newParentId,
            createdAt: aiSuggestions.createdAt,
          })
          .from(aiSuggestions)
          .innerJoin(bookmarks, eq(bookmarks.id, aiSuggestions.bookmarkId))
          .where(openSuggestions(c.get("workspace").id))
          .orderBy(aiSuggestions.createdAt);
        return c.json(rows);
      })
      // Moves the selected links to the (possibly edited) target; a new category is created now.
      .post(
        "/:workspaceId/ai/suggestions/accept",
        requireWorkspaceRole("editor"),
        jsonBody(accept),
        async (c) => {
          const workspaceId = c.get("workspace").id;
          const { bookmarkIds: ids, target } = c.req.valid("json");
          const accepted = await suggestionsFor(workspaceId, ids);
          if (!accepted) return c.json(notFound, 404);
          const existing = await db
            .select({ id: categories.id, parentId: categories.parentId, name: categories.name })
            .from(categories)
            .where(eq(categories.workspaceId, workspaceId));
          const known = (id: string | null) => !id || existing.some((cat) => cat.id === id);

          let categoryId: string;
          let create: { name: string; parentId: string | null } | null = null;
          if ("categoryId" in target) {
            if (!known(target.categoryId)) return c.json(notFound, 404);
            categoryId = target.categoryId;
          } else {
            const name = normalizeCategoryName(target.newName);
            if (!name) return c.json({ error: "invalid_request" as const }, 400);
            if (!known(target.parentId)) return c.json(notFound, 404);
            // A sibling with that name already exists: use it instead of a twin.
            const twin = existing.find(
              (cat) => cat.parentId === target.parentId && compareNames(cat.name, name) === 0,
            );
            if (twin) categoryId = twin.id;
            else {
              const problem = moveProblem(existing, null, target.parentId);
              if (problem) return c.json({ error: problem }, 400);
              create = { name, parentId: target.parentId };
              categoryId = "";
            }
          }

          const unique = accepted.map((s) => s.bookmarkId);
          categoryId = await db.transaction(async (tx) => {
            let id = categoryId;
            if (create) {
              const [row] = await tx
                .insert(categories)
                .values({ workspaceId, ...create })
                .returning({ id: categories.id });
              if (!row) throw new Error("category insert returned no row");
              id = row.id;
            }
            await tx
              .update(bookmarks)
              .set({ categoryId: id, updatedAt: new Date() })
              .where(and(eq(bookmarks.workspaceId, workspaceId), inArray(bookmarks.id, unique)));
            await tx.delete(aiSuggestions).where(inArray(aiSuggestions.bookmarkId, unique));
            // Other links waiting for the same new category now point at the one just made.
            for (const s of accepted) {
              if (!s.newName || !create) continue;
              await tx
                .update(aiSuggestions)
                .set({ categoryId: id, newName: null, newParentId: null })
                .where(
                  and(
                    eq(aiSuggestions.workspaceId, workspaceId),
                    sql`lower(${aiSuggestions.newName}) = lower(${s.newName})`,
                    s.newParentId
                      ? eq(aiSuggestions.newParentId, s.newParentId)
                      : isNull(aiSuggestions.newParentId),
                  ),
                );
            }
            return id;
          });
          return c.json({ moved: unique.length, categoryId });
        },
      )
      // Not suggested again: the move for this link, a new name for the whole collection.
      .post(
        "/:workspaceId/ai/suggestions/dismiss",
        requireWorkspaceRole("editor"),
        jsonBody(dismiss),
        async (c) => {
          const workspaceId = c.get("workspace").id;
          const dismissed = await suggestionsFor(workspaceId, c.req.valid("json").bookmarkIds);
          if (!dismissed) return c.json(notFound, 404);
          await db.transaction(async (tx) => {
            const names = new Map<string, string>();
            for (const s of dismissed) if (s.newName) names.set(s.newName.toLowerCase(), s.newName);
            const values = [
              ...[...names.values()].map((newName) => ({ workspaceId, newName })),
              ...dismissed.flatMap((s) =>
                s.newName
                  ? []
                  : [{ workspaceId, bookmarkId: s.bookmarkId, categoryId: s.categoryId }],
              ),
            ];
            await tx.insert(aiDismissals).values(values).onConflictDoNothing();
            await tx.delete(aiSuggestions).where(
              inArray(
                aiSuggestions.bookmarkId,
                dismissed.map((s) => s.bookmarkId),
              ),
            );
          });
          return c.json({ dismissed: dismissed.length });
        },
      )
  );
}
