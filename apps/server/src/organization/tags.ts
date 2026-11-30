/** Writing a bookmark's tags (docs/domain/organization.md). Everything is scoped to one workspace. */

import { normalizeTagNames, tagKey } from "@cats-bookmarking/core";
import { and, eq, inArray, notExists, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { type bookmarks, bookmarkTags, tags } from "../db/schema.ts";

/** The database or a transaction on it. */
export type Executor = Pick<Database, "select" | "insert" | "update" | "delete">;

/** The names of a bookmark's tags, as a JSON array in a select list. */
export const tagNamesOf = (bookmarkId: typeof bookmarks.id) =>
  sql<string[]>`coalesce((
    select json_agg(${tags.name} order by lower(${tags.name}))
    from ${bookmarkTags} join ${tags} on ${tags.id} = ${bookmarkTags.tagId}
    where ${bookmarkTags.bookmarkId} = ${bookmarkId}
  ), '[]'::json)`;

/** Ids of the tags with these names, created when missing. Names match case-insensitively. */
export async function ensureTags(
  tx: Executor,
  workspaceId: string,
  names: readonly string[],
): Promise<string[]> {
  const unique = normalizeTagNames(names);
  if (unique.length === 0) return [];
  await tx
    .insert(tags)
    .values(unique.map((name) => ({ workspaceId, name })))
    .onConflictDoNothing();
  const rows = await tx
    .select({ id: tags.id, name: tags.name })
    .from(tags)
    .where(
      and(
        eq(tags.workspaceId, workspaceId),
        inArray(
          sql`lower(${tags.name})`,
          unique.map((name) => tagKey(name)),
        ),
      ),
    );
  return rows.map((row) => row.id);
}

/** Deletes the workspace's tags no bookmark carries any more. */
export async function removeUnusedTags(tx: Executor, workspaceId: string) {
  await tx
    .delete(tags)
    .where(
      and(
        eq(tags.workspaceId, workspaceId),
        notExists(
          tx.select({ one: sql`1` }).from(bookmarkTags).where(eq(bookmarkTags.tagId, tags.id)),
        ),
      ),
    );
}

/**
 * Changes the tags of bookmarks that are known to belong to the workspace: `set` replaces them,
 * `add` and `remove` change them. Unused tags are cleaned up afterwards.
 */
export async function changeTags(
  tx: Executor,
  workspaceId: string,
  bookmarkIds: readonly string[],
  change: { set?: readonly string[]; add?: readonly string[]; remove?: readonly string[] },
) {
  if (bookmarkIds.length === 0) return;
  const ids = [...bookmarkIds];
  if (change.set) await tx.delete(bookmarkTags).where(inArray(bookmarkTags.bookmarkId, ids));
  const toAdd = await ensureTags(tx, workspaceId, [...(change.set ?? []), ...(change.add ?? [])]);
  if (toAdd.length > 0) {
    await tx
      .insert(bookmarkTags)
      .values(ids.flatMap((bookmarkId) => toAdd.map((tagId) => ({ bookmarkId, tagId }))))
      .onConflictDoNothing();
  }
  const keys = normalizeTagNames(change.remove ?? []).map((name) => tagKey(name));
  if (keys.length > 0) {
    const doomed = tx
      .select({ id: tags.id })
      .from(tags)
      .where(and(eq(tags.workspaceId, workspaceId), inArray(sql`lower(${tags.name})`, keys)));
    await tx
      .delete(bookmarkTags)
      .where(and(inArray(bookmarkTags.bookmarkId, ids), inArray(bookmarkTags.tagId, doomed)));
  }
  await removeUnusedTags(tx, workspaceId);
}
