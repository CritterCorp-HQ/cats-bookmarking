import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase } from "../test/harness.ts";
import { createWorld, json, type World } from "../test/world.ts";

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
    const list = await json<Bookmark[]>(await w.viewer.get(base(w.home)));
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
    const list = await json<Bookmark[]>(await w.editor.get(base(w.home)));
    expect(list.map((b) => [b.url, b.duplicate])).toEqual([
      ["https://e.com/other", false],
      ["https://e.com/a/", true],
      ["https://e.com/a?utm_source=x", true],
    ]);
  });

  it("lists the newest first", async () => {
    for (const n of [1, 2, 3]) await w.editor.post(base(w.home), { url: `https://e.com/${n}` });
    const list = await json<Bookmark[]>(await w.editor.get(base(w.home)));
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
    expect(await json<Bookmark[]>(await w.editor.get(base(w.home)))).toEqual([]);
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
    expect(await json<Bookmark[]>(await w.owner.get(base(w.home)))).toHaveLength(1);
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
    const list = await json<Bookmark[]>(await w.outsider.get(base(w.other)));
    expect(list.map((b) => [b.id, b.duplicate])).toEqual([[theirs.id, false]]);
    expect((await w.owner.patch(`${base(w.other)}/${mine.id}`, { title: "x" })).status).toBe(404);
    expect((await w.owner.delete(`${base(w.other)}/${mine.id}`)).status).toBe(404);
    expect((await json<Bookmark[]>(await w.owner.get(base(w.home))))[0]?.id).toBe(mine.id);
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
