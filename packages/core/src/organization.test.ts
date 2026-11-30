import { describe, expect, it } from "vitest";
import {
  buildCategoryTree,
  categoryAndDescendants,
  categoryDepth,
  filterBookmarks,
  INBOX,
  MAX_CATEGORY_DEPTH,
  moveProblem,
  normalizeCategoryName,
  normalizeTagName,
  normalizeTagNames,
  subtreeHeight,
} from "./organization.ts";

const c = (id: string, parentId: string | null, name = id) => ({ id, parentId, name });
const chain = (length: number) =>
  Array.from({ length }, (_, i) => c(`n${i + 1}`, i === 0 ? null : `n${i}`));

describe("names", () => {
  it("collapses whitespace and rejects blanks", () => {
    expect(normalizeCategoryName("  Read   later ")).toBe("Read later");
    expect(normalizeCategoryName("   ")).toBeNull();
    expect(normalizeTagName(" a,  b ")).toBe("a b");
    expect(normalizeTagName(",")).toBeNull();
  });

  it("drops case-insensitive duplicate tags and keeps the first spelling", () => {
    expect(normalizeTagNames(["Recipes", "recipes", " ", "Sailing"])).toEqual([
      "Recipes",
      "Sailing",
    ]);
  });
});

describe("tree", () => {
  it("nests, sorts siblings alphabetically and counts depth", () => {
    const tree = buildCategoryTree([
      c("b", null, "beta"),
      c("a", null, "Alpha"),
      c("a1", "a", "x"),
    ]);
    expect(tree.map((n) => n.id)).toEqual(["a", "b"]);
    expect(tree[0]?.children[0]).toMatchObject({ id: "a1", depth: 2 });
  });

  it("finds descendants, depth and height", () => {
    const list = [c("a", null), c("b", "a"), c("c", "b"), c("d", null)];
    expect(categoryAndDescendants(list, "a").sort()).toEqual(["a", "b", "c"]);
    expect(categoryDepth(list, "c")).toBe(3);
    expect(categoryDepth(list, null)).toBe(0);
    expect(subtreeHeight(list, "a")).toBe(3);
  });
});

describe("moveProblem", () => {
  it("forbids moving into itself or its own subtree", () => {
    const list = [c("a", null), c("b", "a")];
    expect(moveProblem(list, "a", "a")).toBe("cycle");
    expect(moveProblem(list, "a", "b")).toBe("cycle");
    expect(moveProblem(list, "b", null)).toBeNull();
  });

  it("limits the nesting depth, counting the moved subtree", () => {
    const list = [...chain(MAX_CATEGORY_DEPTH), c("x", null), c("y", "x")];
    expect(moveProblem(list, null, `n${MAX_CATEGORY_DEPTH}`)).toBe("too_deep");
    expect(moveProblem(list, null, `n${MAX_CATEGORY_DEPTH - 1}`)).toBeNull();
    expect(moveProblem(list, "x", `n${MAX_CATEGORY_DEPTH - 1}`)).toBe("too_deep");
    expect(moveProblem(list, "y", `n${MAX_CATEGORY_DEPTH - 1}`)).toBeNull();
  });
});

describe("filterBookmarks", () => {
  const categories = [c("a", null), c("b", "a"), c("z", null)];
  const marks = [
    { id: 1, categoryId: "a", tags: ["Soup"] },
    { id: 2, categoryId: "b", tags: ["soup", "quick"] },
    { id: 3, categoryId: null, tags: ["soup"] },
    { id: 4, categoryId: "z", tags: [] },
  ];
  const ids = (filter: Parameters<typeof filterBookmarks>[2]) =>
    filterBookmarks(marks, categories, filter).map((m) => m.id);

  it("shows a category with everything below it, or only the inbox", () => {
    expect(ids({})).toEqual([1, 2, 3, 4]);
    expect(ids({ category: "a" })).toEqual([1, 2]);
    expect(ids({ category: "b" })).toEqual([2]);
    expect(ids({ category: INBOX })).toEqual([3]);
  });

  it("requires all tags, ignoring case, and combines with the category", () => {
    expect(ids({ tags: ["SOUP"] })).toEqual([1, 2, 3]);
    expect(ids({ tags: ["soup", "quick"] })).toEqual([2]);
    expect(ids({ category: "a", tags: ["soup"] })).toEqual([1, 2]);
    expect(ids({ category: "z", tags: ["soup"] })).toEqual([]);
  });
});
