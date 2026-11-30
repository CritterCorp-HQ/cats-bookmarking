/** Categories (nested folders) and tags of a collection (docs/domain/organization.md). */

export const MAX_CATEGORY_NAME_LENGTH = 100;
/** Levels of nesting: a top-level category is level 1 (ADR 0105). */
export const MAX_CATEGORY_DEPTH = 5;
export const MAX_TAG_NAME_LENGTH = 50;
export const MAX_TAGS_PER_BOOKMARK = 30;
/** Most bookmarks one bulk action touches. */
export const MAX_BULK_BOOKMARKS = 500;

/** Trimmed, inner whitespace collapsed; `null` when nothing is left. */
export function normalizeCategoryName(input: string): string | null {
  const name = input.replace(/\s+/g, " ").trim().slice(0, MAX_CATEGORY_NAME_LENGTH);
  return name === "" ? null : name;
}

/** Same rules as category names, with the tag length; tags never contain commas. */
export function normalizeTagName(input: string): string | null {
  const name = input
    .replace(/[\s,]+/g, " ")
    .trim()
    .slice(0, MAX_TAG_NAME_LENGTH)
    .trim();
  return name === "" ? null : name;
}

/** Tags are unique per collection regardless of case ("Recipes" and "recipes" are one tag). */
export const tagKey = (name: string) => name.toLowerCase();

/** Normalizes a list of tag names: blanks dropped, case-insensitive duplicates removed. */
export function normalizeTagNames(names: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of names) {
    const name = normalizeTagName(raw);
    if (!name || seen.has(tagKey(name))) continue;
    seen.add(tagKey(name));
    result.push(name);
  }
  return result;
}

/** Compares names the way people sort them: case-insensitive, numbers by value. */
export const compareNames = (a: string, b: string) =>
  a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });

export interface CategoryLike {
  id: string;
  parentId: string | null;
  name: string;
}

export type CategoryNode<T extends CategoryLike> = T & {
  depth: number;
  children: CategoryNode<T>[];
};

/** The categories as a tree, siblings alphabetical (ADR 0105). Orphans (bad parent) become roots. */
export function buildCategoryTree<T extends CategoryLike>(categories: readonly T[]) {
  const nodes = new Map<string, CategoryNode<T>>(
    categories.map((c) => [c.id, { ...c, depth: 1, children: [] }]),
  );
  const roots: CategoryNode<T>[] = [];
  for (const node of nodes.values()) {
    const parent = node.parentId ? nodes.get(node.parentId) : undefined;
    (parent ? parent.children : roots).push(node);
  }
  const finish = (list: CategoryNode<T>[], depth: number) => {
    list.sort((a, b) => compareNames(a.name, b.name));
    for (const node of list) {
      node.depth = depth;
      finish(node.children, depth + 1);
    }
  };
  finish(roots, 1);
  return roots;
}

/** Ids of `id` and everything below it. */
export function categoryAndDescendants(categories: readonly CategoryLike[], id: string) {
  const childrenOf = new Map<string, string[]>();
  for (const c of categories) {
    if (c.parentId) childrenOf.set(c.parentId, [...(childrenOf.get(c.parentId) ?? []), c.id]);
  }
  const result: string[] = [];
  const stack = [id];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    if (result.includes(current)) continue;
    result.push(current);
    stack.push(...(childrenOf.get(current) ?? []));
  }
  return result;
}

/** Levels from `id` up to the top (a top-level category is 1). 0 if unknown. */
export function categoryDepth(categories: readonly CategoryLike[], id: string | null): number {
  const byId = new Map(categories.map((c) => [c.id, c]));
  let depth = 0;
  for (
    let at = id ? byId.get(id) : undefined;
    at;
    at = at.parentId ? byId.get(at.parentId) : undefined
  ) {
    depth += 1;
    if (depth > categories.length) break; // a cycle; cannot happen, but never loop forever
  }
  return depth;
}

/** Levels of the deepest category in the subtree of `id`, counted from `id` (itself = 1). */
export function subtreeHeight(categories: readonly CategoryLike[], id: string): number {
  const childrenOf = new Map<string, string[]>();
  for (const c of categories) {
    if (c.parentId) childrenOf.set(c.parentId, [...(childrenOf.get(c.parentId) ?? []), c.id]);
  }
  const height = (at: string, seen: Set<string>): number => {
    if (seen.has(at)) return 0;
    seen.add(at);
    return 1 + Math.max(0, ...(childrenOf.get(at) ?? []).map((child) => height(child, seen)));
  };
  return height(id, new Set());
}

/**
 * Why `id` can't be put below `parentId` (`null` = top level), or `null` if it can: below itself
 * or its own subtree, or deeper than {@link MAX_CATEGORY_DEPTH}. For a new category pass the
 * `id` of nothing (`null`) and it is only the depth that counts.
 */
export function moveProblem(
  categories: readonly CategoryLike[],
  id: string | null,
  parentId: string | null,
): "cycle" | "too_deep" | null {
  if (id && parentId && categoryAndDescendants(categories, id).includes(parentId)) return "cycle";
  const height = id ? subtreeHeight(categories, id) : 1;
  return categoryDepth(categories, parentId) + height > MAX_CATEGORY_DEPTH ? "too_deep" : null;
}

/** The inbox: bookmarks in no category. Used as the filter value for "unsorted". */
export const INBOX = "none";

export interface BookmarkFilter {
  /** A category id (its subcategories count too), {@link INBOX}, or unset for everything. */
  category?: string | undefined;
  /** A bookmark needs all of these tags. Case-insensitive. */
  tags?: readonly string[] | undefined;
}

/** Keeps the bookmarks in the filter's category (and below) that carry all its tags. */
export function filterBookmarks<T extends { categoryId: string | null; tags: readonly string[] }>(
  bookmarks: readonly T[],
  categories: readonly CategoryLike[],
  filter: BookmarkFilter,
): T[] {
  const inCategory =
    filter.category === undefined
      ? undefined
      : filter.category === INBOX
        ? new Set<string | null>([null])
        : new Set<string | null>(categoryAndDescendants(categories, filter.category));
  const wanted = (filter.tags ?? []).map(tagKey);
  return bookmarks.filter((bookmark) => {
    if (inCategory && !inCategory.has(bookmark.categoryId)) return false;
    if (wanted.length === 0) return true;
    const have = new Set(bookmark.tags.map(tagKey));
    return wanted.every((key) => have.has(key));
  });
}
