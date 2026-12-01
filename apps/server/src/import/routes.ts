/**
 * `/api/workspaces/:workspaceId/import` (docs/domain/import.md): bulk import. For now one kind,
 * a pasted list of URLs; further kinds get their own path beside `/import/urls`.
 *
 * Editors and owners. Imported links are ordinary bookmarks in "Unsorted", saved at once; their
 * pages are read in the background like any other new bookmark (ADR 0104).
 */
import {
  fallbackBookmarkTitle,
  MAX_IMPORT_TEXT_LENGTH,
  MAX_IMPORT_URLS,
  normalizeBookmarkUrl,
  parseUrlList,
} from "@cats-bookmarking/core";
import { Hono } from "hono";
import { z } from "zod";
import type { AiService } from "../ai/service.ts";
import type { authMiddleware, SessionEnv } from "../auth/middleware.ts";
import type { MetadataService } from "../bookmarks/metadata-service.ts";
import type { Database } from "../db/client.ts";
import { bookmarks } from "../db/schema.ts";
import { jsonBody } from "../lib/validate.ts";

/** How many rejected entries the answer lists (the count is always complete). */
const MAX_REPORTED_INVALID = 50;

const urlList = z.object({ text: z.string().max(MAX_IMPORT_TEXT_LENGTH) });

export function importRoutes({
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
  return new Hono<SessionEnv>()
    .use("*", requireSession)
    .post(
      "/:workspaceId/import/urls",
      requireWorkspaceRole("editor"),
      jsonBody(urlList),
      async (c) => {
        const workspaceId = c.get("workspace").id;
        const { urls, invalid, repeated } = parseUrlList(c.req.valid("json").text);
        if (urls.length > MAX_IMPORT_URLS) {
          return c.json({ error: "too_many" as const, max: MAX_IMPORT_URLS }, 400);
        }
        if (urls.length === 0 && invalid.length === 0) {
          return c.json({ error: "invalid_request" as const }, 400);
        }
        const autoRun = urls.length > 0 ? await ai.autoRunValues(workspaceId) : {};
        // All or nothing for the valid links; the rejected entries are only reported.
        const created =
          urls.length === 0
            ? []
            : await db
                .insert(bookmarks)
                .values(
                  urls.map((url) => ({
                    workspaceId,
                    url: url.href,
                    normalizedUrl: normalizeBookmarkUrl(url),
                    title: fallbackBookmarkTitle(url),
                    createdBy: c.get("user").id,
                    ...autoRun,
                  })),
                )
                .returning({ id: bookmarks.id });
        for (const row of created) metadata.schedule(workspaceId, row.id);
        return c.json(
          {
            imported: created.length,
            repeated,
            invalidCount: invalid.length,
            invalid: invalid.slice(0, MAX_REPORTED_INVALID),
          },
          201,
        );
      },
    );
}
