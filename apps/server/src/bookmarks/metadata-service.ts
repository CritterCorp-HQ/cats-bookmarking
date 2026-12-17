/**
 * Fetches page metadata for bookmarks in the background (ADR 0104): in-process, one fetch per
 * bookmark at a time, started right after saving so saving stays instant. A bookmark whose fetch
 * did not finish (restart) is still `pending` and picked up again by `resumePending`.
 *
 * A bookmark waiting for an AI run (ADR 0106) is handed on after the fetch, with the page's text
 * excerpt (in memory only) or, when the page could not be read, without it.
 */
import { and, asc, eq, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { bookmarks } from "../db/schema.ts";
import { allowedEntries } from "../system/outbound.ts";
import { type FetchLimits, fetchPageMetadata, type Resolve } from "./page-fetcher.ts";

/** The outcome of a fetch for a bookmark that waits for an AI run. */
export interface FetchedForAi {
  workspaceId: string;
  bookmarkId: string;
  /** The page's text excerpt; `null` when the page could not be read. */
  pageText: string | null;
}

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
  let fetchedForAi: ((fetched: FetchedForAi) => void) | undefined;
  const handOn = (rows: { aiStatus: string | null }[], fetched: FetchedForAi) => {
    if (rows[0]?.aiStatus === "pending") fetchedForAi?.(fetched);
  };

  async function run({ workspaceId, bookmarkId }: { workspaceId: string; bookmarkId: string }) {
    const where = and(eq(bookmarks.workspaceId, workspaceId), eq(bookmarks.id, bookmarkId));
    const [row] = await db.select().from(bookmarks).where(where);
    if (!row) return;
    let result: Awaited<ReturnType<typeof fetchPageMetadata>>;
    try {
      result = await fetchPageMetadata({
        url: row.url,
        entries: () => allowedEntries(db),
        fetch,
        resolve,
        ...(limits && { limits }),
      });
    } catch (error) {
      log?.warn({ bookmarkId, error: String(error) }, "page metadata not fetched");
      // Only if the address is still the one that was fetched (it may have been edited meanwhile).
      const rows = await db
        .update(bookmarks)
        .set({ metadataStatus: "failed", metadataFetchedAt: new Date() })
        .where(and(where, eq(bookmarks.url, row.url)))
        .returning({ aiStatus: bookmarks.aiStatus });
      handOn(rows, { workspaceId, bookmarkId, pageText: null });
      return;
    }
    // Re-checked in SQL, so an edit made while the page was fetched is never overwritten. Only a
    // description that came from the page is replaced; a person's or the AI's stays.
    const rows = await db
      .update(bookmarks)
      .set({
        title: sql`case when ${bookmarks.titleEdited} or ${result.title}::text is null then ${bookmarks.title} else ${result.title} end`,
        description: sql`case when ${bookmarks.descriptionSource} <> 'page' or ${result.description}::text is null then ${bookmarks.description} else ${result.description} end`,
        faviconUrl: result.faviconUrl,
        imageUrl: result.imageUrl,
        metadataStatus: "done",
        metadataFetchedAt: new Date(),
      })
      .where(and(where, eq(bookmarks.url, row.url)))
      .returning({ aiStatus: bookmarks.aiStatus });
    handOn(rows, { workspaceId, bookmarkId, pageText: result.text });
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
    /** Who receives the bookmarks that wait for an AI run once their page was read (or not). */
    onFetchedForAi(listener: (fetched: FetchedForAi) => void) {
      fetchedForAi = listener;
    },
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
