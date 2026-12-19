/**
 * Loads the demo data set (dataset.ts) into an empty instance. Everything goes through the API,
 * so the data obeys the same rules as data a person enters. Only what the API cannot do (e.g.
 * state an import or a background job would leave) is written directly through `db`.
 */
import { SINGLE_PERSON_MODE } from "@cats-bookmarking/core";
import { and, eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { aiIntegrations, aiSuggestions, bookmarks } from "../db/schema.ts";
import type { DemoAi, DemoDataset, DemoWorkspace } from "./dataset.ts";

/** What the seed needs from a client: requests to `/api/…` with a session. */
export interface ApiClient {
  request(method: string, path: string, body?: unknown): Promise<Response>;
}

interface FetchApp {
  request(
    input: string,
    init: RequestInit,
    env: { incoming: { socket: { remoteAddress: string } } },
  ): Response | Promise<Response>;
}

/** A browser-like client with a cookie jar that talks to the app in-process (no HTTP server). */
export class InProcessClient implements ApiClient {
  readonly #app: FetchApp;
  readonly #origin: string;
  readonly #cookies = new Map<string, string>();

  constructor(app: FetchApp, appUrl: string) {
    this.#app = app;
    this.#origin = new URL(appUrl).origin;
  }

  async request(method: string, path: string, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = { origin: this.#origin };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (this.#cookies.size > 0) {
      headers.cookie = [...this.#cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    }
    const res = await this.#app.request(
      `/api${path}`,
      { method, headers, ...(body !== undefined && { body: JSON.stringify(body) }) },
      { incoming: { socket: { remoteAddress: "127.0.0.1" } } },
    );
    for (const line of res.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const eq = pair.indexOf("=");
      const value = pair.slice(eq + 1);
      if (value === "") this.#cookies.delete(pair.slice(0, eq));
      else this.#cookies.set(pair.slice(0, eq), value);
    }
    return res;
  }
}

async function call<T = Record<string, unknown>>(
  client: ApiClient,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const res = await client.request(method, path, body);
  if (!res.ok) {
    throw new Error(
      `demo seed: ${method} ${path} → ${res.status} ${await res.text()}\n${JSON.stringify(body)}`,
    );
  }
  return (await res.json()) as T;
}

export interface SeedSummary {
  workspaces: number;
}

export async function seedDemo({
  db,
  client,
  dataset,
  log = () => {},
  singlePerson = SINGLE_PERSON_MODE,
}: {
  db: Database;
  /** A fresh, logged-out client per call (owner, partner). */
  client: () => ApiClient;
  dataset: DemoDataset;
  today: string;
  log?: (message: string) => void;
  /** Single-person mode: only the owner and the main workspace (docs/platform.md). */
  singlePerson?: boolean;
}): Promise<SeedSummary> {
  const owner = client();
  await call(owner, "POST", "/auth/sign-up/email", dataset.owner);

  if (singlePerson) {
    // The account's workspace exists as soon as the app asks for it; the demo names it. Nobody
    // else is there, so the data set's second person is the owner as well.
    const me = await call<{ workspaces: { id: string }[] }>(owner, "GET", "/me");
    const own = me.workspaces[0];
    if (!own) throw new Error("demo seed: no workspace in single-person mode");
    log(`workspace ${dataset.main.name}`);
    await call(owner, "PATCH", `/workspaces/${own.id}`, { name: dataset.main.name });
    const categories = await seedBookmarks({
      owner,
      partner: owner,
      workspaceId: own.id,
      workspace: dataset.main,
    });
    if (dataset.main.ai) {
      await seedAi({
        db,
        owner,
        workspaceId: own.id,
        ai: dataset.main.ai,
        categoryFor: categories,
      });
    }
    return { workspaces: 1 };
  }

  const main = await createWorkspace(owner, dataset.main, log);
  const second = await createWorkspace(owner, dataset.second, log);

  const invite = await call<{ url: string }>(owner, "POST", `/workspaces/${main.id}/invitations`, {
    role: "editor",
  });
  const partner = client();
  await call(partner, "POST", `/invitations/${invite.url.split("/").pop()}/sign-up`, {
    ...dataset.partner,
  });
  await call(owner, "POST", `/workspaces/${main.id}/invitations`, dataset.invitation);

  // After the partner joined, so their bookmarks carry their name.
  const mainCategories = await seedBookmarks({
    owner,
    partner,
    workspaceId: main.id,
    workspace: dataset.main,
  });
  await seedBookmarks({ owner, partner, workspaceId: second.id, workspace: dataset.second });
  if (dataset.main.ai) {
    await seedAi({
      db,
      owner,
      workspaceId: main.id,
      ai: dataset.main.ai,
      categoryFor: mainCategories,
    });
  }

  return { workspaces: 2 };
}

async function createWorkspace(
  client: ApiClient,
  workspace: DemoWorkspace,
  log: (message: string) => void,
): Promise<{ id: string }> {
  log(`workspace ${workspace.name}`);
  return call<{ id: string }>(client, "POST", "/workspaces", { name: workspace.name });
}

/** One after the other, so the order in the data set is the order in the list. */
async function seedBookmarks({
  owner,
  partner,
  workspaceId,
  workspace,
}: {
  owner: ApiClient;
  partner: ApiClient;
  workspaceId: string;
  workspace: DemoWorkspace;
}) {
  // Category paths ("A/B") become nested categories, created once each.
  const categoryIds = new Map<string, string>();
  async function categoryFor(path: string) {
    let parentId: string | null = null;
    let soFar = "";
    for (const name of path.split("/")) {
      soFar = soFar ? `${soFar}/${name}` : name;
      let known = categoryIds.get(soFar);
      if (!known) {
        known = (
          await call<{ id: string }>(owner, "POST", `/workspaces/${workspaceId}/categories`, {
            name,
            parentId,
          })
        ).id;
        categoryIds.set(soFar, known);
      }
      parentId = known;
    }
    return parentId;
  }

  for (const { by = "owner", category, ...bookmark } of workspace.bookmarks) {
    const client = by === "partner" ? partner : owner;
    const categoryId = category ? await categoryFor(category) : undefined;
    await call(client, "POST", `/workspaces/${workspaceId}/bookmarks`, {
      ...bookmark,
      ...(categoryId && { categoryId }),
    });
  }
  return categoryFor;
}

/**
 * The integration is set up through the API (switched on, but not automatic: the demo has no
 * model). What earlier runs left is written directly, as a background job would.
 */
async function seedAi({
  db,
  owner,
  workspaceId,
  ai,
  categoryFor,
}: {
  db: Database;
  owner: ApiClient;
  workspaceId: string;
  ai: DemoAi;
  categoryFor: (path: string) => Promise<string | null>;
}) {
  // The demo model runs on the owner's machine; private destinations need the instance owner's
  // approval (ADR 0110), just like on a real instance.
  await call(owner, "PUT", "/admin/outbound", { entries: [new URL(ai.baseUrl).hostname] });
  await call(owner, "PUT", `/workspaces/${workspaceId}/ai/settings`, {
    baseUrl: ai.baseUrl,
    model: ai.model,
    enabled: true,
    auto: false,
    tags: true,
    allowNewTags: true,
    categories: true,
    description: true,
    descriptionLanguage: "de",
    hints: "Tags auf Deutsch, im Singular.",
  });
  const idOf = async (url: string) => {
    const [row] = await db
      .select({ id: bookmarks.id })
      .from(bookmarks)
      .where(and(eq(bookmarks.workspaceId, workspaceId), eq(bookmarks.url, url)));
    if (!row) throw new Error(`demo seed: no bookmark ${url}`);
    return row.id;
  };
  for (const { url, description } of ai.described) {
    await db
      .update(bookmarks)
      .set({ description, descriptionSource: "ai", aiStatus: "done", aiTrigger: "manual" })
      .where(eq(bookmarks.id, await idOf(url)));
  }
  for (const suggestion of ai.suggestions) {
    const bookmarkId = await idOf(suggestion.url);
    await db.insert(aiSuggestions).values(
      "category" in suggestion
        ? { bookmarkId, workspaceId, categoryId: await categoryFor(suggestion.category) }
        : {
            bookmarkId,
            workspaceId,
            newName: suggestion.newName,
            newParentId: suggestion.parent ? await categoryFor(suggestion.parent) : null,
          },
    );
  }
  for (const { url, error } of ai.failed) {
    await db
      .update(bookmarks)
      .set({ aiStatus: "failed", aiTrigger: "manual", aiError: error, aiRanAt: new Date() })
      .where(eq(bookmarks.id, await idOf(url)));
    await db
      .update(aiIntegrations)
      .set({ lastError: error, lastErrorAt: new Date() })
      .where(eq(aiIntegrations.workspaceId, workspaceId));
  }
}
