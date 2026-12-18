/** Dialogs to create, rename, move, merge and delete categories and tags. */
import {
  categoryAndDescendants,
  compareNames,
  MAX_CATEGORY_DEPTH,
  MAX_CATEGORY_NAME_LENGTH,
  MAX_TAG_NAME_LENGTH,
  moveProblem,
  normalizeTagName,
  tagKey,
} from "@cats-bookmarking/core";
import {
  ActionIcon,
  Alert,
  Box,
  Button,
  Group,
  Modal,
  Select,
  Stack,
  Text,
  TextInput,
  Tooltip,
} from "@mantine/core";
import { IconAlertTriangle, IconFolderPlus, IconPencil, IconTrash } from "@tabler/icons-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api.ts";
import {
  type Category,
  type CategoryEntry,
  categoryOptions,
  categoryTree,
  invalidateOrganization,
  type Tag,
  useCategories,
  useTags,
} from "./organization.ts";
import { useWorkspaceId } from "./workspaces.tsx";

const TOP_LEVEL = "__top__";

/** Flattens the tree in display order. */
function flatten(nodes: CategoryEntry[]): CategoryEntry[] {
  return nodes.flatMap((node) => [node, ...flatten(node.children as CategoryEntry[])]);
}

export function CategoriesModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();
  const categories = useCategories();
  const all = categories.data ?? [];
  const rows = flatten(categoryTree(all));
  const [newName, setNewName] = useState("");
  /** The category whose editor is open, or the one a subcategory is being added to. */
  const [editing, setEditing] = useState<string | null>(null);
  const [addingTo, setAddingTo] = useState<string | null>(null);

  const refresh = () => invalidateOrganization(queryClient, workspaceId);
  const problemText = async (res: Response) => {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    if (body.error === "cycle") return t("organization.errors.cycle");
    if (body.error === "too_deep")
      return t("organization.errors.tooDeep", { count: MAX_CATEGORY_DEPTH });
    return t("organization.errors.failed");
  };

  const create = useMutation({
    mutationFn: async ({ name, parentId }: { name: string; parentId: string | null }) => {
      const res = await api.workspaces[":workspaceId"].categories.$post({
        param: { workspaceId },
        json: { name, parentId },
      });
      if (!res.ok) throw new Error(await problemText(res));
    },
    onSuccess: async () => {
      setNewName("");
      setAddingTo(null);
      await refresh();
    },
  });

  const submitNew = (event: FormEvent) => {
    event.preventDefault();
    if (newName.trim()) create.mutate({ name: newName, parentId: null });
  };

  return (
    <Modal opened onClose={onClose} title={t("organization.categoriesTitle")} size="lg">
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {t("organization.categoriesIntro", { count: MAX_CATEGORY_DEPTH })}
        </Text>
        <form onSubmit={submitNew}>
          <Group align="flex-start" wrap="nowrap" gap="xs">
            <TextInput
              aria-label={t("organization.newCategory")}
              placeholder={t("organization.newCategory")}
              maxLength={MAX_CATEGORY_NAME_LENGTH}
              value={newName}
              onChange={(e) => setNewName(e.currentTarget.value)}
              style={{ flex: 1 }}
            />
            <Button type="submit" loading={create.isPending} disabled={!newName.trim()}>
              {t("organization.create")}
            </Button>
          </Group>
        </form>
        {create.isError && (
          <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
            {create.error.message}
          </Alert>
        )}
        {categories.isSuccess && rows.length === 0 && (
          <Text c="dimmed">{t("organization.noCategories")}</Text>
        )}
        <Stack gap={4}>
          {rows.map((node) => (
            <Box key={node.id} ml={(node.depth - 1) * 20}>
              {editing === node.id ? (
                <CategoryEditor
                  category={node}
                  all={all}
                  onDone={() => setEditing(null)}
                  onChanged={refresh}
                  problemText={problemText}
                />
              ) : (
                <Group justify="space-between" wrap="nowrap" gap="xs">
                  <Text truncate>
                    {node.name}{" "}
                    <Text span size="xs" c="dimmed">
                      {node.total}
                    </Text>
                  </Text>
                  <Group gap={2} wrap="nowrap">
                    {node.depth < MAX_CATEGORY_DEPTH && (
                      <Tooltip label={t("organization.addSubcategory")}>
                        <ActionIcon
                          variant="subtle"
                          aria-label={`${node.name}: ${t("organization.addSubcategory")}`}
                          onClick={() => {
                            setAddingTo(node.id);
                            setNewName("");
                          }}
                        >
                          <IconFolderPlus size={16} />
                        </ActionIcon>
                      </Tooltip>
                    )}
                    <Tooltip label={t("organization.edit")}>
                      <ActionIcon
                        variant="subtle"
                        aria-label={`${node.name}: ${t("organization.edit")}`}
                        onClick={() => setEditing(node.id)}
                      >
                        <IconPencil size={16} />
                      </ActionIcon>
                    </Tooltip>
                  </Group>
                </Group>
              )}
              {addingTo === node.id && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (newName.trim()) create.mutate({ name: newName, parentId: node.id });
                  }}
                >
                  <Group align="flex-start" wrap="nowrap" gap="xs" ml={20} mt={4}>
                    <TextInput
                      autoFocus
                      size="xs"
                      aria-label={t("organization.addSubcategory")}
                      placeholder={t("organization.newCategory")}
                      maxLength={MAX_CATEGORY_NAME_LENGTH}
                      value={newName}
                      onChange={(e) => setNewName(e.currentTarget.value)}
                      style={{ flex: 1 }}
                    />
                    <Button size="xs" type="submit" disabled={!newName.trim()}>
                      {t("organization.create")}
                    </Button>
                    <Button size="xs" variant="default" onClick={() => setAddingTo(null)}>
                      {t("workspace.cancel")}
                    </Button>
                  </Group>
                </form>
              )}
            </Box>
          ))}
        </Stack>
      </Stack>
    </Modal>
  );
}

function CategoryEditor({
  category,
  all,
  onDone,
  onChanged,
  problemText,
}: {
  category: CategoryEntry;
  all: Category[];
  onDone: () => void;
  onChanged: () => Promise<unknown>;
  problemText: (res: Response) => Promise<string>;
}) {
  const { t } = useTranslation();
  const workspaceId = useWorkspaceId();
  const [name, setName] = useState(category.name);
  const [parent, setParent] = useState(category.parentId ?? TOP_LEVEL);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const param = { workspaceId, categoryId: category.id };

  // Not below itself, and nowhere the nesting would get too deep.
  const own = new Set(categoryAndDescendants(all, category.id));
  const allowed = new Set(
    all.filter((c) => !own.has(c.id) && !moveProblem(all, category.id, c.id)).map((c) => c.id),
  );
  const options = [
    { value: TOP_LEVEL, label: t("organization.topLevel") },
    ...categoryOptions(all).filter((option) => allowed.has(option.value)),
  ];
  // A bookmark count that includes everything the deletion would affect.
  const subcategories = own.size - 1;

  const save = useMutation({
    mutationFn: async () => {
      const res = await api.workspaces[":workspaceId"].categories[":categoryId"].$patch({
        param,
        json: { name, parentId: parent === TOP_LEVEL ? null : parent },
      });
      if (!res.ok) throw new Error(await problemText(res));
    },
    onSuccess: async () => {
      await onChanged();
      onDone();
    },
  });
  const remove = useMutation({
    mutationFn: async () => {
      const res = await api.workspaces[":workspaceId"].categories[":categoryId"].$delete({ param });
      if (!res.ok && res.status !== 404) throw new Error(t("organization.errors.failed"));
    },
    onSuccess: async () => {
      await onChanged();
      onDone();
    },
  });
  const error = save.error ?? remove.error;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) save.mutate();
      }}
    >
      <Stack
        gap="xs"
        p="xs"
        style={{ border: "var(--cc-rule)", borderRadius: "var(--cc-radius-card)" }}
      >
        <TextInput
          label={t("organization.name")}
          required
          maxLength={MAX_CATEGORY_NAME_LENGTH}
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
        />
        <Select
          label={t("organization.parent")}
          data={options}
          value={parent}
          onChange={(value) => setParent(value ?? TOP_LEVEL)}
          allowDeselect={false}
          searchable
        />
        {error && (
          <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
            {error.message}
          </Alert>
        )}
        {confirmDelete ? (
          <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
            <Stack gap="xs">
              <Text size="sm">
                {t("organization.deleteConfirm", { name: category.name })}
                {subcategories > 0 &&
                  ` ${t("organization.deleteSubcategories", { count: subcategories })}`}
                {category.total > 0 &&
                  ` ${t("organization.deleteBookmarks", { count: category.total })}`}
              </Text>
              <Group>
                <Button
                  color="danger"
                  size="xs"
                  loading={remove.isPending}
                  onClick={() => remove.mutate()}
                >
                  {t("organization.deleteReally")}
                </Button>
                <Button size="xs" variant="default" onClick={() => setConfirmDelete(false)}>
                  {t("workspace.cancel")}
                </Button>
              </Group>
            </Stack>
          </Alert>
        ) : (
          <Group justify="space-between">
            <Button
              variant="outline"
              size="xs"
              leftSection={<IconTrash size={14} />}
              onClick={() => setConfirmDelete(true)}
            >
              {t("bookmarks.delete")}
            </Button>
            <Group gap="xs">
              <Button size="xs" variant="default" onClick={onDone}>
                {t("workspace.cancel")}
              </Button>
              <Button size="xs" type="submit" loading={save.isPending} disabled={!name.trim()}>
                {t("workspace.save")}
              </Button>
            </Group>
          </Group>
        )}
      </Stack>
    </form>
  );
}

export function TagsModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const tags = useTags();
  const rows = [...(tags.data ?? [])].sort((a, b) => compareNames(a.name, b.name));
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <Modal opened onClose={onClose} title={t("organization.tagsTitle")} size="lg">
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          {t("organization.tagsIntro")}
        </Text>
        {tags.isSuccess && rows.length === 0 && <Text c="dimmed">{t("organization.noTags")}</Text>}
        {rows.map((tag) =>
          editing === tag.id ? (
            <TagEditor key={tag.id} tag={tag} all={rows} onDone={() => setEditing(null)} />
          ) : (
            <Group key={tag.id} justify="space-between" wrap="nowrap" gap="xs">
              <Text truncate>
                {tag.name}{" "}
                <Text span size="xs" c="dimmed">
                  {tag.bookmarkCount}
                </Text>
              </Text>
              <Tooltip label={t("organization.edit")}>
                <ActionIcon
                  variant="subtle"
                  aria-label={`${tag.name}: ${t("organization.edit")}`}
                  onClick={() => setEditing(tag.id)}
                >
                  <IconPencil size={16} />
                </ActionIcon>
              </Tooltip>
            </Group>
          ),
        )}
      </Stack>
    </Modal>
  );
}

function TagEditor({ tag, all, onDone }: { tag: Tag; all: Tag[]; onDone: () => void }) {
  const { t } = useTranslation();
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();
  const [name, setName] = useState(tag.name);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const param = { workspaceId, tagId: tag.id };
  const cleaned = normalizeTagName(name);
  const target = cleaned
    ? all.find((o) => o.id !== tag.id && tagKey(o.name) === tagKey(cleaned))
    : undefined;
  const refresh = () => invalidateOrganization(queryClient, workspaceId);

  const save = useMutation({
    mutationFn: async () => {
      const res = await api.workspaces[":workspaceId"].tags[":tagId"].$patch({
        param,
        json: { name },
      });
      if (!res.ok) throw new Error(t("organization.errors.failed"));
    },
    onSuccess: async () => {
      await refresh();
      onDone();
    },
  });
  const remove = useMutation({
    mutationFn: async () => {
      const res = await api.workspaces[":workspaceId"].tags[":tagId"].$delete({ param });
      if (!res.ok && res.status !== 404) throw new Error(t("organization.errors.failed"));
    },
    onSuccess: async () => {
      await refresh();
      onDone();
    },
  });
  const error = save.error ?? remove.error;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (cleaned) save.mutate();
      }}
    >
      <Stack
        gap="xs"
        p="xs"
        style={{ border: "var(--cc-rule)", borderRadius: "var(--cc-radius-card)" }}
      >
        <TextInput
          label={t("organization.name")}
          required
          maxLength={MAX_TAG_NAME_LENGTH}
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
          description={target ? t("organization.mergeHint", { name: target.name }) : undefined}
        />
        {error && (
          <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
            {error.message}
          </Alert>
        )}
        {confirmDelete ? (
          <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
            <Stack gap="xs">
              <Text size="sm">
                {t("organization.deleteTagConfirm", { name: tag.name, count: tag.bookmarkCount })}
              </Text>
              <Group>
                <Button
                  color="danger"
                  size="xs"
                  loading={remove.isPending}
                  onClick={() => remove.mutate()}
                >
                  {t("organization.deleteReally")}
                </Button>
                <Button size="xs" variant="default" onClick={() => setConfirmDelete(false)}>
                  {t("workspace.cancel")}
                </Button>
              </Group>
            </Stack>
          </Alert>
        ) : (
          <Group justify="space-between">
            <Button
              variant="outline"
              size="xs"
              leftSection={<IconTrash size={14} />}
              onClick={() => setConfirmDelete(true)}
            >
              {t("bookmarks.delete")}
            </Button>
            <Group gap="xs">
              <Button size="xs" variant="default" onClick={onDone}>
                {t("workspace.cancel")}
              </Button>
              <Button size="xs" type="submit" loading={save.isPending} disabled={!cleaned}>
                {target ? t("organization.merge") : t("workspace.save")}
              </Button>
            </Group>
          </Group>
        )}
      </Stack>
    </form>
  );
}
