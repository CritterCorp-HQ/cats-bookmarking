import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestApp, createTestDatabase } from "../test/harness.ts";
import { createWorld, items, json, type World } from "../test/world.ts";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let w: World;
beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(() => database.close());
beforeEach(async () => {
  await database.reset();
  w = await createWorld(database);
  expect((await w.owner.put("/admin/outbound", { entries: ["127.0.0.1"] })).status).toBe(200);
});

interface Bookmark {
  id: string;
  title: string;
  description: string | null;
  descriptionSource: "page" | "ai" | "user";
  note: string | null;
  categoryId: string | null;
  tags: string[];
  aiStatus: "pending" | "done" | "failed" | null;
  aiError: string | null;
}

interface Settings {
  integration: {
    baseUrl: string;
    hasApiKey: boolean;
    model: string;
    enabled: boolean;
    lastError: string | null;
    lastErrorAt: string | null;
  } | null;
  dismissals: number;
}

const page = `<html><head><title>Sourdough bread</title>
  <meta name="description" content="All about bread"></head>
  <body><nav>Menu</nav><p>Flour, water and salt.</p><script>tracking()</script></body></html>`;
const pageFetch = (async () =>
  new Response(page, { headers: { "content-type": "text/html" } })) as typeof fetch;

const completion = (content: unknown) =>
  new Response(
    JSON.stringify({
      choices: [
        { message: { content: typeof content === "string" ? content : JSON.stringify(content) } },
      ],
    }),
    { headers: { "content-type": "application/json" } },
  );

interface Call {
  url: string;
  headers: Record<string, string>;
  body: {
    model: string;
    response_format: unknown;
    messages: { role: string; content: string }[];
  };
}

/** An app whose page fetch serves `page` and whose model answers what `answer` returns. */
async function setup({ fetch = pageFetch }: { fetch?: typeof globalThis.fetch } = {}) {
  const calls: Call[] = [];
  let answer: (call: Call) => Response | Promise<Response> = () => completion({});
  const aiFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: JSON.parse(String(init?.body)),
    };
    calls.push(call);
    return answer(call);
  }) as typeof globalThis.fetch;
  const app = createTestApp(database.db, { fetch, aiFetch });
  const sign = async (email: string) => {
    const client = app.client();
    await client.signIn(email);
    return client;
  };
  return {
    app,
    calls,
    answer: (next: typeof answer) => {
      answer = next;
    },
    owner: await sign("owner@example.com"),
    editor: await sign("editor@example.com"),
    viewer: await sign("viewer@example.com"),
  };
}

const ai = (workspaceId: string, path = "") => `/workspaces/${workspaceId}/ai${path}`;
const bookmarksPath = (workspaceId: string) => `/workspaces/${workspaceId}/bookmarks`;

const settings = {
  baseUrl: "http://127.0.0.1:11434/v1/",
  apiKey: "sk-secret-key",
  model: "llama3.2",
  enabled: true,
  tags: true,
  categories: true,
  description: true,
  auto: true,
  allowNewTags: true,
  descriptionLanguage: null as string | null,
  hints: null as string | null,
};

type Client = Awaited<ReturnType<typeof setup>>["owner"];

async function configure(owner: Client, overrides: Partial<typeof settings> = {}) {
  const res = await owner.put(ai(w.home, "/settings"), { ...settings, ...overrides });
  expect(res.status).toBe(200);
  return json<Settings>(res);
}

async function listBookmarks(client: Client) {
  return items<Bookmark>(await client.get(bookmarksPath(w.home)));
}

async function bookmark(client: Client, id: string) {
  return (await listBookmarks(client)).find((b) => b.id === id) as Bookmark;
}

async function createCategory(client: Client, name: string, parentId: string | null = null) {
  return json<{ id: string }>(
    await client.post(`/workspaces/${w.home}/categories`, { name, parentId }),
  );
}

describe("the integration's settings", () => {
  it("is configured by owners only, and never returns the API key", async () => {
    const { owner, editor, viewer } = await setup();
    expect((await editor.put(ai(w.home, "/settings"), settings)).status).toBe(403);
    expect((await viewer.get(ai(w.home, "/settings"))).status).toBe(403);
    expect((await editor.get(ai(w.home, "/settings"))).status).toBe(403);

    const saved = await configure(owner);
    expect(saved.integration).toMatchObject({
      baseUrl: "http://127.0.0.1:11434/v1",
      hasApiKey: true,
      model: "llama3.2",
    });
    const text = JSON.stringify(await json(await owner.get(ai(w.home, "/settings"))));
    expect(text).not.toContain("sk-secret-key");
    const stored = await database.client.query<{ api_key: string }>(
      "select api_key from ai_integrations",
    );
    expect(stored.rows[0]?.api_key).toMatch(/^v1\./);
    expect(stored.rows[0]?.api_key).not.toContain("sk-secret-key");
  });

  it("keeps the key when it is left out and removes it when cleared", async () => {
    const { owner } = await setup();
    await configure(owner);
    const { apiKey: _, ...withoutKey } = settings;
    let res = await owner.put(ai(w.home, "/settings"), { ...withoutKey, model: "other" });
    expect((await json<Settings>(res)).integration).toMatchObject({
      hasApiKey: true,
      model: "other",
    });
    res = await owner.put(ai(w.home, "/settings"), { ...settings, apiKey: null });
    expect((await json<Settings>(res)).integration?.hasApiKey).toBe(false);
  });

  it("rejects addresses that are not http(s)", async () => {
    const { owner } = await setup();
    for (const baseUrl of ["file:///etc/passwd", "localhost:11434", "http://user:pw@host/v1"]) {
      expect((await owner.put(ai(w.home, "/settings"), { ...settings, baseUrl })).status).toBe(400);
    }
  });

  it("belongs to its collection only", async () => {
    const { owner } = await setup();
    await configure(owner);
    expect(
      (await json<Settings>(await owner.get(ai(w.other, "/settings")))).integration,
    ).toBeNull();
    expect((await w.outsider.get(ai(w.home, "/settings"))).status).toBe(404);
    expect((await w.outsider.get(ai(w.home))).status).toBe(404);
  });

  it("tests the connection, also on a private address, and keeps the last error", async () => {
    const { owner, calls, answer } = await setup();
    await configure(owner);
    answer(() => completion({ ok: true }));
    expect(await json(await owner.post(ai(w.home, "/test")))).toEqual({ ok: true });
    expect(calls[0]?.url).toBe("http://127.0.0.1:11434/v1/chat/completions");
    expect(calls[0]?.headers.authorization).toBe("Bearer sk-secret-key");

    answer(
      () =>
        new Response(JSON.stringify({ error: { message: "invalid key" } }), {
          status: 401,
          headers: { "content-type": "application/json" },
        }),
    );
    expect(await json(await owner.post(ai(w.home, "/test")))).toEqual({
      ok: false,
      error: "401 – invalid key",
    });
    const view = await json<Settings>(await owner.get(ai(w.home, "/settings")));
    expect(view.integration?.lastError).toBe("401 – invalid key");
    expect(view.integration?.lastErrorAt).toBeTruthy();
    expect((await w.editor.post(ai(w.home, "/test"))).status).toBe(403);
  });

  it("tells editors whether runs are possible", async () => {
    const { owner, editor, viewer } = await setup();
    expect(await json(await editor.get(ai(w.home)))).toEqual({ active: false, suggestions: 0 });
    await configure(owner);
    expect(await json(await editor.get(ai(w.home)))).toEqual({ active: true, suggestions: 0 });
    expect((await viewer.get(ai(w.home))).status).toBe(403);
  });
});

describe("automatic runs", () => {
  it("sorts a new link after its page was read", async () => {
    const { app, owner, editor, calls, answer } = await setup();
    await configure(owner, { hints: "Tags auf Deutsch" });
    const baking = await createCategory(owner, "Backen");
    await editor.post(bookmarksPath(w.home), { url: "https://other.example", tags: ["Rezept"] });
    await app.idle();
    calls.length = 0;
    answer((call) => {
      const user = JSON.parse(call.body.messages[1]?.content ?? "{}");
      const id = user.collection.categories.find((c: { path: string }) => c.path === "Backen").id;
      return completion({
        tags: ["rezept", "Sauerteig"],
        category: { id },
        description: "How to bake sourdough bread.",
      });
    });

    const created = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://bread.example/sourdough" }),
    );
    expect(created.aiStatus).toBe("pending");
    await app.idle();

    expect(calls).toHaveLength(1);
    const call = calls[0] as Call;
    expect(call.url).toBe("http://127.0.0.1:11434/v1/chat/completions");
    expect(call.body.model).toBe("llama3.2");
    expect(call.body.response_format).toEqual({ type: "json_object" });
    expect(call.body.messages[0]?.content).toContain("Tags auf Deutsch");
    const user = JSON.parse(call.body.messages[1]?.content ?? "");
    expect(user.link).toMatchObject({
      url: "https://bread.example/sourdough",
      title: "Sourdough bread",
      pageDescription: "All about bread",
      pageText: "Menu Flour, water and salt.",
    });
    expect(user.collection.tags).toEqual(["Rezept"]);

    expect(await bookmark(editor, created.id)).toMatchObject({
      tags: ["Rezept", "Sauerteig"],
      categoryId: baking.id,
      description: "How to bake sourdough bread.",
      descriptionSource: "ai",
      aiStatus: "done",
      aiError: null,
    });
  });

  it("keeps a description entered while saving and never touches the note", async () => {
    const { app, owner, editor, answer } = await setup();
    await configure(owner);
    answer(() => completion({ description: "From the AI." }));
    const created = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), {
        url: "https://e.com/a",
        description: "Mine",
        note: "my note",
      }),
    );
    await app.idle();
    expect(await bookmark(editor, created.id)).toMatchObject({
      description: "Mine",
      descriptionSource: "user",
      note: "my note",
      aiStatus: "done",
    });
  });

  it("does not run when automatic runs are off, or the integration is paused", async () => {
    const { app, owner, editor, calls } = await setup();
    await configure(owner, { auto: false });
    const a = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://e.com/a" }),
    );
    await configure(owner, { enabled: false });
    const b = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://e.com/b" }),
    );
    await app.idle();
    expect(calls).toEqual([]);
    expect([a.aiStatus, b.aiStatus]).toEqual([null, null]);
  });

  it("is not triggered by changing the address or reading the page again", async () => {
    const { app, owner, editor, calls } = await setup();
    await configure(owner, { auto: false });
    const b = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://e.com/a" }),
    );
    await app.idle();
    await configure(owner);
    await editor.patch(`${bookmarksPath(w.home)}/${b.id}`, { url: "https://e.com/b" });
    await editor.post(`${bookmarksPath(w.home)}/${b.id}/refresh`);
    await app.idle();
    expect(calls).toEqual([]);
  });

  it("uses only URL and title when the page can't be read, and writes no description", async () => {
    const { app, owner, editor, calls, answer } = await setup({
      fetch: (async () => new Response("nope", { status: 500 })) as typeof fetch,
    });
    await configure(owner);
    answer(() => completion({ tags: ["intranet"], description: "Made up." }));
    const created = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://wiki.example/start" }),
    );
    await app.idle();
    const user = JSON.parse(calls[0]?.body.messages[1]?.content ?? "");
    expect(user.link).toMatchObject({ url: "https://wiki.example/start", pageText: null });
    expect(calls[0]?.body.messages[0]?.content).not.toContain('"description"');
    expect(await bookmark(editor, created.id)).toMatchObject({
      tags: ["intranet"],
      description: null,
      aiStatus: "done",
    });
  });

  it("applies nothing from an invalid answer and marks the run as failed", async () => {
    const { app, owner, editor, answer } = await setup();
    await configure(owner);
    answer(() => completion({ tags: ["fine"], category: "c1", description: "x" }));
    const created = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://e.com/a", tags: ["mine"] }),
    );
    await app.idle();
    expect(await bookmark(editor, created.id)).toMatchObject({
      tags: ["mine"],
      description: "All about bread",
      descriptionSource: "page",
      aiStatus: "failed",
      aiError: expect.stringContaining("invalid answer"),
    });
    const view = await json<Settings>(await owner.get(ai(w.home, "/settings")));
    expect(view.integration?.lastError).toContain("invalid answer");
  });

  it("marks a run failed when the model doesn't answer in time", async () => {
    const calls: string[] = [];
    const app = createTestApp(database.db, {
      fetch: pageFetch,
      aiTimeoutMs: 20,
      aiFetch: ((_input: string | URL | Request, init?: RequestInit) => {
        calls.push("called");
        return new Promise((_, reject) =>
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
        );
      }) as typeof fetch,
    });
    const owner = app.client();
    await owner.signIn("owner@example.com");
    await configure(owner);
    const created = await json<Bookmark>(
      await owner.post(bookmarksPath(w.home), { url: "https://e.com/a" }),
    );
    await app.idle();
    expect(await bookmark(owner, created.id)).toMatchObject({
      aiStatus: "failed",
      aiError: "no answer within 0 s",
    });
  });

  it("only adds tags, at most max(5 − existing, 2), and only existing ones if new are off", async () => {
    const { app, owner, editor, answer } = await setup();
    await configure(owner, { allowNewTags: false });
    await editor.post(bookmarksPath(w.home), { url: "https://x.example", tags: ["Brot", "Hefe"] });
    await app.idle();
    answer(() => completion({ tags: ["BROT", "neu", "hefe", "a"] }));
    const created = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), {
        url: "https://e.com/a",
        tags: ["eins", "zwei", "drei", "vier"],
      }),
    );
    await app.idle();
    expect((await bookmark(editor, created.id)).tags).toEqual([
      "Brot",
      "drei",
      "eins",
      "Hefe",
      "vier",
      "zwei",
    ]);
  });

  it("puts approved drop-link entries through the AI, never unapproved ones", async () => {
    const { app, owner, calls, answer } = await setup();
    await configure(owner);
    answer(() => completion({ tags: ["dropped"] }));
    const link = await json<{ url: string }>(await owner.post(`/workspaces/${w.home}/drop-link`));
    const token = link.url.split("/").pop();
    expect(
      (await app.client().post(`/drop/${token}`, { url: "https://dropped.example" })).status,
    ).toBe(202);
    await app.idle();
    expect(calls).toEqual([]);

    const [entry] = await json<{ id: string }[]>(await owner.get(`/workspaces/${w.home}/inbox`));
    const { bookmarkId } = await json<{ bookmarkId: string }>(
      await owner.post(`/workspaces/${w.home}/inbox/${entry?.id}/approve`),
    );
    await app.idle();
    expect(calls).toHaveLength(1);
    expect(await bookmark(owner, bookmarkId)).toMatchObject({
      tags: ["dropped"],
      aiStatus: "done",
    });
  });

  it("drops waiting runs when switched off; what was written stays", async () => {
    const { app, owner, editor, calls, answer } = await setup();
    await configure(owner);
    answer(() => completion({ tags: ["kept"] }));
    const done = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://e.com/a" }),
    );
    await app.idle();
    // Saved but not run yet (as after a restart, before the server picked it up).
    await configure(owner, { auto: false });
    const waiting = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://e.com/b" }),
    );
    await app.idle();
    await database.client.query(
      `update bookmarks set ai_status = 'pending', ai_trigger = 'auto' where id = '${waiting.id}'`,
    );
    expect((await owner.delete(ai(w.home, "/settings"))).status).toBe(204);
    await app.ai.resumePending();
    await app.metadata.resumePending();
    await app.idle();
    expect(calls).toHaveLength(1);
    expect(await bookmark(editor, waiting.id)).toMatchObject({ aiStatus: null, tags: [] });
    expect(await bookmark(editor, done.id)).toMatchObject({ aiStatus: "done", tags: ["kept"] });
  });

  it("picks up waiting runs after a restart, reading the page again", async () => {
    const { owner, editor } = await setup();
    await configure(owner, { auto: false });
    const b = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://e.com/a" }),
    );
    await configure(owner);
    await database.client.query(
      "update bookmarks set ai_status = 'pending', ai_trigger = 'auto', metadata_status = 'done'",
    );
    // A fresh process on the same database.
    const restarted = await setup();
    restarted.answer(() => completion({ tags: ["resumed"] }));
    await restarted.app.ai.resumePending();
    await restarted.app.metadata.resumePending();
    await restarted.app.idle();
    expect(await bookmark(editor, b.id)).toMatchObject({ aiStatus: "done", tags: ["resumed"] });
    const user = JSON.parse(restarted.calls[0]?.body.messages[1]?.content ?? "");
    expect(user.link.pageText).toBe("Menu Flour, water and salt.");
  });
});

describe("manual runs", () => {
  it("are for editors and owners, inside the collection, up to 500 links", async () => {
    const { app, owner, editor, viewer } = await setup();
    await configure(owner, { auto: false });
    const b = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://e.com/a" }),
    );
    await app.idle();
    expect((await viewer.post(ai(w.home, "/run"), { ids: [b.id] })).status).toBe(403);
    expect((await owner.post(ai(w.other, "/run"), { ids: [b.id] })).status).toBe(404);
    expect(
      (
        await editor.post(ai(w.home, "/run"), {
          ids: [b.id, "00000000-0000-4000-8000-000000000000"],
        })
      ).status,
    ).toBe(404);
    const tooMany = Array.from({ length: 501 }, () => b.id);
    expect((await editor.post(ai(w.home, "/run"), { ids: tooMany })).status).toBe(400);
    expect(await bookmark(editor, b.id)).toMatchObject({ aiStatus: null });
  });

  it("refuses when the integration is off", async () => {
    const { app, owner, editor } = await setup();
    const b = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://e.com/a" }),
    );
    await app.idle();
    expect((await editor.post(ai(w.home, "/run"), { ids: [b.id] })).status).toBe(409);
    await configure(owner, { enabled: false });
    expect((await editor.post(ai(w.home, "/run"), { ids: [b.id] })).status).toBe(409);
  });

  it("overwrites any description, also a person's, but never the note", async () => {
    const { app, owner, editor, answer } = await setup();
    await configure(owner, { auto: false });
    const b = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), {
        url: "https://e.com/a",
        description: "Mine",
        note: "note",
      }),
    );
    await app.idle();
    answer(() => completion({ description: "Written by the model." }));
    const res = await editor.post(ai(w.home, "/run"), { ids: [b.id] });
    expect(res.status).toBe(202);
    expect(await json(res)).toEqual({ queued: 1 });
    await app.idle();
    expect(await bookmark(editor, b.id)).toMatchObject({
      description: "Written by the model.",
      descriptionSource: "ai",
      note: "note",
      aiStatus: "done",
    });
  });

  it("can be retried after a failure", async () => {
    const { app, owner, editor, answer } = await setup();
    await configure(owner);
    answer(() => new Response("down", { status: 503 }));
    const b = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://e.com/a" }),
    );
    await app.idle();
    expect(await bookmark(editor, b.id)).toMatchObject({
      aiStatus: "failed",
      aiError: "503 – down",
    });
    answer(() => completion({ tags: ["retried"] }));
    await editor.post(ai(w.home, "/run"), { ids: [b.id] });
    await app.idle();
    expect(await bookmark(editor, b.id)).toMatchObject({
      aiStatus: "done",
      aiError: null,
      tags: ["retried"],
    });
  });
});

describe("description source", () => {
  it("lets the page refresh fill only a page description, never the AI's or a person's", async () => {
    const { app, owner, editor, answer } = await setup();
    await configure(owner);
    answer(() => completion({ description: "AI text." }));
    const b = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://e.com/a" }),
    );
    await app.idle();
    await editor.post(`${bookmarksPath(w.home)}/${b.id}/refresh`);
    await app.idle();
    expect(await bookmark(editor, b.id)).toMatchObject({
      description: "AI text.",
      descriptionSource: "ai",
    });
    await editor.patch(`${bookmarksPath(w.home)}/${b.id}`, { description: "Changed" });
    expect((await bookmark(editor, b.id)).descriptionSource).toBe("user");
  });

  it("drops the AI's description when the address changes", async () => {
    const { app, owner, editor, answer } = await setup();
    await configure(owner);
    answer(() => completion({ description: "AI text." }));
    const b = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://e.com/a" }),
    );
    await app.idle();
    const res = await editor.patch(`${bookmarksPath(w.home)}/${b.id}`, { url: "https://e.com/b" });
    expect(await json(res)).toMatchObject({ description: null, descriptionSource: "page" });
  });
});

describe("category suggestions", () => {
  interface Suggestion {
    bookmarkId: string;
    currentCategoryId: string | null;
    categoryId: string | null;
    newName: string | null;
    newParentId: string | null;
  }
  const suggestions = async (client: Client) =>
    json<Suggestion[]>(await client.get(ai(w.home, "/suggestions")));

  /** The short id the prompt used for a category path. */
  const shortId = (call: Call, path: string) =>
    JSON.parse(call.body.messages[1]?.content ?? "{}").collection.categories.find(
      (c: { path: string }) => c.path === path,
    )?.id;

  it("never moves a categorized link, but suggests a better category", async () => {
    const { app, owner, editor, viewer, answer } = await setup();
    await configure(owner);
    const travel = await createCategory(owner, "Reisen");
    const cooking = await createCategory(owner, "Kochen");
    answer((call) => completion({ category: { id: shortId(call, "Kochen") } }));
    const b = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://e.com/a", categoryId: travel.id }),
    );
    await app.idle();
    expect((await bookmark(editor, b.id)).categoryId).toBe(travel.id);
    expect(await suggestions(editor)).toMatchObject([
      { bookmarkId: b.id, currentCategoryId: travel.id, categoryId: cooking.id, newName: null },
    ]);
    expect(await json(await editor.get(ai(w.home)))).toEqual({ active: true, suggestions: 1 });
    expect((await viewer.get(ai(w.home, "/suggestions"))).status).toBe(403);

    expect(
      (
        await editor.post(ai(w.home, "/suggestions/accept"), {
          bookmarkIds: [b.id],
          target: { categoryId: cooking.id },
        })
      ).status,
    ).toBe(200);
    expect((await bookmark(editor, b.id)).categoryId).toBe(cooking.id);
    expect(await suggestions(editor)).toEqual([]);
  });

  it("suggests a new category and creates it, with an edited name, when accepted", async () => {
    const { app, owner, editor, answer } = await setup();
    await configure(owner);
    const cooking = await createCategory(owner, "Kochen");
    answer((call) =>
      completion({ category: { newName: "Brot", parentId: shortId(call, "Kochen") } }),
    );
    const a = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://e.com/a" }),
    );
    const b = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://e.com/b" }),
    );
    await app.idle();
    expect((await bookmark(editor, a.id)).categoryId).toBeNull();
    expect(await suggestions(editor)).toMatchObject([
      { newName: "Brot", newParentId: cooking.id },
      { newName: "Brot", newParentId: cooking.id },
    ]);
    const res = await editor.post(ai(w.home, "/suggestions/accept"), {
      bookmarkIds: [a.id],
      target: { newName: "Brot & Brötchen", parentId: cooking.id },
    });
    const { categoryId } = await json<{ categoryId: string }>(res);
    const created = (
      await json<{ id: string; name: string; parentId: string }[]>(
        await editor.get(`/workspaces/${w.home}/categories`),
      )
    ).find((c) => c.id === categoryId);
    expect(created).toMatchObject({ name: "Brot & Brötchen", parentId: cooking.id });
    expect((await bookmark(editor, a.id)).categoryId).toBe(categoryId);
    // The other link waiting for the same new category now points at the one just created.
    expect(await suggestions(editor)).toMatchObject([
      { bookmarkId: b.id, categoryId, newName: null },
    ]);
  });

  it("checks every id against the collection", async () => {
    const { app, owner, editor, answer } = await setup();
    await configure(owner);
    answer(() => completion({ category: { newName: "Neu" } }));
    const b = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://e.com/a" }),
    );
    const plain = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://e.com/b" }),
    );
    await app.idle();
    await database.client.query(`delete from ai_suggestions where bookmark_id = '${plain.id}'`);
    const foreign = await json<{ id: string }>(
      await owner.post(`/workspaces/${w.other}/categories`, { name: "Fremd" }),
    );
    const accept = (body: unknown) => editor.post(ai(w.home, "/suggestions/accept"), body);
    expect((await accept({ bookmarkIds: [b.id], target: { categoryId: foreign.id } })).status).toBe(
      404,
    );
    expect(
      (await accept({ bookmarkIds: [b.id], target: { newName: "x", parentId: foreign.id } }))
        .status,
    ).toBe(404);
    // A link without a suggestion can't be "accepted" into anything.
    expect(
      (await accept({ bookmarkIds: [b.id, plain.id], target: { newName: "x", parentId: null } }))
        .status,
    ).toBe(404);
    expect(
      (await owner.post(`/workspaces/${w.other}/ai/suggestions/dismiss`, { bookmarkIds: [b.id] }))
        .status,
    ).toBe(404);
    expect(await suggestions(editor)).toHaveLength(1);
  });

  it("remembers dismissed suggestions, tells the model and filters them", async () => {
    const { app, owner, editor, calls, answer } = await setup();
    await configure(owner);
    const travel = await createCategory(owner, "Reisen");
    await createCategory(owner, "Kochen");
    answer((call) => completion({ category: { id: shortId(call, "Kochen") } }));
    const a = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://e.com/a", categoryId: travel.id }),
    );
    await app.idle();
    expect(
      await json(await editor.post(ai(w.home, "/suggestions/dismiss"), { bookmarkIds: [a.id] })),
    ).toEqual({ dismissed: 1 });

    // Asked again: the model is told, and suggesting it anyway is filtered.
    await editor.post(ai(w.home, "/run"), { ids: [a.id] });
    await app.idle();
    const user = JSON.parse(calls.at(-1)?.body.messages[1]?.content ?? "");
    expect(user.collection.doNotSuggest.categories).toEqual([
      shortId(calls.at(-1) as Call, "Kochen"),
    ]);
    expect(await suggestions(editor)).toEqual([]);

    // A dismissed new name is suppressed collection-wide.
    answer(() => completion({ category: { newName: "Brot" } }));
    const b = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://e.com/b" }),
    );
    await app.idle();
    await editor.post(ai(w.home, "/suggestions/dismiss"), { bookmarkIds: [b.id] });
    answer(() => completion({ category: { newName: "brot" } }));
    const c = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://e.com/c" }),
    );
    await app.idle();
    expect(
      JSON.parse(calls.at(-1)?.body.messages[1]?.content ?? "").collection.doNotSuggest,
    ).toMatchObject({ newCategoryNames: ["Brot"] });
    expect(await suggestions(editor)).toEqual([]);
    expect(c.id).toBeTruthy();

    // Owners can clear the list.
    expect((await json<Settings>(await owner.get(ai(w.home, "/settings")))).dismissals).toBe(2);
    expect((await editor.delete(ai(w.home, "/dismissals"))).status).toBe(403);
    expect((await owner.delete(ai(w.home, "/dismissals"))).status).toBe(204);
    expect((await json<Settings>(await owner.get(ai(w.home, "/settings")))).dismissals).toBe(0);
  });

  it("lapses when the link is moved by hand, deleted, or the target is deleted", async () => {
    const { app, owner, editor, answer } = await setup();
    await configure(owner);
    const travel = await createCategory(owner, "Reisen");
    const cooking = await createCategory(owner, "Kochen");
    const other = await createCategory(owner, "Sonstiges");
    answer((call) => completion({ category: { id: shortId(call, "Kochen") } }));
    const make = async (url: string) =>
      json<Bookmark>(await editor.post(bookmarksPath(w.home), { url, categoryId: travel.id }));
    const moved = await make("https://e.com/a");
    const bulkMoved = await make("https://e.com/b");
    const deleted = await make("https://e.com/c");
    await app.idle();
    expect(await suggestions(editor)).toHaveLength(3);

    await editor.patch(`${bookmarksPath(w.home)}/${moved.id}`, { categoryId: other.id });
    await editor.post(`${bookmarksPath(w.home)}/bulk`, { ids: [bulkMoved.id], categoryId: null });
    await editor.delete(`${bookmarksPath(w.home)}/${deleted.id}`);
    expect(await suggestions(editor)).toEqual([]);

    const again = await make("https://e.com/d");
    await app.idle();
    expect(await suggestions(editor)).toHaveLength(1);
    await editor.delete(`/workspaces/${w.home}/categories/${cooking.id}`);
    expect(await suggestions(editor)).toEqual([]);
    expect(again.id).toBeTruthy();
  });

  it("replaces an open suggestion with a newer run's", async () => {
    const { app, owner, editor, answer } = await setup();
    await configure(owner);
    answer(() => completion({ category: { newName: "Erst" } }));
    const b = await json<Bookmark>(
      await editor.post(bookmarksPath(w.home), { url: "https://e.com/a" }),
    );
    await app.idle();
    answer(() => completion({ category: { newName: "Dann" } }));
    await editor.post(ai(w.home, "/run"), { ids: [b.id] });
    await app.idle();
    expect(await suggestions(editor)).toMatchObject([{ bookmarkId: b.id, newName: "Dann" }]);
  });

  it("keeps open suggestions when the integration is deleted", async () => {
    const { app, owner, editor, answer } = await setup();
    await configure(owner);
    answer(() => completion({ category: { newName: "Neu" } }));
    await editor.post(bookmarksPath(w.home), { url: "https://e.com/a" });
    await app.idle();
    await owner.delete(ai(w.home, "/settings"));
    expect(await suggestions(editor)).toHaveLength(1);
  });
});

it("only the instance owner can grant or revoke local models across collections", async () => {
  const { editor, owner, calls } = await setup();
  const { id } = await json<{ id: string }>(await editor.post("/workspaces", { name: "Mine" }));
  const path = "/admin/outbound";
  expect((await editor.get(path)).status).toBe(403);
  expect((await editor.put(path, { entries: ["10.0.0.0/8"] })).status).toBe(403);
  expect((await owner.put(path, { entries: ["10.0.0.1/33"] })).status).toBe(400);
  const save = (baseUrl: string) => editor.put(ai(id, "/settings"), { ...settings, baseUrl });
  await owner.put(path, { entries: [] });
  for (const url of [
    "http://10.1.2.3",
    "http://[::1]",
    "http://169.254.169.254",
    settings.baseUrl,
    "https://example.org/#",
    "https://example.org/#foo",
  ]) {
    expect((await save(url)).status).toBe(400);
  }
  await owner.put(path, { entries: ["127.0.0.0/8"] });
  expect((await save(settings.baseUrl)).status).toBe(200);
  expect(await json(await editor.post(ai(id, "/test")))).toMatchObject({ ok: true });
  await owner.put(path, { entries: [] });
  expect(await json(await editor.post(ai(id, "/test")))).toMatchObject({ ok: false });
  expect(calls).toHaveLength(1);
});

it("checks DNS again when calling a saved model", async () => {
  let ip = "8.8.8.8";
  let called = false;
  const client = createTestApp(database.db, {
    resolve: async () => [ip],
    aiFetch: async () => {
      called = true;
      return completion({});
    },
  }).client();
  await client.signIn("owner@example.com");
  expect(
    (await client.put(ai(w.home, "/settings"), { ...settings, baseUrl: "https://model.example" }))
      .status,
  ).toBe(200);
  ip = "10.0.0.1";
  expect(await json(await client.post(ai(w.home, "/test")))).toMatchObject({ ok: false });
  expect(called).toBe(false);
});

it.each([
  {
    addresses: ["10.1.1.1"],
    reason: "blocked_address",
    message:
      "Address blocked. Ask the instance owner to allow this destination under System → Internal destinations.",
  },
  {
    addresses: [],
    reason: "unresolvable",
    message: "Cannot resolve the model hostname. Check the base URL and the server's DNS settings.",
  },
])(
  "explains $reason on save, test and in the last error",
  async ({ addresses, reason, message }) => {
    let answers = ["8.8.8.8"];
    const client = createTestApp(database.db, { resolve: async () => answers }).client();
    await client.signIn("owner@example.com");
    const path = ai(w.home, "/settings");
    const save = () => client.put(path, { ...settings, baseUrl: "https://model.example" });
    expect((await save()).status).toBe(200);
    answers = addresses;
    const rejected = await save();
    expect(rejected.status).toBe(400);
    expect(await json(rejected)).toEqual({ error: reason });
    expect(await json(await client.post(ai(w.home, "/test")))).toEqual({
      ok: false,
      error: message,
    });
    expect((await json<Settings>(await client.get(path))).integration?.lastError).toBe(message);
  },
);
