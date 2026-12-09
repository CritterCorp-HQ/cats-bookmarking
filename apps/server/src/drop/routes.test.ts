import { MAX_DROP_INBOX } from "@cats-bookmarking/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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

const page = "<html><head><title>Dropped page</title></head></html>";
const fetchSpy = vi.fn(
  async () => new Response(page, { headers: { "content-type": "text/html" } }),
);

/** The same database, with an app whose outgoing requests are recorded. */
async function setup() {
  fetchSpy.mockClear();
  const app = createTestApp(database.db, { fetch: fetchSpy as unknown as typeof fetch });
  const anonymous = app.client();
  const owner = app.client();
  await owner.signIn("owner@example.com");
  return { app, anonymous, owner };
}

async function createLink(owner: { post: (path: string) => Promise<Response> }, home: string) {
  const res = await owner.post(`/workspaces/${home}/drop-link`);
  expect(res.status).toBe(201);
  const { url } = await json<{ url: string }>(res);
  expect(url).toMatch(/^http:\/\/localhost:3000\/drop\/[A-Za-z0-9_-]{43}$/);
  return url.split("/").pop() as string;
}

const expireRateLimit = () =>
  database.client.exec("update drop_links set last_submission_at = now() - interval '2 minutes'");
const rows = async (table: string) =>
  (await database.client.query(`select * from ${table}`)).rows as Record<string, unknown>[];

describe("managing the drop link", () => {
  it("is for owners only", async () => {
    const { owner } = await setup();
    const path = `/workspaces/${w.home}/drop-link`;
    for (const person of [w.editor, w.viewer, w.outsider]) {
      expect((await person.get(path)).status).toBe(person === w.outsider ? 404 : 403);
      expect((await person.post(path)).status).toBe(person === w.outsider ? 404 : 403);
      expect((await person.delete(path)).status).toBe(person === w.outsider ? 404 : 403);
    }
    expect(await json(await owner.get(path))).toEqual({ active: false });
  });

  it("creates, replaces and disables the link; the old token stops working at once", async () => {
    const { owner, anonymous } = await setup();
    const first = await createLink(owner, w.home);
    expect((await anonymous.get(`/drop/${first}`)).status).toBe(200);

    const second = await createLink(owner, w.home);
    expect(second).not.toBe(first);
    expect((await anonymous.get(`/drop/${first}`)).status).toBe(404);
    expect((await anonymous.post(`/drop/${first}`, { url: "https://a.example" })).status).toBe(404);
    expect((await anonymous.get(`/drop/${second}`)).status).toBe(200);
    expect(await json(await owner.get(`/workspaces/${w.home}/drop-link`))).toMatchObject({
      active: true,
    });

    expect((await owner.delete(`/workspaces/${w.home}/drop-link`)).status).toBe(204);
    expect((await anonymous.get(`/drop/${second}`)).status).toBe(404);
    expect(await json(await owner.get(`/workspaces/${w.home}/drop-link`))).toEqual({
      active: false,
    });
  });

  it("stores only the hash of the token", async () => {
    const { owner } = await setup();
    const token = await createLink(owner, w.home);
    const [row] = await rows("drop_links");
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row?.token_hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("dropping a link without a session", () => {
  it("accepts a URL and a note, and tells nothing about the collection", async () => {
    const { owner, anonymous } = await setup();
    const token = await createLink(owner, w.home);
    await owner.post(`/workspaces/${w.home}/bookmarks`, { url: "https://known.example/" });
    fetchSpy.mockClear();

    const res = await anonymous.post(`/drop/${token}`, {
      url: "https://known.example/",
      note: "from the library PC",
    });
    expect(res.status).toBe(202);
    const body = await res.text();
    expect(JSON.parse(body)).toEqual({ ok: true });
    for (const secret of ["Home", "known.example", w.home]) expect(body).not.toContain(secret);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.getSetCookie()).toEqual([]);

    const check = await anonymous.get(`/drop/${token}`);
    expect(await check.text()).toBe('{"ok":true}');
  });

  it("answers wrong, malformed and disabled tokens like an unknown one", async () => {
    const { owner, anonymous } = await setup();
    const token = await createLink(owner, w.home);
    await owner.delete(`/workspaces/${w.home}/drop-link`);
    const answers = [];
    for (const t of [token, "nope", "x".repeat(500), "A".repeat(43)]) {
      for (const res of [
        await anonymous.get(`/drop/${t}`),
        await anonymous.post(`/drop/${t}`, { url: "https://a.example" }),
        await anonymous.post(`/drop/${t}`, { url: "not a url" }),
      ]) {
        answers.push([res.status, await res.text()]);
      }
    }
    expect(new Set(answers.map((a) => JSON.stringify(a)))).toEqual(
      new Set([JSON.stringify([404, '{"error":"not_found"}'])]),
    );
  });

  it("validates strictly and keeps nothing for a bad submission", async () => {
    const { owner, anonymous } = await setup();
    const token = await createLink(owner, w.home);
    const bad = [
      { url: "javascript:alert(1)" },
      { url: "ftp://x.example" },
      { url: "" },
      { url: "a b c" },
      { url: `https://x.example/${"a".repeat(2100)}` },
      { url: "https://x.example", note: "n".repeat(1001) },
      { url: 5 },
      {},
    ];
    for (const body of bad) {
      expect((await anonymous.post(`/drop/${token}`, body)).status).toBe(400);
    }
    expect(await rows("drop_submissions")).toEqual([]);
    // A rejected submission doesn't use up the minute.
    expect((await anonymous.post(`/drop/${token}`, { url: "https://ok.example" })).status).toBe(
      202,
    );
  });

  it("allows one submission a minute per token, from any address", async () => {
    const { app, owner } = await setup();
    const token = await createLink(owner, w.home);
    const a = app.client({ peer: "10.0.0.1" });
    const b = app.client({ peer: "10.0.0.2" });
    expect((await a.post(`/drop/${token}`, { url: "https://one.example" })).status).toBe(202);
    const limited = await b.post(`/drop/${token}`, { url: "https://two.example" });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
    expect((await a.post(`/drop/${token}`, { url: "https://two.example" })).status).toBe(429);
    expect(await rows("drop_submissions")).toHaveLength(1);

    await expireRateLimit();
    expect((await b.post(`/drop/${token}`, { url: "https://two.example" })).status).toBe(202);
  });

  it("claims the slot atomically when requests arrive together", async () => {
    const { app, owner } = await setup();
    const token = await createLink(owner, w.home);
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        app.client().post(`/drop/${token}`, { url: `https://p${i}.example` }),
      ),
    );
    expect(results.filter((r) => r.status === 202)).toHaveLength(1);
    expect(await rows("drop_submissions")).toHaveLength(1);
  });

  it("refuses new links when the inbox is full", async () => {
    const { owner, anonymous } = await setup();
    const token = await createLink(owner, w.home);
    await database.client.query(
      `insert into drop_submissions (workspace_id, url) select $1, 'https://f.example/' || g from generate_series(1, ${MAX_DROP_INBOX}) g`,
      [w.home],
    );
    await expireRateLimit();
    expect((await anonymous.post(`/drop/${token}`, { url: "https://more.example" })).status).toBe(
      429,
    );
  });

  it("makes no outgoing request for an unapproved link", async () => {
    const { owner, anonymous } = await setup();
    const token = await createLink(owner, w.home);
    await anonymous.post(`/drop/${token}`, { url: "https://dropped.example/page" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await rows("bookmarks")).toEqual([]);
  });

  it("keeps dropped links out of the bookmark list", async () => {
    const { owner, anonymous } = await setup();
    const token = await createLink(owner, w.home);
    await anonymous.post(`/drop/${token}`, { url: "https://dropped.example/page" });
    expect(await items(await owner.get(`/workspaces/${w.home}/bookmarks`))).toEqual([]);
  });

  it("keeps dropped links out of the search until a member approves them", async () => {
    const { owner, anonymous } = await setup();
    const token = await createLink(owner, w.home);
    await anonymous.post(`/drop/${token}`, { url: "https://dropped.example/page", note: "zebra" });
    const search = async (q: string) =>
      await items<unknown>(await owner.get(`/workspaces/${w.home}/bookmarks?q=${q}`));
    for (const q of ["dropped", "zebra", "site:dropped.example"])
      expect(await search(q)).toEqual([]);
    const inboxPath = `/workspaces/${w.home}/inbox`;
    const [entry] = await json<{ id: string }[]>(await owner.get(inboxPath));
    await owner.post(`${inboxPath}/${entry?.id}/approve`);
    expect(await search("zebra")).toHaveLength(1);
  });

  it("goes with the collection", async () => {
    const { owner, anonymous } = await setup();
    const token = await createLink(owner, w.home);
    await anonymous.post(`/drop/${token}`, { url: "https://dropped.example/page" });
    expect((await owner.delete(`/workspaces/${w.home}`)).status).toBe(204);
    expect(await rows("drop_links")).toEqual([]);
    expect(await rows("drop_submissions")).toEqual([]);
    expect((await anonymous.get(`/drop/${token}`)).status).toBe(404);
  });
});

describe("the inbox", () => {
  async function dropOne(url = "https://dropped.example/page", note?: string) {
    const ctx = await setup();
    const token = await createLink(ctx.owner, w.home);
    await ctx.anonymous.post(`/drop/${token}`, { url, ...(note && { note }) });
    return ctx;
  }
  const inbox = `/workspaces/${"HOME"}/inbox`;
  const path = (suffix = "") => inbox.replace("HOME", w.home) + suffix;

  it("is for editors and owners", async () => {
    await dropOne();
    expect((await w.viewer.get(path())).status).toBe(403);
    expect((await w.outsider.get(path())).status).toBe(404);
    for (const person of [w.owner, w.editor]) {
      const list = await json<{ url: string; note: string | null }[]>(await person.get(path()));
      expect(list).toMatchObject([{ url: "https://dropped.example/page", note: null }]);
    }
  });

  it("approves an entry into a bookmark and only then reads the page", async () => {
    const { app, owner } = await dropOne("https://dropped.example/page", "  look at this ");
    const [entry] = await json<{ id: string }[]>(await owner.get(path()));
    expect((await w.viewer.post(path(`/${entry?.id}/approve`))).status).toBe(403);

    expect((await app.client().post(path(`/${entry?.id}/approve`))).status).toBe(401);
    const editor = app.client();
    await editor.signIn("editor@example.com");
    const approved = await editor.post(path(`/${entry?.id}/approve`));
    expect(approved.status).toBe(201);
    const { bookmarkId } = await json<{ bookmarkId: string }>(approved);

    const list = await items<{ id: string; url: string; note: string | null; title: string }>(
      await owner.get(`/workspaces/${w.home}/bookmarks`),
    );
    expect(list).toMatchObject([
      { id: bookmarkId, url: "https://dropped.example/page", note: "look at this" },
    ]);
    expect(await json(await owner.get(path()))).toEqual([]);
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    expect((await editor.post(path(`/${entry?.id}/approve`))).status).toBe(404);
  });

  it("creates one bookmark when approved twice at once", async () => {
    const { owner } = await dropOne();
    const [entry] = await json<{ id: string }[]>(await owner.get(path()));
    const results = await Promise.all([
      owner.post(path(`/${entry?.id}/approve`)),
      owner.post(path(`/${entry?.id}/approve`)),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 404]);
    expect(await rows("bookmarks")).toHaveLength(1);
  });

  it("discards an entry without creating anything", async () => {
    const { owner } = await dropOne();
    const [entry] = await json<{ id: string }[]>(await owner.get(path()));
    expect((await w.viewer.delete(path(`/${entry?.id}`))).status).toBe(403);
    expect((await owner.delete(path(`/${entry?.id}`))).status).toBe(204);
    expect((await owner.delete(path(`/${entry?.id}`))).status).toBe(404);
    expect(await json(await owner.get(path()))).toEqual([]);
    expect(await rows("bookmarks")).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("treats entries of other collections and bad ids as unknown", async () => {
    const { owner } = await dropOne();
    const [entry] = await json<{ id: string }[]>(await owner.get(path()));
    const elsewhere = `/workspaces/${w.other}/inbox/${entry?.id}`;
    expect((await owner.post(`${elsewhere}/approve`)).status).toBe(404);
    expect((await owner.delete(elsewhere)).status).toBe(404);
    expect((await owner.post(path("/nope/approve"))).status).toBe(404);
    expect(await json(await owner.get(path()))).toHaveLength(1);
  });
});
