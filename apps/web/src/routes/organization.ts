/** Queries and helpers for categories and tags (docs/domain/organization.md). */
import { buildCategoryTree, type CategoryNode, INBOX } from "@cats-bookmarking/core";
import { keepPreviousData, type QueryClient, useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import type { InferResponseType } from "hono/client";
import { useTranslation } from "react-i18next";
import { api } from "../api.ts";
import { useWorkspaceId } from "./workspaces.tsx";

export type Category = InferResponseType<
  (typeof api.workspaces)[":workspaceId"]["categories"]["$get"],
  200
>[number];
export type Tag = InferResponseType<
  (typeof api.workspaces)[":workspaceId"]["tags"]["$get"],
  200
>[number];

type BookmarkPage = InferResponseType<
  (typeof api.workspaces)[":workspaceId"]["bookmarks"]["$get"],
  200
>;
export type Bookmark = BookmarkPage["items"][number];

export const bookmarksKey = (workspaceId: string) => ["workspaces", workspaceId, "bookmarks"];
export const categoriesKey = (workspaceId: string) => ["workspaces", workspaceId, "categories"];
export const tagsKey = (workspaceId: string) => ["workspaces", workspaceId, "tags"];

/** After anything that moves, tags or deletes bookmarks: counts and lists change together. */
export function invalidateOrganization(queryClient: QueryClient, workspaceId: string) {
  return Promise.all(
    [bookmarksKey, categoriesKey, tagsKey].map((key) =>
      queryClient.invalidateQueries({ queryKey: key(workspaceId) }),
    ),
  );
}

/** Where the list's queries live, below {@link bookmarksKey}: invalidating that reloads them. */
export const bookmarkListKey = (workspaceId: string) => [...bookmarksKey(workspaceId), "list"];

const anyPending = (page: BookmarkPage | undefined) =>
  page?.items.some((b) => b.metadataStatus === "pending" || b.aiStatus === "pending");

/**
 * One page of the bookmarks matching the filter and the search query, best match or newest first
 * (`GET …/bookmarks`). The server cuts the page; nothing else is loaded.
 */
export function useBookmarks(filter: ActiveFilter, options?: { enabled?: boolean }) {
  const workspaceId = useWorkspaceId();
  const { t } = useTranslation();
  const page = filter.page ?? 1;
  return useQuery({
    queryKey: [...bookmarkListKey(workspaceId), filter.category, filter.tags, filter.q, page],
    enabled: options?.enabled ?? true,
    // The old page stays on screen until the new one is there.
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"].bookmarks.$get({
        param: { workspaceId },
        query: {
          page: String(page),
          ...(filter.q && { q: filter.q }),
          ...(filter.category && { category: filter.category }),
          ...(filter.tags.length > 0 && { tag: filter.tags }),
        },
      });
      if (!res.ok) throw new Error(t("bookmarks.loadFailed"));
      return res.json();
    },
    // Page metadata and AI runs finish shortly after saving (ADR 0104, 0106): look again until
    // nothing is pending.
    refetchInterval: (query) => (anyPending(query.state.data) ? 2000 : false),
  });
}

/** How many bookmarks the collection has, in all and without a category (the sidebar's numbers). */
export function useBookmarkCounts() {
  const workspaceId = useWorkspaceId();
  const { t } = useTranslation();
  return useQuery({
    queryKey: [...bookmarksKey(workspaceId), "counts"],
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"].bookmarks.counts.$get({
        param: { workspaceId },
      });
      if (!res.ok) throw new Error(t("bookmarks.loadFailed"));
      return res.json();
    },
  });
}

export function useCategories() {
  return useCategoriesOf(useWorkspaceId());
}

/** The same for a collection that is not (only) in the address, like the bookmarklet popup's. */
export function useCategoriesOf(workspaceId: string) {
  const { t } = useTranslation();
  return useQuery({
    queryKey: categoriesKey(workspaceId),
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"].categories.$get({ param: { workspaceId } });
      if (!res.ok) throw new Error(t("organization.loadFailed"));
      return res.json();
    },
  });
}

export function useTags() {
  return useTagsOf(useWorkspaceId());
}

export function useTagsOf(workspaceId: string) {
  const { t } = useTranslation();
  return useQuery({
    queryKey: tagsKey(workspaceId),
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"].tags.$get({ param: { workspaceId } });
      if (!res.ok) throw new Error(t("organization.loadFailed"));
      return res.json();
    },
  });
}

/** A category with the number of bookmarks in it and everything below. */
export type CategoryEntry = CategoryNode<Category & { total: number }>;

/** The tree with subtree totals. */
export function categoryTree(categories: readonly Category[]): CategoryEntry[] {
  const roots = buildCategoryTree(categories.map((c) => ({ ...c, total: c.bookmarkCount })));
  const sum = (node: CategoryEntry): number => {
    node.total = node.bookmarkCount + node.children.reduce((acc, child) => acc + sum(child), 0);
    return node.total;
  };
  for (const root of roots) sum(root);
  return roots;
}

/** The tree flattened for a select: `Parent › Child`, parents before children. */
export function categoryOptions(
  categories: readonly Category[],
  exclude?: ReadonlySet<string>,
): { value: string; label: string }[] {
  const result: { value: string; label: string }[] = [];
  const walk = (nodes: CategoryEntry[], path: string[]) => {
    for (const node of nodes) {
      const names = [...path, node.name];
      if (!exclude?.has(node.id)) result.push({ value: node.id, label: names.join(" › ") });
      walk(node.children as CategoryEntry[], names);
    }
  };
  walk(categoryTree(categories), []);
  return result;
}

export interface ActiveFilter {
  category: string | undefined;
  tags: string[];
  /** The search query. */
  q?: string | undefined;
  /** Page of the list, 1 when unset. Any change of the filter goes back to the first page. */
  page?: number | undefined;
}

/** What the bookmark list is filtered by; lives in the URL so it can be linked and reloaded. */
export function useBookmarkFilter() {
  const search = useSearch({ strict: false }) as {
    category?: string;
    tag?: string[];
    q?: string;
    page?: number;
  };
  const navigate = useNavigate();
  const workspaceId = useWorkspaceId();
  const filter: ActiveFilter = {
    category: search.category,
    tags: search.tag ?? [],
    q: search.q,
    page: search.page ?? 1,
  };
  // Changes to the filter keep the query (`q` is only touched when given) and, for typing in the
  // search field, replace the history entry instead of adding one per pause. The page is only kept
  // when given: a new filter or query starts on the first page.
  const set = (next: ActiveFilter, options?: { replace?: boolean }) => {
    const q = "q" in next ? next.q : search.q;
    return navigate({
      to: "/workspaces/$workspaceId",
      params: { workspaceId },
      ...(options?.replace && { replace: true }),
      search: {
        ...(next.category && { category: next.category }),
        ...(next.tags.length > 0 && { tag: next.tags }),
        ...(q && { q }),
        ...(next.page && next.page > 1 && { page: next.page }),
      },
    });
  };
  return { filter, set };
}

export { INBOX };
