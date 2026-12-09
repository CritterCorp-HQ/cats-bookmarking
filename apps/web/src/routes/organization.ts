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

export type Bookmark = InferResponseType<
  (typeof api.workspaces)[":workspaceId"]["bookmarks"]["$get"],
  200
>[number];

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

/** The collection's bookmarks; the sidebar counts and the list share this one request. */
export function useBookmarks() {
  const workspaceId = useWorkspaceId();
  const { t } = useTranslation();
  return useQuery({
    queryKey: bookmarksKey(workspaceId),
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"].bookmarks.$get({
        param: { workspaceId },
        query: {},
      });
      if (!res.ok) throw new Error(t("bookmarks.loadFailed"));
      return res.json();
    },
    // Page metadata and AI runs finish shortly after saving (ADR 0104, 0106): look again until
    // nothing is pending.
    refetchInterval: (query) =>
      query.state.data?.some((b) => b.metadataStatus === "pending" || b.aiStatus === "pending")
        ? 2000
        : false,
  });
}

/** The bookmarks matching a search query, best match first (`GET …/bookmarks?q=`). */
export function useBookmarkSearch(q: string | undefined) {
  const workspaceId = useWorkspaceId();
  const { t } = useTranslation();
  return useQuery({
    // Below the bookmarks key: whatever invalidates the list invalidates the results.
    queryKey: [...bookmarksKey(workspaceId), "search", q],
    enabled: !!q,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"].bookmarks.$get({
        param: { workspaceId },
        query: { q },
      });
      if (!res.ok) throw new Error(t("bookmarks.loadFailed"));
      return res.json();
    },
    refetchInterval: (query) =>
      query.state.data?.some((b) => b.metadataStatus === "pending" || b.aiStatus === "pending")
        ? 2000
        : false,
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
}

/** What the bookmark list is filtered by; lives in the URL so it can be linked and reloaded. */
export function useBookmarkFilter() {
  const search = useSearch({ strict: false }) as { category?: string; tag?: string[]; q?: string };
  const navigate = useNavigate();
  const workspaceId = useWorkspaceId();
  const filter: ActiveFilter = { category: search.category, tags: search.tag ?? [], q: search.q };
  // Changes to the filter keep the query (`q` is only touched when given) and, for typing in the
  // search field, replace the history entry instead of adding one per pause.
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
      },
    });
  };
  return { filter, set };
}

export { INBOX };
