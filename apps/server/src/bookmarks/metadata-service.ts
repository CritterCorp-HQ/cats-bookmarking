/**
 * Fetches page metadata for bookmarks in the background (ADR 0104): in-process, one fetch per
 * bookmark at a time, started right after saving so saving stays instant. A bookmark whose fetch
 * did not finish (restart) is still `pending` and picked up again by `resumePending`.
 */
import { and, asc, eq, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { bookmarks } from "../db/schema.ts";
import { type FetchLimits, fetchPageMetadata, type Resolve } from "./page-fetcher.ts";

export interface MetadataLog {
  warn(object: object, message: string): void;
}

const CONCURRENCY = 3;

export function createMetadataService({
  db,
  fetch,
  resolve,
  limits,
  log,
}: {
  db: Database;
  fetch: typeof globalThis.fetch;
  resolve: Resolve;
  limits?: FetchLimits | undefined;
  log?: MetadataLog | undefined;
}) {
  const queue: { workspaceId: string; bookmarkId: string }[] = [];
  const queued = new Set<string>();
  const running = new Set<Promise<void>>();

  async function run({ workspaceId, bookmarkId }: { workspaceId: string; bookmarkId: string }) {
    const where = and(eq(bookmarks.workspaceId, workspaceId), eq(bookmarks.id, bookmarkId));
    const [row] = await db.select().from(bookmarks).where(where);
    if (!row) return;
    let result: Awaited<ReturnType<typeof fetchPageMetadata>>;
    try {
      result = await fetchPageMetadata({
        url: row.url,
        fetch,
        resolve,
        ...(limits && { limits }),
      });
    } catch (error) {
      log?.warn({ bookmarkId, error: String(error) }, "page metadata not fetched");
      // Only if the address is still the one that was fetched (it may have been edited meanwhile).
      await db
        .update(bookmarks)
        .set({ metadataStatus: "failed", metadataFetchedAt: new Date() })
        .where(and(where, eq(bookmarks.url, row.url)));
      return;
    }
    // Re-checked in SQL, so an edit made while the page was fetched is never overwritten.
    await db
      .update(bookmarks)
      .set({
        title: sql`case when ${bookmarks.titleEdited} or ${result.title}::text is null then ${bookmarks.title} else ${result.title} end`,
        description: sql`case when ${bookmarks.descriptionEdited} or ${result.description}::text is null then ${bookmarks.description} else ${result.description} end`,
        faviconUrl: result.faviconUrl,
        imageUrl: result.imageUrl,
        metadataStatus: "done",
        metadataFetchedAt: new Date(),
      })
      .where(and(where, eq(bookmarks.url, row.url)));
  }

  function pump() {
    while (running.size < CONCURRENCY) {
      const job = queue.shift();
      if (!job) return;
      queued.delete(job.bookmarkId);
      const promise: Promise<void> = run(job)
        .catch((error) => log?.warn({ error: String(error) }, "page metadata job failed"))
        .finally(() => {
          running.delete(promise);
          pump();
        });
      running.add(promise);
    }
  }

  return {
    /** Queues a fetch (a bookmark already waiting is not queued twice). Returns at once. */
    schedule(workspaceId: string, bookmarkId: string) {
      if (queued.has(bookmarkId)) return;
      queued.add(bookmarkId);
      queue.push({ workspaceId, bookmarkId });
      pump();
    },
    /** After a start: everything that was saved but not fetched yet, oldest first. */
    async resumePending() {
      const rows = await db
        .select({ id: bookmarks.id, workspaceId: bookmarks.workspaceId })
        .from(bookmarks)
        .where(eq(bookmarks.metadataStatus, "pending"))
        .orderBy(asc(bookmarks.createdAt));
      for (const row of rows) this.schedule(row.workspaceId, row.id);
    },
    /** Resolves when nothing is queued or running (for tests). */
    async idle() {
      while (queue.length > 0 || running.size > 0) await Promise.allSettled([...running]);
    },
  };
}

export type MetadataService = ReturnType<typeof createMetadataService>;
