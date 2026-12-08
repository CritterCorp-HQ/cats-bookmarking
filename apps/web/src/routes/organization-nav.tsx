/** Categories and tags in the collection's sidebar (docs/domain/organization.md). */
import { compareNames, INBOX, tagKey } from "@cats-bookmarking/core";
import { ActionIcon, Box, Group, NavLink, Text, Tooltip } from "@mantine/core";
import { IconFolder, IconInbox, IconPencil, IconStack2 } from "@tabler/icons-react";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type CategoryEntry,
  categoryTree,
  useBookmarkFilter,
  useBookmarks,
  useCategories,
  useTags,
} from "./organization.ts";
import { CategoriesModal, TagsModal } from "./organization-manage.tsx";

const rowStyle = { borderRadius: "var(--mantine-radius-sm)" };

/** A name with its count at the right. */
function Labeled({ name, count }: { name: string; count: number | undefined }) {
  return (
    <Group justify="space-between" wrap="nowrap" gap="xs">
      <Text size="sm" truncate>
        {name}
      </Text>
      {count !== undefined && (
        <Text size="xs" c="dimmed">
          {count}
        </Text>
      )}
    </Group>
  );
}

export function OrganizationNav({
  workspaceId,
  canEdit,
  afterCategories,
  onOverview = true,
}: {
  workspaceId: string;
  canEdit: boolean;
  /** Shown below the category tree (the AI's suggestions). */
  afterCategories?: ReactNode;
  /** Off another page (suggestions) nothing is highlighted as the current filter. */
  onOverview?: boolean;
}) {
  const { t } = useTranslation();
  const { filter } = useBookmarkFilter();
  const bookmarks = useBookmarks();
  const categories = useCategories();
  const tags = useTags();
  const [managing, setManaging] = useState<"categories" | "tags" | null>(null);

  const list = bookmarks.data ?? [];
  const tree = categoryTree(categories.data ?? []);
  const sortedTags = [...(tags.data ?? [])].sort((a, b) => compareNames(a.name, b.name));
  const activeTags = new Set(filter.tags.map(tagKey));

  const link = (
    key: string,
    label: ReactNode,
    icon: ReactNode,
    search: { category?: string; tag?: string[]; q?: string },
    active: boolean,
  ) => (
    <NavLink
      key={key}
      renderRoot={(props) => (
        <Link
          to="/workspaces/$workspaceId"
          params={{ workspaceId }}
          search={search}
          // The router would mark a prefix of the address as current, which Mantine highlights.
          activeOptions={{ exact: true, includeSearch: true }}
          {...props}
        />
      )}
      label={label}
      leftSection={icon}
      active={onOverview && active}
      style={rowStyle}
    />
  );
  const withTags = (category?: string) => ({
    ...(category && { category }),
    ...(filter.tags.length > 0 && { tag: filter.tags }),
    ...(filter.q && { q: filter.q }),
  });
  // Not a NavLink with children: that one would only fold open instead of following the link.
  const categoryLink = (node: CategoryEntry): ReactNode => (
    <Box key={node.id}>
      {link(
        node.id,
        <Labeled name={node.name} count={node.total} />,
        <IconFolder size={16} stroke={1.5} />,
        withTags(node.id),
        filter.category === node.id,
      )}
      {node.children.length > 0 && (
        <Box ml={14}>{node.children.map((c) => categoryLink(c as CategoryEntry))}</Box>
      )}
    </Box>
  );

  const heading = (title: string, action: "categories" | "tags") => (
    <Group justify="space-between" px="sm" mb={2} wrap="nowrap">
      <Text size="xs" fw={600} c="dimmed" tt="uppercase">
        {title}
      </Text>
      {canEdit && (
        <Tooltip label={t("organization.manage")}>
          <ActionIcon
            variant="subtle"
            color="gray"
            size="sm"
            aria-label={`${title}: ${t("organization.manage")}`}
            onClick={() => setManaging(action)}
          >
            <IconPencil size={14} />
          </ActionIcon>
        </Tooltip>
      )}
    </Group>
  );

  return (
    <>
      <Box>
        {link(
          "all",
          <Labeled name={t("organization.all")} count={bookmarks.data ? list.length : undefined} />,
          <IconStack2 size={16} stroke={1.5} />,
          withTags(),
          filter.category === undefined,
        )}
        {link(
          "inbox",
          <Labeled
            name={t("organization.inbox")}
            count={bookmarks.data ? list.filter((b) => b.categoryId === null).length : undefined}
          />,
          <IconInbox size={16} stroke={1.5} />,
          withTags(INBOX),
          filter.category === INBOX,
        )}
      </Box>
      <Box>
        {heading(t("organization.categories"), "categories")}
        {tree.map(categoryLink)}
        {categories.isSuccess && tree.length === 0 && (
          <Text size="xs" c="dimmed" px="sm">
            {t("organization.noCategories")}
          </Text>
        )}
        {afterCategories}
      </Box>
      <Box>
        {heading(t("organization.tags"), "tags")}
        {sortedTags.map((tag) => {
          const active = activeTags.has(tagKey(tag.name));
          const next = active
            ? filter.tags.filter((name) => tagKey(name) !== tagKey(tag.name))
            : [...filter.tags, tag.name];
          return (
            <NavLink
              key={tag.id}
              renderRoot={(props) => (
                <Link
                  to="/workspaces/$workspaceId"
                  params={{ workspaceId }}
                  activeOptions={{ exact: true, includeSearch: true }}
                  search={{
                    ...(filter.category && { category: filter.category }),
                    ...(next.length > 0 && { tag: next }),
                    ...(filter.q && { q: filter.q }),
                  }}
                  {...props}
                />
              )}
              label={<Labeled name={tag.name} count={tag.bookmarkCount} />}
              active={onOverview && active}
              style={rowStyle}
            />
          );
        })}
        {tags.isSuccess && sortedTags.length === 0 && (
          <Text size="xs" c="dimmed" px="sm">
            {t("organization.noTags")}
          </Text>
        )}
      </Box>
      {managing === "categories" && <CategoriesModal onClose={() => setManaging(null)} />}
      {managing === "tags" && <TagsModal onClose={() => setManaging(null)} />}
    </>
  );
}
