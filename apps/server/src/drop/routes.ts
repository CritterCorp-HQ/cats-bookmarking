/**
 * The drop link (ADR 0102, docs/domain/capture.md): `/api/drop/:token` is reachable without a
 * session and can only add; `/api/workspaces/:workspaceId/drop-link` and `…/inbox` are for
 * members.
 *
 * The public part never reads anything of the collection, never fetches a URL and answers an
 * unknown, replaced or disabled token identically (404).
 */
import {
  fallbackBookmarkTitle,
  MAX_BOOKMARK_URL_LENGTH,
  MAX_DROP_INBOX,
  MAX_DROP_NOTE_LENGTH,
  normalizeBookmarkUrl,
  optionalText,
  parseBookmarkUrl,
} from "@cats-bookmarking/core";
import { and, asc, count, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { AiService } from "../ai/service.ts";
import { hashToken, newInvitationToken } from "../auth/invitations.ts";
import type { authMiddleware, SessionEnv } from "../auth/middleware.ts";
import type { MetadataService } from "../bookmarks/metadata-service.ts";
import type { Database } from "../db/client.ts";
import { bookmarks, dropLinks, dropSubmissions } from "../db/schema.ts";
import { isUuid } from "../lib/uuid.ts";

/** One submission per token in this time, whatever the client's address (ADR 0102). */
export const DROP_INTERVAL_SECONDS = 60;

const submission = z.object({
  url: z.string().max(MAX_BOOKMARK_URL_LENGTH),
  note: z.string().max(MAX_DROP_NOTE_LENGTH).optional(),
});

const notFound = { error: "not_found" as const };

export function dropRoutes({ db }: { db: Database }) {
  /** Whether the token belongs to an active drop link, and of which collection. */
  async function findLink(token: string) {
    if (token.length > 200) return undefined;
    const [row] = await db
      .select({ workspaceId: dropLinks.workspaceId })
      .from(dropLinks)
      .where(eq(dropLinks.tokenHash, hashToken(token)));
    return row;
  }

  return (
    new Hono()
      .use("*", async (c, next) => {
        await next();
        // Never cached, and the token in the address must not leak through the Referer.
        c.header("cache-control", "no-store");
        c.header("referrer-policy", "no-referrer");
      })
      // Lets the page tell a dead link from a working one before anything is typed. Carries no data.
      .get("/:token", async (c) => {
        if (!(await findLink(c.req.param("token")))) return c.json(notFound, 404);
        return c.json({ ok: true as const });
      })
      .post("/:token", async (c) => {
        const token = c.req.param("token");
        const link = await findLink(token);
        if (!link) return c.json(notFound, 404);

        const body = await c.req.json().catch(() => null);
        const parsed = submission.safeParse(body);
        const url = parsed.success ? parseBookmarkUrl(parsed.data.url) : null;
        if (!parsed.success || !url) return c.json({ error: "invalid_request" as const }, 400);

        // A full inbox and the rate limit look the same from outside: nothing about the collection.
        const [pending] = await db
          .select({ n: count() })
          .from(dropSubmissions)
          .where(eq(dropSubmissions.workspaceId, link.workspaceId));
        if ((pending?.n ?? 0) >= MAX_DROP_INBOX) return c.json({ error: "rate_limited" }, 429);

        // One conditional UPDATE claims the slot, so parallel requests can't both pass.
        const claimed = await db
          .update(dropLinks)
          .set({ lastSubmissionAt: sql`now()` })
          .where(
            and(
              eq(dropLinks.tokenHash, hashToken(token)),
              sql`(${dropLinks.lastSubmissionAt} is null or ${dropLinks.lastSubmissionAt} <= now() - make_interval(secs => ${DROP_INTERVAL_SECONDS}))`,
            ),
          )
          .returning({ workspaceId: dropLinks.workspaceId });
        if (claimed.length === 0) {
          c.header("retry-after", String(DROP_INTERVAL_SECONDS));
          return c.json({ error: "rate_limited" as const }, 429);
        }

        await db.insert(dropSubmissions).values({
          workspaceId: link.workspaceId,
          url: url.href,
          note: optionalText(parsed.data.note ?? "", MAX_DROP_NOTE_LENGTH),
        });
        // The same answer for every accepted submission, duplicates included.
        return c.json({ ok: true as const }, 202);
      })
  );
}

export function dropManagementRoutes({
  db,
  appUrl,
  metadata,
  ai,
  mw: { requireSession, requireWorkspaceRole },
}: {
  db: Database;
  appUrl: string;
  metadata: MetadataService;
  ai: AiService;
  mw: ReturnType<typeof authMiddleware>;
}) {
  const link = (token: string) => `${appUrl.replace(/\/$/, "")}/drop/${token}`;

  return (
    new Hono<SessionEnv>()
      .use("*", requireSession)
      .get("/:workspaceId/drop-link", requireWorkspaceRole("owner"), async (c) => {
        const [row] = await db
          .select({ createdAt: dropLinks.createdAt, lastSubmissionAt: dropLinks.lastSubmissionAt })
          .from(dropLinks)
          .where(eq(dropLinks.workspaceId, c.get("workspace").id));
        return c.json({ active: row !== undefined, ...row });
      })
      // Creates the link or replaces it (the old token stops working at once). The token is shown
      // here and never again.
      .post("/:workspaceId/drop-link", requireWorkspaceRole("owner"), async (c) => {
        const { token, tokenHash } = newInvitationToken();
        const values = {
          tokenHash,
          createdBy: c.get("user").id,
          createdAt: new Date(),
          lastSubmissionAt: null,
        };
        await db
          .insert(dropLinks)
          .values({ workspaceId: c.get("workspace").id, ...values })
          .onConflictDoUpdate({ target: dropLinks.workspaceId, set: values });
        return c.json({ url: link(token) }, 201);
      })
      .delete("/:workspaceId/drop-link", requireWorkspaceRole("owner"), async (c) => {
        await db.delete(dropLinks).where(eq(dropLinks.workspaceId, c.get("workspace").id));
        return c.body(null, 204);
      })
      .get("/:workspaceId/inbox", requireWorkspaceRole("editor"), async (c) => {
        const rows = await db
          .select({
            id: dropSubmissions.id,
            url: dropSubmissions.url,
            note: dropSubmissions.note,
            createdAt: dropSubmissions.createdAt,
          })
          .from(dropSubmissions)
          .where(eq(dropSubmissions.workspaceId, c.get("workspace").id))
          .orderBy(asc(dropSubmissions.createdAt), asc(dropSubmissions.id));
        return c.json(rows);
      })
      // Turns the entry into an ordinary bookmark; only now the page is fetched, and only now the
      // AI integration may see it (ADR 0106).
      .post("/:workspaceId/inbox/:entryId/approve", requireWorkspaceRole("editor"), async (c) => {
        const workspaceId = c.get("workspace").id;
        const entryId = c.req.param("entryId");
        if (!isUuid(entryId)) return c.json(notFound, 404);
        const autoRun = await ai.autoRunValues(workspaceId);
        const created = await db.transaction(async (tx) => {
          // Deleting first makes two parallel approvals produce one bookmark.
          const [entry] = await tx
            .delete(dropSubmissions)
            .where(
              and(eq(dropSubmissions.workspaceId, workspaceId), eq(dropSubmissions.id, entryId)),
            )
            .returning();
          if (!entry) return undefined;
          const url = new URL(entry.url);
          const [row] = await tx
            .insert(bookmarks)
            .values({
              workspaceId,
              url: entry.url,
              normalizedUrl: normalizeBookmarkUrl(url),
              title: fallbackBookmarkTitle(url),
              note: entry.note,
              createdBy: c.get("user").id,
              ...autoRun,
            })
            .returning({ id: bookmarks.id });
          if (!row) throw new Error("bookmark insert returned no row");
          return row;
        });
        if (!created) return c.json(notFound, 404);
        metadata.schedule(workspaceId, created.id);
        return c.json({ bookmarkId: created.id }, 201);
      })
      .delete("/:workspaceId/inbox/:entryId", requireWorkspaceRole("editor"), async (c) => {
        const entryId = c.req.param("entryId");
        if (!isUuid(entryId)) return c.json(notFound, 404);
        const deleted = await db
          .delete(dropSubmissions)
          .where(
            and(
              eq(dropSubmissions.workspaceId, c.get("workspace").id),
              eq(dropSubmissions.id, entryId),
            ),
          )
          .returning({ id: dropSubmissions.id });
        if (deleted.length === 0) return c.json(notFound, 404);
        return c.body(null, 204);
      })
  );
}
