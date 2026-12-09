import { MAX_CATEGORY_DEPTH } from "@cats-bookmarking/core";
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

interface Category {
  id: string;
  parentId: string | null;
  name: string;
  bookmarkCount: number;
}
interface Tag {
  id: string;
  name: string;
  bookmarkCount: number;
}
interface Bookmark {
  id: string;
  categoryId: string | null;
  tags: string[];
}

const cats = (workspaceId: string) => `/workspaces/${workspaceId}/categories`;
const tagsPath = (workspaceId: string) => `/workspaces/${workspaceId}/tags`;
const marks = (workspaceId: string) => `/workspaces/${workspaceId}/bookmarks`;

async function category(name: string, parentId: string | null = null, workspaceId = w.home) {
  return json<Category>(await w.editor.post(cats(workspaceId), { name, parentId }));
}
async function bookmark(extra: Record<string, unknown> = {}, workspaceId = w.home) {
  const res = await w.editor.post(marks(workspaceId), {
    url: `https://example.com/${Math.random()}`,
    ...extra,
  });
  expect(res.status).toBe(201);
  return json<Bookmark>(res);
}
const listBookmarks = async (workspaceId = w.home) =>
  items<Bookmark>(await w.viewer.get(marks(workspaceId)));

describe("categories", () => {
  it("creates nested categories and counts their bookmarks", async () => {
    const reading = await category("  Reading ");
    expect(reading).toMatchObject({ name: "Reading", parentId: null, bookmarkCount: 0 });
    const long = await category("Long reads", reading.id);
    await bookmark({ categoryId: long.id });
    await bookmark({ categoryId: long.id });
    await bookmark();
    const list = await json<Category[]>(await w.viewer.get(cats(w.home)));
    expect(list.find((c) => c.id === long.id)).toMatchObject({
      parentId: reading.id,
      bookmarkCount: 2,
    });
    expect(list.find((c) => c.id === reading.id)?.bookmarkCount).toBe(0);
  });

  it("rejects blank names and viewers", async () => {
    expect((await w.editor.post(cats(w.home), { name: "  " })).status).toBe(400);
    expect((await w.viewer.post(cats(w.home), { name: "x" })).status).toBe(403);
  });

  it("renames and moves, but not into itself or deeper than the limit", async () => {
    const a = await category("A");
    const b = await category("B", a.id);
    const renamed = await w.editor.patch(`${cats(w.home)}/${b.id}`, {
      name: "Beta",
      parentId: null,
    });
    expect(await json<Category>(renamed)).toMatchObject({ name: "Beta", parentId: null });
    const intoSelf = await w.editor.patch(`${cats(w.home)}/${a.id}`, { parentId: a.id });
    expect(intoSelf.status).toBe(400);
    const child = await category("Child", a.id);
    const intoChild = await w.editor.patch(`${cats(w.home)}/${a.id}`, { parentId: child.id });
    expect(await json(intoChild)).toEqual({ error: "cycle" });

    let parent: string | null = null;
    for (let level = 1; level <= MAX_CATEGORY_DEPTH; level++) {
      parent = (await category(`L${level}`, parent)).id;
    }
    const tooDeep = await w.editor.post(cats(w.home), { name: "deeper", parentId: parent });
    expect(tooDeep.status).toBe(400);
    expect(await json(tooDeep)).toEqual({ error: "too_deep" });
  });

  it("deletes the subtree and sends the bookmarks to the inbox", async () => {
    const a = await category("A");
    const b = await category("B", a.id);
    const kept = await category("Kept");
    const inB = await bookmark({ categoryId: b.id });
    const inKept = await bookmark({ categoryId: kept.id });
    const res = await w.editor.delete(`${cats(w.home)}/${a.id}`);
    expect(await json(res)).toEqual({ deletedCategories: 2 });
    const list = await listBookmarks();
    expect(list.find((x) => x.id === inB.id)?.categoryId).toBeNull();
    expect(list.find((x) => x.id === inKept.id)?.categoryId).toBe(kept.id);
    expect((await json<Category[]>(await w.viewer.get(cats(w.home)))).map((c) => c.id)).toEqual([
      kept.id,
    ]);
  });
});

describe("tags on bookmarks", () => {
  it("creates tags with the bookmark, case-insensitively unique, and lists counts", async () => {
    await bookmark({ tags: ["Recipes", "sailing"] });
    await bookmark({ tags: ["recipes", " ", "Soup"] });
    const list = await json<Tag[]>(await w.viewer.get(tagsPath(w.home)));
    expect(list.map((t) => [t.name, t.bookmarkCount]).sort()).toEqual([
      ["Recipes", 2],
      ["Soup", 1],
      ["sailing", 1],
    ]);
    const [newest] = await listBookmarks();
    expect(newest?.tags).toEqual(["Recipes", "Soup"]);
  });

  it("replaces tags on edit and removes tags nobody uses any more", async () => {
    const b = await bookmark({ tags: ["a", "b"] });
    const res = await w.editor.patch(`${marks(w.home)}/${b.id}`, { tags: ["b", "c"] });
    expect((await json<Bookmark>(res)).tags).toEqual(["b", "c"]);
    const names = (await json<Tag[]>(await w.viewer.get(tagsPath(w.home)))).map((t) => t.name);
    expect(names.sort()).toEqual(["b", "c"]);
    await w.editor.delete(`${marks(w.home)}/${b.id}`);
    expect(await json<Tag[]>(await w.viewer.get(tagsPath(w.home)))).toEqual([]);
  });

  it("renames a tag and merges it into an existing one", async () => {
    const one = await bookmark({ tags: ["colour", "x"] });
    const two = await bookmark({ tags: ["color", "colour"] });
    const tags = await json<Tag[]>(await w.viewer.get(tagsPath(w.home)));
    const colour = tags.find((t) => t.name === "colour");
    const color = tags.find((t) => t.name === "color");
    const x = tags.find((t) => t.name === "x");
    const renamed = await w.editor.patch(`${tagsPath(w.home)}/${x?.id}`, { name: "Y" });
    expect(await json<Tag>(renamed)).toMatchObject({ name: "Y", bookmarkCount: 1 });
    const merged = await w.editor.patch(`${tagsPath(w.home)}/${colour?.id}`, { name: "Color" });
    expect(await json<Tag>(merged)).toMatchObject({
      id: color?.id,
      name: "color",
      bookmarkCount: 2,
    });
    const list = await listBookmarks();
    expect(list.find((b) => b.id === one.id)?.tags).toEqual(["color", "Y"]);
    expect(list.find((b) => b.id === two.id)?.tags).toEqual(["color"]);
  });

  it("deletes a tag from all bookmarks", async () => {
    const b = await bookmark({ tags: ["gone", "stay"] });
    const [gone] = (await json<Tag[]>(await w.viewer.get(tagsPath(w.home)))).filter(
      (t) => t.name === "gone",
    );
    expect((await w.editor.delete(`${tagsPath(w.home)}/${gone?.id}`)).status).toBe(204);
    expect((await listBookmarks()).find((x) => x.id === b.id)?.tags).toEqual(["stay"]);
  });
});

describe("bulk actions", () => {
  it("moves, tags and untags several bookmarks, then deletes them", async () => {
    const target = await category("Target");
    const one = await bookmark({ tags: ["old"] });
    const two = await bookmark();
    const other = await bookmark();
    const ids = [one.id, two.id];
    const res = await w.editor.post(`${marks(w.home)}/bulk`, {
      ids,
      categoryId: target.id,
      addTags: ["new"],
      removeTags: ["OLD"],
    });
    expect(await json(res)).toEqual({ changed: 2 });
    let list = await listBookmarks();
    expect(list.find((b) => b.id === one.id)).toMatchObject({
      categoryId: target.id,
      tags: ["new"],
    });
    expect(list.find((b) => b.id === two.id)).toMatchObject({
      categoryId: target.id,
      tags: ["new"],
    });
    expect(list.find((b) => b.id === other.id)).toMatchObject({ categoryId: null, tags: [] });

    await w.editor.post(`${marks(w.home)}/bulk`, { ids, categoryId: null });
    expect((await listBookmarks()).every((b) => b.categoryId === null)).toBe(true);

    expect(await json(await w.editor.post(`${marks(w.home)}/bulk-delete`, { ids }))).toEqual({
      deleted: 2,
    });
    list = await listBookmarks();
    expect(list.map((b) => b.id)).toEqual([other.id]);
    expect(await json<Tag[]>(await w.viewer.get(tagsPath(w.home)))).toEqual([]);
  });

  it("is forbidden for viewers", async () => {
    const b = await bookmark();
    expect(
      (await w.viewer.post(`${marks(w.home)}/bulk`, { ids: [b.id], addTags: ["x"] })).status,
    ).toBe(403);
    expect((await w.viewer.post(`${marks(w.home)}/bulk-delete`, { ids: [b.id] })).status).toBe(403);
  });
});

describe("collections stay apart", () => {
  it("never shows or touches another collection's categories, tags and bookmarks", async () => {
    const mine = await category("Mine");
    const mineTagged = await bookmark({ tags: ["shared-name"] });
    const foreign = await w.owner.post(cats(w.other), { name: "Foreign" });
    const foreignCategory = await json<Category>(foreign);
    const foreignBookmark = await json<Bookmark>(
      await w.owner.post(marks(w.other), { url: "https://other.example", tags: ["shared-name"] }),
    );
    const foreignTag = (await json<Tag[]>(await w.owner.get(tagsPath(w.other))))[0];

    // Lists
    expect((await json<Category[]>(await w.viewer.get(cats(w.home)))).map((c) => c.id)).toEqual([
      mine.id,
    ]);
    const homeTags = await json<Tag[]>(await w.viewer.get(tagsPath(w.home)));
    expect(homeTags).toHaveLength(1);
    expect(homeTags[0]?.id).not.toBe(foreignTag?.id);

    // A foreign category can't be used as a parent, a place for a bookmark or be changed.
    expect(
      (await w.editor.post(cats(w.home), { name: "x", parentId: foreignCategory.id })).status,
    ).toBe(404);
    expect(
      (
        await w.editor.post(marks(w.home), {
          url: "https://a.example",
          categoryId: foreignCategory.id,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await w.editor.patch(`${marks(w.home)}/${mineTagged.id}`, {
          categoryId: foreignCategory.id,
        })
      ).status,
    ).toBe(404);
    expect(
      (await w.editor.patch(`${cats(w.home)}/${foreignCategory.id}`, { name: "x" })).status,
    ).toBe(404);
    expect((await w.editor.delete(`${cats(w.home)}/${foreignCategory.id}`)).status).toBe(404);
    expect(
      (await w.editor.patch(`${tagsPath(w.home)}/${foreignTag?.id}`, { name: "x" })).status,
    ).toBe(404);
    expect((await w.editor.delete(`${tagsPath(w.home)}/${foreignTag?.id}`)).status).toBe(404);

    // Bulk actions with a foreign bookmark change nothing at all.
    const bulk = await w.editor.post(`${marks(w.home)}/bulk`, {
      ids: [mineTagged.id, foreignBookmark.id],
      addTags: ["leak"],
    });
    expect(bulk.status).toBe(404);
    expect(
      (await w.editor.post(`${marks(w.home)}/bulk-delete`, { ids: [foreignBookmark.id] })).status,
    ).toBe(404);
    expect((await listBookmarks()).find((b) => b.id === mineTagged.id)?.tags).toEqual([
      "shared-name",
    ]);
    expect(await items<Bookmark>(await w.owner.get(marks(w.other)))).toHaveLength(1);

    // The same tag name in two collections is two tags.
    expect(await json<Tag[]>(await w.owner.get(tagsPath(w.other)))).toMatchObject([
      { name: "shared-name", bookmarkCount: 1 },
    ]);
  });
});
