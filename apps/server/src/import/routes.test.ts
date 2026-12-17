import { MAX_BOOKMARK_URL_LENGTH, MAX_IMPORT_URLS } from "@cats-bookmarking/core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase } from "../test/harness.ts";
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

interface Result {
  imported: number;
  repeated: number;
  invalidCount: number;
  invalid: string[];
}
interface Bookmark {
  url: string;
  title: string;
  categoryId: string | null;
  createdByName: string | null;
  duplicate: boolean;
}

const importPath = (workspaceId: string) => `/workspaces/${workspaceId}/import/urls`;
const list = async (workspaceId: string) =>
  items<Bookmark>(await w.owner.get(`/workspaces/${workspaceId}/bookmarks`));

describe("importing a list of URLs", () => {
  it("imports the maximum number of maximum-length URLs", async () => {
    const text = Array.from({ length: MAX_IMPORT_URLS }, (_, i) =>
      `https://a.example/${i}/`.padEnd(MAX_BOOKMARK_URL_LENGTH, "x"),
    ).join("\n");
    const res = await w.editor.post(importPath(w.home), { text });
    expect(res.status).toBe(201);
    expect((await json<Result>(res)).imported).toBe(MAX_IMPORT_URLS);
  });

  it("saves every URL, separated by line breaks, blanks or tabs, into Unsorted", async () => {
    const res = await w.editor.post(importPath(w.home), {
      text: "https://a.example/1\nhttps://a.example/2 https://a.example/3\t\r\n\r\n  b.example/4  ",
    });
    expect(res.status).toBe(201);
    expect(await json<Result>(res)).toEqual({
      imported: 4,
      repeated: 0,
      invalidCount: 0,
      invalid: [],
    });
    const bookmarks = await list(w.home);
    expect(bookmarks.map((b) => b.url).sort()).toEqual([
      "https://a.example/1",
      "https://a.example/2",
      "https://a.example/3",
      "https://b.example/4",
    ]);
    expect(bookmarks.every((b) => b.categoryId === null && b.createdByName === "editor")).toBe(
      true,
    );
    expect(bookmarks.find((b) => b.url === "https://b.example/4")?.title).toBe("b.example/4");
  });

  it("imports the valid entries, reports the rest and collapses repeats within the list", async () => {
    const res = await w.owner.post(importPath(w.home), {
      text: "https://a.example/x ftp://nope.example file:///etc/passwd https://a.example/x/#again",
    });
    expect(res.status).toBe(201);
    expect(await json<Result>(res)).toEqual({
      imported: 1,
      repeated: 1,
      invalidCount: 2,
      invalid: ["ftp://nope.example", "file:///etc/passwd"],
    });
    expect(await list(w.home)).toHaveLength(1);
  });

  it("flags a link that is in the collection already instead of refusing it (ADR 0103)", async () => {
    await w.owner.post(`/workspaces/${w.home}/bookmarks`, { url: "https://a.example/x" });
    await w.owner.post(importPath(w.home), { text: "https://a.example/x https://a.example/y" });
    const bookmarks = await list(w.home);
    expect(bookmarks).toHaveLength(3);
    expect(bookmarks.filter((b) => b.duplicate).map((b) => b.url)).toEqual([
      "https://a.example/x",
      "https://a.example/x",
    ]);
  });

  it("imports nothing and says so when only invalid entries were given", async () => {
    const res = await w.owner.post(importPath(w.home), { text: "foo://x ftp://y" });
    expect(res.status).toBe(201);
    expect(await json<Result>(res)).toMatchObject({ imported: 0, invalidCount: 2 });
    expect(await list(w.home)).toEqual([]);
  });

  it("rejects an empty list and a list over the limit as a whole", async () => {
    expect((await w.owner.post(importPath(w.home), { text: " \n " })).status).toBe(400);
    const text = Array.from({ length: MAX_IMPORT_URLS + 1 }, (_, i) => `https://a.example/${i}`);
    const res = await w.owner.post(importPath(w.home), { text: text.join("\n") });
    expect(res.status).toBe(400);
    expect(await json(res)).toEqual({ error: "too_many", max: MAX_IMPORT_URLS });
    expect(await list(w.home)).toEqual([]);
  });

  it("is for editors and owners of the collection only", async () => {
    const body = { text: "https://a.example" };
    expect((await w.viewer.post(importPath(w.home), body)).status).toBe(403);
    expect((await w.outsider.post(importPath(w.home), body)).status).toBe(404);
    expect(await list(w.home)).toEqual([]);
    expect(await list(w.other)).toEqual([]);
  });
});
