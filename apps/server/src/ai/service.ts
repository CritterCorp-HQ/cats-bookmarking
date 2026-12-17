/**
 * AI runs (ADR 0106, docs/domain/ai.md): an in-process queue like the metadata fetch (ADR 0104),
 * two runs at a time. A run always follows a page metadata fetch, which hands over the page's text
 * excerpt in memory; the text is never stored and the page is never requested a second time.
 *
 * `bookmarks.ai_status` is `pending` until the run finished (`done`) or failed (`failed`, with the
 * reason). A pending bookmark whose run was lost in a restart is fetched and run again on start.
 * Nothing is retried automatically.
 */
import {
  AI_DESCRIPTION_LANGUAGES,
  type AiDescriptionLanguage,
  type AiInput,
  type AiOutcome,
  aiTagLimit,
  buildAiPrompt,
  MAX_TAGS_PER_BOOKMARK,
  parseAiAnswer,
  tagKey,
} from "@cats-bookmarking/core";
import { and, eq, inArray, isNotNull, ne } from "drizzle-orm";
import type { FetchedForAi, MetadataLog, MetadataService } from "../bookmarks/metadata-service.ts";
import type { Database } from "../db/client.ts";
import {
  aiDismissals,
  aiIntegrations,
  aiSuggestions,
  bookmarks,
  bookmarkTags,
  categories,
  tags,
} from "../db/schema.ts";
import { checkedAddresses, DestinationError, type Resolve, resolveHost } from "../lib/outbound.ts";
import type { SecretBox } from "../lib/secret-box.ts";
import { changeTags, type Executor } from "../organization/tags.ts";
import { allowedEntries } from "../system/outbound.ts";
import { AI_TIMEOUT_MS, type AiEndpoint, AiError, chatCompletion } from "./client.ts";

const CONCURRENCY = 2;

type Integration = typeof aiIntegrations.$inferSelect;

const isLanguage = (value: string | null): value is AiDescriptionLanguage =>
  AI_DESCRIPTION_LANGUAGES.includes(value as AiDescriptionLanguage);

/** Whether the integration would do anything at all. */
const active = (integration: Integration | undefined): integration is Integration =>
  !!integration?.enabled && (integration.tags || integration.categories || integration.description);

async function tagNamesOf(tx: Executor, bookmarkId: string) {
  const rows = await tx
    .select({ name: tags.name })
    .from(bookmarkTags)
    .innerJoin(tags, eq(tags.id, bookmarkTags.tagId))
    .where(eq(bookmarkTags.bookmarkId, bookmarkId));
  return rows.map((row) => row.name);
}

export function createAiService({
  db,
  fetch,
  resolve = resolveHost,
  secrets,
  metadata,
  timeoutMs = AI_TIMEOUT_MS,
  log,
}: {
  db: Database;
  resolve?: Resolve;
  fetch: typeof globalThis.fetch;
  secrets: SecretBox;
  metadata: MetadataService;
  timeoutMs?: number;
  log?: MetadataLog | undefined;
}) {
  const queue: FetchedForAi[] = [];
  const queued = new Set<string>();
  const running = new Set<Promise<void>>();

  async function integrationOf(workspaceId: string) {
    const [row] = await db
      .select()
      .from(aiIntegrations)
      .where(eq(aiIntegrations.workspaceId, workspaceId));
    return row;
  }

  /** The endpoint with the key opened; an unreadable key (APP_SECRET changed) is an error. */
  function endpointOf(integration: Integration): AiEndpoint {
    let apiKey: string | null = null;
    if (integration.apiKey) {
      try {
        apiKey = secrets.open(integration.apiKey);
      } catch {
        throw new AiError("the stored API key can't be read any more; please enter it again");
      }
    }
    return { baseUrl: integration.baseUrl, apiKey, model: integration.model };
  }

  async function recordError(workspaceId: string, message: string) {
    await db
      .update(aiIntegrations)
      .set({ lastError: message, lastErrorAt: new Date() })
      .where(eq(aiIntegrations.workspaceId, workspaceId));
  }

  async function fail(workspaceId: string, bookmarkId: string, message: string) {
    log?.warn({ bookmarkId, error: message }, "AI run failed");
    await db
      .update(bookmarks)
      .set({ aiStatus: "failed", aiError: message, aiRanAt: new Date() })
      .where(
        and(
          eq(bookmarks.workspaceId, workspaceId),
          eq(bookmarks.id, bookmarkId),
          eq(bookmarks.aiStatus, "pending"),
        ),
      );
    await recordError(workspaceId, message);
  }

  async function run({ workspaceId, bookmarkId, pageText }: FetchedForAi) {
    const where = and(eq(bookmarks.workspaceId, workspaceId), eq(bookmarks.id, bookmarkId));
    const integration = await integrationOf(workspaceId);
    if (!active(integration)) {
      // Switched off meanwhile: the run is dropped, not failed.
      await db
        .update(bookmarks)
        .set({ aiStatus: null, aiTrigger: null })
        .where(and(where, eq(bookmarks.aiStatus, "pending")));
      return;
    }
    const [row] = await db.select().from(bookmarks).where(where);
    if (row?.aiStatus !== "pending") return;

    const [currentTags, collectionTags, allCategories, dismissed] = await Promise.all([
      tagNamesOf(db, bookmarkId),
      db.select({ name: tags.name }).from(tags).where(eq(tags.workspaceId, workspaceId)),
      db
        .select({ id: categories.id, parentId: categories.parentId, name: categories.name })
        .from(categories)
        .where(eq(categories.workspaceId, workspaceId)),
      db
        .select({
          bookmarkId: aiDismissals.bookmarkId,
          categoryId: aiDismissals.categoryId,
          newName: aiDismissals.newName,
        })
        .from(aiDismissals)
        .where(eq(aiDismissals.workspaceId, workspaceId)),
    ]);
    const input: AiInput = {
      url: row.url,
      title: row.title,
      description: row.description,
      pageText,
      pageRead: pageText !== null,
      currentTags,
      currentCategoryId: row.categoryId,
      collectionTags: collectionTags.map((t) => t.name),
      categories: allCategories,
      dismissedMoves: dismissed.flatMap((d) =>
        d.bookmarkId === bookmarkId && d.categoryId ? [d.categoryId] : [],
      ),
      dismissedNames: dismissed.flatMap((d) => (d.newName ? [d.newName] : [])),
      features: {
        tags: integration.tags,
        categories: integration.categories,
        description: integration.description,
        allowNewTags: integration.allowNewTags,
      },
      language: isLanguage(integration.descriptionLanguage)
        ? integration.descriptionLanguage
        : null,
      hints: integration.hints,
    };

    let content: string;
    const { messages, categoryIds } = buildAiPrompt(input);
    try {
      content = await chatCompletion({
        endpoint: endpointOf(integration),
        messages,
        fetch,
        resolve,
        entries: await allowedEntries(db),
        timeoutMs,
      });
    } catch (error) {
      await fail(workspaceId, bookmarkId, error instanceof Error ? error.message : String(error));
      return;
    }
    const answer = parseAiAnswer(content, input, categoryIds);
    if (!answer.ok) {
      await fail(workspaceId, bookmarkId, `invalid answer: ${answer.error}`);
      return;
    }
    await apply({ workspaceId, bookmarkId, row, outcome: answer.outcome });
  }

  /** Writes a valid answer in one transaction, re-checked against what changed during the run. */
  async function apply({
    workspaceId,
    bookmarkId,
    row,
    outcome,
  }: {
    workspaceId: string;
    bookmarkId: string;
    row: typeof bookmarks.$inferSelect;
    outcome: AiOutcome;
  }) {
    const where = and(eq(bookmarks.workspaceId, workspaceId), eq(bookmarks.id, bookmarkId));
    await db.transaction(async (tx) => {
      const [current] = await tx.select().from(bookmarks).where(where).for("update");
      if (current?.aiStatus !== "pending") return;
      const [integration] = await tx
        .select()
        .from(aiIntegrations)
        .where(eq(aiIntegrations.workspaceId, workspaceId));
      if (!active(integration)) {
        await tx.update(bookmarks).set({ aiStatus: null, aiTrigger: null }).where(where);
        return;
      }
      const categoryInWorkspace = async (id: string | null) => {
        if (!id) return true;
        const [found] = await tx
          .select({ id: categories.id })
          .from(categories)
          .where(and(eq(categories.workspaceId, workspaceId), eq(categories.id, id)));
        return !!found;
      };

      // Tags: only additions, limited again against the tags the link has now.
      if (integration.tags && outcome.addTags.length > 0) {
        const now = await tagNamesOf(tx, bookmarkId);
        const have = new Set(now.map(tagKey));
        const add = outcome.addTags
          .filter((name) => !have.has(tagKey(name)))
          .slice(0, Math.min(aiTagLimit(now.length), MAX_TAGS_PER_BOOKMARK - now.length));
        if (add.length > 0) await changeTags(tx, workspaceId, [bookmarkId], { add });
      }

      // Categories: an uncategorized link is put into an existing one; everything else is a
      // suggestion a person accepts or dismisses. A newer run replaces the open suggestion.
      if (integration.categories) {
        await tx.delete(aiSuggestions).where(eq(aiSuggestions.bookmarkId, bookmarkId));
        const category = outcome.category;
        if (category?.kind === "assign" && (await categoryInWorkspace(category.categoryId))) {
          if (current.categoryId === null) {
            await tx.update(bookmarks).set({ categoryId: category.categoryId }).where(where);
          } else if (current.categoryId !== category.categoryId) {
            // Put into a category by hand while the model was thinking: only suggest.
            await tx
              .insert(aiSuggestions)
              .values({ bookmarkId, workspaceId, categoryId: category.categoryId });
          }
        } else if (
          category?.kind === "move" &&
          current.categoryId !== category.categoryId &&
          (await categoryInWorkspace(category.categoryId))
        ) {
          await tx
            .insert(aiSuggestions)
            .values({ bookmarkId, workspaceId, categoryId: category.categoryId });
        } else if (category?.kind === "new") {
          const parentId = (await categoryInWorkspace(category.parentId))
            ? category.parentId
            : null;
          await tx
            .insert(aiSuggestions)
            .values({ bookmarkId, workspaceId, newName: category.name, newParentId: parentId });
        }
      }

      // Description: a manual run overwrites any; an automatic one keeps a person's. Neither
      // overwrites a description that was changed while the run was going on.
      const describe =
        integration.description &&
        outcome.description !== null &&
        current.description === row.description &&
        (current.aiTrigger === "manual" || current.descriptionSource !== "user");

      await tx
        .update(bookmarks)
        .set({
          ...(describe && { description: outcome.description, descriptionSource: "ai" as const }),
          aiStatus: "done",
          aiError: null,
          aiRanAt: new Date(),
        })
        .where(where);
      await tx
        .update(aiIntegrations)
        .set({ lastError: null, lastErrorAt: null })
        .where(
          and(eq(aiIntegrations.workspaceId, workspaceId), isNotNull(aiIntegrations.lastError)),
        );
    });
  }

  function pump() {
    while (running.size < CONCURRENCY) {
      const job = queue.shift();
      if (!job) return;
      queued.delete(job.bookmarkId);
      const promise: Promise<void> = run(job)
        .catch((error) => log?.warn({ error: String(error) }, "AI job failed"))
        .finally(() => {
          running.delete(promise);
          pump();
        });
      running.add(promise);
    }
  }

  function enqueue(job: FetchedForAi) {
    if (queued.has(job.bookmarkId)) return;
    queued.add(job.bookmarkId);
    queue.push(job);
    pump();
  }
  metadata.onFetchedForAi(enqueue);

  return {
    async endpointProblem(baseUrl: string) {
      try {
        await checkedAddresses(new URL(baseUrl), resolve, await allowedEntries(db));
        return null;
      } catch (error) {
        if (error instanceof DestinationError) return error.reason;
        throw error;
      }
    },
    /**
     * Column values for a bookmark that is being created: `pending` if the collection's
     * integration runs automatically for new links, nothing otherwise. The run starts once the
     * metadata fetch scheduled for the new bookmark is done.
     */
    async autoRunValues(workspaceId: string) {
      const integration = await integrationOf(workspaceId);
      return active(integration) && integration.auto
        ? { aiStatus: "pending" as const, aiTrigger: "auto" as const }
        : {};
    },

    /** Whether manual runs are possible in the collection. */
    async isActive(workspaceId: string) {
      return active(await integrationOf(workspaceId));
    },

    /**
     * Runs the AI for bookmarks known to belong to the workspace, asked for by a person. The page
     * is read again first (same rules as "read page again"); the run follows.
     */
    async request(workspaceId: string, bookmarkIds: readonly string[]) {
      if (bookmarkIds.length === 0) return;
      await db
        .update(bookmarks)
        .set({
          aiStatus: "pending",
          aiTrigger: "manual",
          aiError: null,
          metadataStatus: "pending",
          metadataFetchedAt: null,
        })
        .where(
          and(eq(bookmarks.workspaceId, workspaceId), inArray(bookmarks.id, [...bookmarkIds])),
        );
      for (const id of bookmarkIds) metadata.schedule(workspaceId, id);
    },

    /** Switched off or deleted: waiting runs are dropped (`ai_status` back to none). */
    async dropPending(workspaceId: string) {
      await db
        .update(bookmarks)
        .set({ aiStatus: null, aiTrigger: null })
        .where(and(eq(bookmarks.workspaceId, workspaceId), eq(bookmarks.aiStatus, "pending")));
    },

    /**
     * After a start: runs that were waiting need the page text again, which only the metadata
     * fetch provides. Marks their pages for reading; `metadata.resumePending()` does the rest.
     */
    async resumePending() {
      await db
        .update(bookmarks)
        .set({ metadataStatus: "pending" })
        .where(and(eq(bookmarks.aiStatus, "pending"), ne(bookmarks.metadataStatus, "pending")));
    },

    /** One small request with the saved settings; the outcome is also kept as the last error. */
    async test(workspaceId: string): Promise<{ ok: true } | { ok: false; error: string }> {
      const integration = await integrationOf(workspaceId);
      if (!integration) return { ok: false, error: "not configured" };
      let error: string | null = null;
      try {
        const content = await chatCompletion({
          endpoint: endpointOf(integration),
          messages: [
            {
              role: "system",
              content: 'Answer with the JSON object {"ok": true} and nothing else.',
            },
            { role: "user", content: "Connection test" },
          ],
          fetch,
          resolve,
          entries: await allowedEntries(db),
          timeoutMs: Math.min(timeoutMs, 60_000),
        });
        const parsed = parseAiAnswer(content, testInput, new Map());
        if (!parsed.ok) error = "the model answers, but not with a JSON object";
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
      if (error) {
        await recordError(workspaceId, error);
        return { ok: false, error };
      }
      await db
        .update(aiIntegrations)
        .set({ lastError: null, lastErrorAt: null })
        .where(eq(aiIntegrations.workspaceId, workspaceId));
      return { ok: true };
    },

    /** Resolves when nothing is queued or running (for tests). */
    async idle() {
      while (queue.length > 0 || running.size > 0) await Promise.allSettled([...running]);
    },
  };
}

/** For the connection test: any JSON object is a valid answer when every feature is off. */
const testInput: AiInput = {
  url: "",
  title: "",
  description: null,
  pageText: null,
  pageRead: false,
  currentTags: [],
  currentCategoryId: null,
  collectionTags: [],
  categories: [],
  dismissedMoves: [],
  dismissedNames: [],
  features: { tags: false, categories: false, description: false, allowNewTags: false },
  language: null,
  hints: null,
};

export type AiService = ReturnType<typeof createAiService>;
