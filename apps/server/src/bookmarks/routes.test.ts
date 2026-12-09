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
});

interface Bookmark {
  id: string;
  url: string;
  title: string;
  description: string | null;
  note: string | null;
  faviconUrl: string | null;
  imageUrl: string | null;
  metadataStatus: "pending" | "done" | "failed";
  createdByName: string | null;
  duplicate: boolean;
}

const base = (workspaceId: string) => `/workspaces/${workspaceId}/bookmarks`;

describe("adding bookmarks", () => {
  it("saves a pasted URL at once, with the address as title and the author", async () => {
    const res = await w.editor.post(base(w.home), { url: "https://www.example.com/a?x=1" });
    expect(res.status).toBe(201);
    expect(await json<Bookmark>(res)).toMatchObject({
      url: "https://www.example.com/a?x=1",
      title: "example.com/a?x=1",
      description: null,
      note: null,
      createdByName: "editor",
      duplicate: false,
    });
    const list = await items<Bookmark>(await w.viewer.get(base(w.home)));
    expect(list.map((b) => b.url)).toEqual(["https://www.example.com/a?x=1"]);
  });

  it("takes title, description and note, and adds a missing scheme", async () => {
    const res = await w.owner.post(base(w.home), {
      url: "example.org/read",
      title: "  A  title ",
      description: "About it",
      note: "  for later ",
    });
    expect(await json<Bookmark>(res)).toMatchObject({
      url: "https://example.org/read",
      title: "A  title",
      description: "About it",
      note: "for later",
    });
  });

  it("rejects URLs that are not http(s)", async () => {
    for (const url of ["javascript:alert(1)", "ftp://x.example", "", "not a url"]) {
      expect((await w.editor.post(base(w.home), { url })).status).toBe(400);
    }
    expect((await w.editor.post(base(w.home), {})).status).toBe(400);
  });

  it("allows duplicates and flags all of them", async () => {
    await w.editor.post(base(w.home), { url: "https://e.com/a?utm_source=x" });
    await w.editor.post(base(w.home), { url: "https://E.com/a/" });
    await w.editor.post(base(w.home), { url: "https://e.com/other" });
    const list = await items<Bookmark>(await w.editor.get(base(w.home)));
    expect(list.map((b) => [b.url, b.duplicate])).toEqual([
      ["https://e.com/other", false],
      ["https://e.com/a/", true],
      ["https://e.com/a?utm_source=x", true],
    ]);
  });

  it("lists the newest first", async () => {
    for (const n of [1, 2, 3]) await w.editor.post(base(w.home), { url: `https://e.com/${n}` });
    const list = await items<Bookmark>(await w.editor.get(base(w.home)));
    expect(list.map((b) => b.url)).toEqual([
      "https://e.com/3",
      "https://e.com/2",
      "https://e.com/1",
    ]);
  });
});

describe("changing and deleting", () => {
  async function saved() {
    return json<Bookmark>(
      await w.editor.post(base(w.home), { url: "https://e.com/a", title: "Old" }),
    );
  }

  it("edits title, description and note, and clears the optional ones", async () => {
    const b = await saved();
    const res = await w.editor.patch(`${base(w.home)}/${b.id}`, {
      title: "New",
      description: "d",
      note: "n",
    });
    expect(await json<Bookmark>(res)).toMatchObject({ title: "New", description: "d", note: "n" });
    const cleared = await w.editor.patch(`${base(w.home)}/${b.id}`, {
      description: "",
      note: null,
    });
    expect(await json<Bookmark>(cleared)).toMatchObject({
      title: "New",
      description: null,
      note: null,
    });
  });

  it("keeps the title when it is sent blank, and changes the URL", async () => {
    const b = await saved();
    const res = await w.editor.patch(`${base(w.home)}/${b.id}`, {
      title: "  ",
      url: "https://e.com/b",
    });
    expect(await json<Bookmark>(res)).toMatchObject({ title: "Old", url: "https://e.com/b" });
    expect((await w.editor.patch(`${base(w.home)}/${b.id}`, { url: "nope nope" })).status).toBe(
      400,
    );
  });

  it("deletes", async () => {
    const b = await saved();
    expect((await w.editor.delete(`${base(w.home)}/${b.id}`)).status).toBe(204);
    expect(await items<Bookmark>(await w.editor.get(base(w.home)))).toEqual([]);
    expect((await w.editor.delete(`${base(w.home)}/${b.id}`)).status).toBe(404);
    expect((await w.editor.delete(`${base(w.home)}/nope`)).status).toBe(404);
  });
});

describe("access", () => {
  it("lets viewers read but not write", async () => {
    const b = await json<Bookmark>(await w.editor.post(base(w.home), { url: "https://e.com/a" }));
    expect((await w.viewer.get(base(w.home))).status).toBe(200);
    expect((await w.viewer.post(base(w.home), { url: "https://e.com/b" })).status).toBe(403);
    expect((await w.viewer.patch(`${base(w.home)}/${b.id}`, { title: "x" })).status).toBe(403);
    expect((await w.viewer.delete(`${base(w.home)}/${b.id}`)).status).toBe(403);
    expect(await items<Bookmark>(await w.owner.get(base(w.home)))).toHaveLength(1);
  });

  it("never shows or touches another collection's bookmarks", async () => {
    const mine = await json<Bookmark>(await w.owner.post(base(w.home), { url: "https://e.com/a" }));
    const theirs = await json<Bookmark>(
      await w.owner.post(base(w.other), { url: "https://e.com/a" }),
    );

    // Not a member: the same 404 as for a collection that doesn't exist.
    expect((await w.outsider.get(base(w.home))).status).toBe(404);
    expect((await w.outsider.post(base(w.home), { url: "https://e.com/x" })).status).toBe(404);

    // Member of "other" only: an id from "home" is unknown there, and duplicates don't cross over.
    const list = await items<Bookmark>(await w.outsider.get(base(w.other)));
    expect(list.map((b) => [b.id, b.duplicate])).toEqual([[theirs.id, false]]);
    expect((await w.owner.patch(`${base(w.other)}/${mine.id}`, { title: "x" })).status).toBe(404);
    expect((await w.owner.delete(`${base(w.other)}/${mine.id}`)).status).toBe(404);
    expect((await items<Bookmark>(await w.owner.get(base(w.home))))[0]?.id).toBe(mine.id);
  });

  it("needs a session", async () => {
    const { createTestApp } = await import("../test/harness.ts");
    const anonymous = createTestApp(database.db).client();
    expect((await anonymous.get(base(w.home))).status).toBe(401);
  });

  it("is deleted with the collection", async () => {
    await w.owner.post(base(w.other), { url: "https://e.com/a" });
    await w.owner.delete(`/workspaces/${w.other}`);
    const rows = await database.client.query("select 1 from bookmarks");
    expect(rows.rows).toEqual([]);
  });
});

describe("page metadata (ADR 0104)", () => {
  const page = `<head><title>Fetched title</title>
    <meta name="description" content="Fetched description">
    <meta property="og:image" content="https://cdn.example.net/cover.png">
    <link rel="icon" href="/icon.png"></head>`;
  const okFetch = (async () =>
    new Response(page, { headers: { "content-type": "text/html" } })) as typeof fetch;

  async function setup(fetch: typeof globalThis.fetch = okFetch) {
    const { client, metadata } = createTestApp(database.db, { fetch });
    const editor = client();
    await editor.signIn("editor@example.com");
    return { editor, metadata };
  }
  const list = async (c: { get: (p: string) => Promise<Response> }) =>
    (await items<Bookmark>(await c.get(base(w.home))))[0] as Bookmark;

  it("saves at once and fills title, description, icon and image afterwards", async () => {
    const { editor, metadata } = await setup();
    const created = await json<Bookmark>(
      await editor.post(base(w.home), { url: "https://e.com/a" }),
    );
    expect(created).toMatchObject({
      title: "e.com/a",
      description: null,
      metadataStatus: "pending",
    });
    await metadata.idle();
    expect(await list(editor)).toMatchObject({
      title: "Fetched title",
      description: "Fetched description",
      faviconUrl: "https://e.com/icon.png",
      imageUrl: "https://cdn.example.net/cover.png",
      metadataStatus: "done",
    });
  });

  it("keeps a title and description the person typed", async () => {
    const { editor, metadata } = await setup();
    await editor.post(base(w.home), {
      url: "https://e.com/a",
      title: "Mine",
      description: "Mine too",
    });
    await metadata.idle();
    expect(await list(editor)).toMatchObject({
      title: "Mine",
      description: "Mine too",
      faviconUrl: "https://e.com/icon.png",
      metadataStatus: "done",
    });
  });

  it("keeps edited fields on refresh and fills the others again", async () => {
    const { editor, metadata } = await setup();
    const b = await json<Bookmark>(await editor.post(base(w.home), { url: "https://e.com/a" }));
    await metadata.idle();
    // The edit dialog sends all fields; only the changed one counts as an edit.
    await editor.patch(`${base(w.home)}/${b.id}`, {
      url: b.url,
      title: "Renamed",
      description: "Fetched description",
      note: "",
    });
    await database.client.query("update bookmarks set description = 'stale', image_url = null");
    const res = await editor.post(`${base(w.home)}/${b.id}/refresh`);
    expect(res.status).toBe(202);
    expect((await json<Bookmark>(res)).metadataStatus).toBe("pending");
    await metadata.idle();
    expect(await list(editor)).toMatchObject({
      title: "Renamed",
      description: "Fetched description",
      imageUrl: "https://cdn.example.net/cover.png",
      metadataStatus: "done",
    });
  });

  it("fetches again when the address changes, and drops what the old page said", async () => {
    let served = page;
    const { editor, metadata } = await setup(
      (async () =>
        new Response(served, { headers: { "content-type": "text/html" } })) as typeof fetch,
    );
    const b = await json<Bookmark>(await editor.post(base(w.home), { url: "https://e.com/a" }));
    await metadata.idle();
    served = "<title>Other page</title>";
    const res = await editor.patch(`${base(w.home)}/${b.id}`, { url: "https://e.com/b" });
    expect(await json<Bookmark>(res)).toMatchObject({
      title: "e.com/b",
      description: null,
      faviconUrl: null,
      imageUrl: null,
      metadataStatus: "pending",
    });
    await metadata.idle();
    expect(await list(editor)).toMatchObject({ title: "Other page", description: null });
  });

  it("marks a bookmark whose page can't be read as failed and keeps it as it is", async () => {
    const { editor, metadata } = await setup(
      (async () => new Response("gone", { status: 404 })) as typeof fetch,
    );
    await editor.post(base(w.home), { url: "https://e.com/a" });
    await metadata.idle();
    expect(await list(editor)).toMatchObject({ title: "e.com/a", metadataStatus: "failed" });
  });

  it("never fetches private addresses", async () => {
    let calls = 0;
    const { client, metadata } = createTestApp(database.db, {
      fetch: (async () => {
        calls += 1;
        return new Response("<title>secret</title>", { headers: { "content-type": "text/html" } });
      }) as typeof fetch,
      resolve: async (host) => (host === "intranet.example" ? ["10.1.2.3"] : ["93.184.216.34"]),
    });
    const editor = client();
    await editor.signIn("editor@example.com");
    await editor.post(base(w.home), { url: "http://intranet.example/wiki" });
    await editor.post(base(w.home), { url: "http://127.0.0.1:3000/" });
    await metadata.idle();
    expect(calls).toBe(0);
    expect(
      (await items<Bookmark>(await editor.get(base(w.home)))).map((b) => b.metadataStatus),
    ).toEqual(["failed", "failed"]);
  });

  it("picks up bookmarks that were not read yet after a restart", async () => {
    const { editor, metadata } = await setup();
    const b = await json<Bookmark>(await editor.post(base(w.home), { url: "https://e.com/a" }));
    await metadata.idle();
    await database.client.query(
      "update bookmarks set metadata_status = 'pending', favicon_url = null",
    );
    await metadata.resumePending();
    await metadata.idle();
    expect((await list(editor)).faviconUrl).toBe("https://e.com/icon.png");
    expect(b.id).toBeTruthy();
  });

  it("lets only editors refresh, and only inside the collection", async () => {
    const { editor, metadata } = await setup();
    const b = await json<Bookmark>(await editor.post(base(w.home), { url: "https://e.com/a" }));
    await metadata.idle();
    expect((await w.viewer.post(`${base(w.home)}/${b.id}/refresh`)).status).toBe(403);
    expect((await w.owner.post(`${base(w.other)}/${b.id}/refresh`)).status).toBe(404);
    expect((await w.owner.post(`${base(w.home)}/nope/refresh`)).status).toBe(404);
  });
});

describe("searching", () => {
  const add = (body: Record<string, unknown>) => w.editor.post(base(w.home), body);
  const search = async (q: string, client = w.viewer, workspaceId = w.home) =>
    (
      await items<Bookmark>(await client.get(`${base(workspaceId)}?q=${encodeURIComponent(q)}`))
    ).map((b) => b.title);

  beforeEach(async () => {
    await add({
      url: "https://www.example.com/pasta",
      title: "Pasta carbonara",
      description: "Das klassische Rezept",
      note: "Zum Nachkochen",
      tags: ["Kochen", "Italien"],
    });
    await add({
      url: "https://blog.rust-lang.org/news",
      title: "Rust news",
      description: "Updates about the compiler",
      tags: ["dev"],
    });
    await add({ url: "https://other.org/rust", title: "Rusty nails", tags: ["dev", "kochen"] });
  });

  it("finds words in title, description, note and tags, as a prefix", async () => {
    expect(await search("carbon")).toEqual(["Pasta carbonara"]);
    expect(await search("compiler")).toEqual(["Rust news"]);
    expect(await search("nachkoch")).toEqual(["Pasta carbonara"]);
    expect(await search("ital")).toEqual(["Pasta carbonara"]);
  });

  it("stems German and English words", async () => {
    expect(await search("Rezepte")).toEqual(["Pasta carbonara"]);
    expect(await search("update")).toEqual(["Rust news"]);
  });

  it("finds parts of the URL and domains, and requires every word", async () => {
    expect(await search("rust-lang")).toEqual(["Rust news"]);
    expect(await search("example.com/pas")).toEqual(["Pasta carbonara"]);
    expect(await search("rust other")).toEqual(["Rusty nails"]);
    expect(await search("rust zzz")).toEqual([]);
  });

  it("supports #tag and site: operators, alone and combined", async () => {
    expect(await search("#dev")).toEqual(["Rusty nails", "Rust news"]);
    expect(await search("#KOCHEN")).toEqual(["Rusty nails", "Pasta carbonara"]);
    expect(await search("#dev #kochen")).toEqual(["Rusty nails"]);
    expect(await search("#dev")).not.toContain("Pasta carbonara");
    expect(await search("site:example.com")).toEqual(["Pasta carbonara"]);
    expect(await search("site:rust-lang.org")).toEqual(["Rust news"]);
    expect(await search("site:lang.org")).toEqual([]);
    expect(await search("site:other.org #dev rust")).toEqual(["Rusty nails"]);
  });

  it("treats a half-typed operator and special characters harmlessly", async () => {
    expect((await search("#")).length).toBe(3);
    expect((await search("site:")).length).toBe(3);
    expect(await search("100%")).toEqual([]);
    expect(await search("a' & !|(:*")).toEqual([]);
  });

  it("lists everything newest first without a query", async () => {
    expect(await search("")).toEqual(["Rusty nails", "Rust news", "Pasta carbonara"]);
  });

  it("stays inside the collection and the role's reach", async () => {
    await w.owner.post(base(w.other), { url: "https://rust.example/x", title: "Rust elsewhere" });
    expect(await search("rust")).not.toContain("Rust elsewhere");
    expect(await search("rust", w.owner, w.other)).toEqual(["Rust elsewhere"]);
    expect((await w.outsider.get(`${base(w.home)}?q=rust`)).status).toBe(404);
  });

  it("follows edits to title and tags", async () => {
    const [first] = await items<Bookmark>(await w.viewer.get(base(w.home)));
    await w.editor.patch(`${base(w.home)}/${first?.id}`, { title: "Zebra", tags: ["streifen"] });
    expect(await search("zebra")).toEqual(["Zebra"]);
    expect(await search("#streifen")).toEqual(["Zebra"]);
    expect(await search("#dev")).toEqual(["Rust news"]);
  });

  it("answers quickly with 10,000 bookmarks", async () => {
    await database.client.query(
      `insert into bookmarks (workspace_id, url, normalized_url, title, description)
       select $1, 'https://site' || (i % 200) || '.example/page' || i, 'n' || i,
              'Bookmark number ' || i, 'Some text about topic' || (i % 50)
       from generate_series(1, 10000) as i`,
      [w.home],
    );
    const started = performance.now();
    const found = await json<{ items: Bookmark[]; total: number }>(
      await w.viewer.get(`${base(w.home)}?q=topic3+site:site3.example`),
    );
    const took = performance.now() - started;
    expect(found.total).toBe(50);
    expect(found.items).toHaveLength(24);
    // The target is ~100 ms on small hardware; PGlite (WebAssembly) is several times slower.
    expect(took).toBeLessThan(1500);
  });
});

describe("pages", () => {
  const page = async (query = "", client = w.viewer, workspaceId = w.home) =>
    json<{ items: Bookmark[]; total: number; page: number; pageSize: number }>(
      await client.get(`${base(workspaceId)}?${query}`),
    );
  const insert = (count: number, workspaceId = w.home, categoryId: string | null = null) =>
    database.client.query(
      `insert into bookmarks (workspace_id, category_id, url, normalized_url, title, created_at)
       select $1, $2, 'https://site.example/' || i, 'n' || i, 'Bookmark ' || i,
              now() - make_interval(secs => i)
       from generate_series(1, $3::int) as i`,
      [workspaceId, categoryId, count],
    );

  it("returns 24 bookmarks per page, newest first, with the total", async () => {
    await insert(60);
    const first = await page();
    expect(first).toMatchObject({ total: 60, page: 1, pageSize: 24 });
    expect(first.items).toHaveLength(24);
    expect(first.items[0]?.title).toBe("Bookmark 1");
    const third = await page("page=3");
    expect(third.items.map((b) => b.title)).toEqual(
      Array.from({ length: 12 }, (_, i) => `Bookmark ${49 + i}`),
    );
    const titles = [...first.items, ...(await page("page=2")).items, ...third.items];
    expect(new Set(titles.map((b) => b.id)).size).toBe(60);
  });

  it("is an empty page beyond the last one, and 400 for a page that is no number", async () => {
    await insert(5);
    expect(await page("page=2")).toMatchObject({ items: [], total: 5, page: 2 });
    expect((await w.viewer.get(`${base(w.home)}?page=0`)).status).toBe(400);
    expect((await w.viewer.get(`${base(w.home)}?page=x`)).status).toBe(400);
  });

  it("filters by category (with its subcategories), inbox and tags before cutting the page", async () => {
    const make = async (name: string, parentId?: string) =>
      json<{ id: string }>(
        await w.owner.post(`/workspaces/${w.home}/categories`, { name, parentId }),
      );
    const parent = await make("Parent");
    const child = await make("Child", parent.id);
    await insert(30, w.home, parent.id);
    await insert(1, w.home, child.id);
    await insert(2);
    await w.editor.post(base(w.home), { url: "https://tagged.example/", tags: ["Kochen"] });
    await w.editor.post(base(w.home), {
      url: "https://tagged.example/2",
      tags: ["kochen", "Italien"],
      categoryId: child.id,
    });

    expect((await page(`category=${parent.id}`)).total).toBe(32);
    expect((await page(`category=${parent.id}`)).items).toHaveLength(24);
    expect((await page(`category=${child.id}`)).total).toBe(2);
    expect((await page("category=none")).total).toBe(3);
    expect((await page("tag=KOCHEN")).total).toBe(2);
    expect((await page("tag=kochen&tag=italien")).total).toBe(1);
    expect((await page(`category=${child.id}&tag=kochen`)).total).toBe(1);
    expect((await page(`category=${parent.id}&q=tagged`)).total).toBe(1);
    // Another collection's or an unknown category matches nothing here.
    expect((await page("category=00000000-0000-4000-8000-000000000000")).total).toBe(0);
    expect((await w.viewer.get(`${base(w.home)}?category=nope`)).status).toBe(400);
  });

  it("pages through search results", async () => {
    await insert(30);
    const found = await page("q=bookmark&page=2");
    expect(found).toMatchObject({ total: 30, page: 2 });
    expect(found.items).toHaveLength(6);
  });

  it("flags duplicates whatever the list is filtered by", async () => {
    const category = await json<{ id: string }>(
      await w.owner.post(`/workspaces/${w.home}/categories`, { name: "Shelf" }),
    );
    await w.editor.post(base(w.home), { url: "https://twice.example/" });
    await w.editor.post(base(w.home), { url: "https://twice.example/", categoryId: category.id });
    const filtered = await page(`category=${category.id}`);
    expect(filtered.items.map((b) => b.duplicate)).toEqual([true]);
  });

  it("counts all and unsorted bookmarks of the collection only", async () => {
    await insert(30);
    await insert(4, w.other);
    const category = await json<{ id: string }>(
      await w.owner.post(`/workspaces/${w.home}/categories`, { name: "Shelf" }),
    );
    await w.editor.post(base(w.home), { url: "https://a.example/", categoryId: category.id });
    expect(await json(await w.viewer.get(`${base(w.home)}/counts`))).toEqual({
      all: 31,
      inbox: 30,
    });
    expect((await w.outsider.get(`${base(w.home)}/counts`)).status).toBe(404);
  });
});
