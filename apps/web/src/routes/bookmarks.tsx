import {
  INBOX,
  MAX_BOOKMARK_DESCRIPTION_LENGTH,
  MAX_BOOKMARK_NOTE_LENGTH,
  MAX_BOOKMARK_TITLE_LENGTH,
  MAX_BOOKMARK_URL_LENGTH,
  MAX_TAG_NAME_LENGTH,
  MAX_TAGS_PER_BOOKMARK,
  parseBookmarkUrl,
  safeImageUrl,
  tagKey,
} from "@cats-bookmarking/core";
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  Image,
  Modal,
  Pagination,
  Select,
  Stack,
  TagsInput,
  Text,
  Textarea,
  TextInput,
  Title,
  Tooltip,
} from "@mantine/core";
import { useDebouncedValue, useHotkeys } from "@mantine/hooks";
import {
  IconAlertTriangle,
  IconFolder,
  IconPencil,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSparkles,
  IconTrash,
  IconX,
} from "@tabler/icons-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api.ts";
import styles from "../app.module.css";
import empty from "../assets/illustrations/empty-collection.png";
import none from "../assets/illustrations/no-results.png";
import { useFormat } from "../i18n/format.ts";
import { Scene } from "../scene.tsx";
import { AiBadge, AiRunStatus, useAiStatus, useRunAi } from "./ai.tsx";
import { BulkBar } from "./bookmarks-bulk.tsx";
import {
  type Bookmark,
  categoryOptions,
  invalidateOrganization,
  useBookmarkFilter,
  useBookmarks,
  useCategories,
  useTags,
} from "./organization.ts";
import { useCurrentWorkspace, useWorkspaceId } from "./workspaces.tsx";

/** The host without `www.`, shown next to the title. */
function hostOf(url: string) {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** The collection's start page: add a URL, see, filter, edit, organize and delete the bookmarks. */
export function BookmarksPage() {
  const { t } = useTranslation();
  const workspace = useCurrentWorkspace();
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();
  const [url, setUrl] = useState("");
  const [editing, setEditing] = useState<Bookmark | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const canEdit = workspace?.role !== "viewer";
  const { filter, set: setFilter } = useBookmarkFilter();

  const categories = useCategories();
  const tags = useTags();
  const categoryNames = new Map((categories.data ?? []).map((c) => [c.id, c.name]));
  // A deleted category leaves the URL pointing nowhere: treat it like "everything".
  const filterCategory =
    filter.category === INBOX || (filter.category && categoryNames.has(filter.category))
      ? filter.category
      : undefined;

  // One page of what matches, cut by the server. A category must be known before it is asked for.
  const bookmarks = useBookmarks(
    { category: filterCategory, tags: filter.tags, q: filter.q, page: filter.page },
    { enabled: !filter.category || categories.isSuccess },
  );
  const total = bookmarks.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (bookmarks.data?.pageSize ?? 1)));
  const page = filter.page ?? 1;
  const goToPage = (next: number) => {
    setFilter({ category: filter.category, tags: filter.tags, q: filter.q, page: next });
    window.scrollTo({ top: 0 });
  };
  // A page that no longer exists (the last bookmark on it was moved or deleted): the last one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the data decides
  useEffect(() => {
    if (bookmarks.isSuccess && !bookmarks.isPlaceholderData && page > pages) {
      setFilter(
        { category: filter.category, tags: filter.tags, q: filter.q, page: pages },
        { replace: true },
      );
    }
  }, [bookmarks.data, bookmarks.isPlaceholderData, pages]);

  // What is typed is applied to the address (and so to the request) after a short pause.
  const [invalidUrl, setInvalidUrl] = useState(false);
  const urlInput = useRef<HTMLInputElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState(filter.q ?? "");
  const [pause] = useDebouncedValue(typed, 250);
  // Only a pause in typing is a reason to navigate.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    const q = pause.trim() || undefined;
    if (q !== filter.q)
      setFilter({ category: filter.category, tags: filter.tags, q }, { replace: true });
  }, [pause]);
  // A query set from outside (a link, the back button) shows up in the field.
  useEffect(() => {
    setTyped((current) => (current.trim() === (filter.q ?? "") ? current : (filter.q ?? "")));
  }, [filter.q]);
  useHotkeys([["/", () => searchInput.current?.focus()]]);

  const add = useMutation({
    mutationFn: async (value: string) => {
      const res = await api.workspaces[":workspaceId"].bookmarks.$post({
        param: { workspaceId },
        json: {
          url: value,
          // Saved into the category that is open.
          ...(filterCategory && filterCategory !== INBOX && { categoryId: filterCategory }),
        },
      });
      if (res.status === 400) throw new Error(t("bookmarks.invalidUrl"));
      if (!res.ok) throw new Error(t("bookmarks.addFailed"));
    },
    onSuccess: async () => {
      setUrl("");
      await invalidateOrganization(queryClient, workspaceId);
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!parseBookmarkUrl(url)) {
      setInvalidUrl(true);
      urlInput.current?.focus();
      return;
    }
    add.mutate(url);
  };

  if (!workspace) return null;
  const searching = !!filter.q;
  const list = bookmarks.data?.items ?? [];
  const filtered = filterCategory !== undefined || filter.tags.length > 0;
  const shown = new Set(list.map((b) => b.id));
  // Only what is still on screen can be acted on.
  const picked = [...selected].filter((id) => shown.has(id));
  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const categoryLabel =
    filterCategory === INBOX
      ? t("organization.inbox")
      : filterCategory
        ? categoryOptions(categories.data ?? []).find((o) => o.value === filterCategory)?.label
        : undefined;

  return (
    <Stack gap="md" maw={860}>
      <Title order={2}>{workspace.name}</Title>

      {canEdit && (
        <form onSubmit={submit}>
          <Group align="flex-start" wrap="nowrap" gap="xs">
            <TextInput
              ref={urlInput}
              aria-label={t("bookmarks.urlLabel")}
              placeholder={t("bookmarks.urlPlaceholder")}
              type="text"
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              maxLength={MAX_BOOKMARK_URL_LENGTH}
              value={url}
              onChange={(e) => {
                setUrl(e.currentTarget.value);
                setInvalidUrl(false);
                if (add.isError) add.reset();
              }}
              error={
                invalidUrl ? t("bookmarks.invalidUrl") : add.isError ? add.error.message : undefined
              }
              style={{ flex: 1 }}
            />
            <Button type="submit" leftSection={<IconPlus size={16} />} loading={add.isPending}>
              {t("bookmarks.add")}
            </Button>
          </Group>
        </form>
      )}

      <TextInput
        ref={searchInput}
        type="search"
        aria-label={t("bookmarks.searchLabel")}
        placeholder={t("bookmarks.searchPlaceholder")}
        leftSection={<IconSearch size={16} />}
        rightSection={
          typed ? (
            <ActionIcon
              size="sm"
              variant="subtle"
              aria-label={t("bookmarks.searchClear")}
              onClick={() => {
                setTyped("");
                searchInput.current?.focus();
              }}
            >
              <IconX size={14} />
            </ActionIcon>
          ) : undefined
        }
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        maxLength={200}
        value={typed}
        onChange={(e) => setTyped(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setTyped("");
            e.currentTarget.blur();
          }
        }}
      />

      {filtered && (
        <Group gap="xs">
          {categoryLabel && (
            <Badge
              size="lg"
              variant="light"
              leftSection={<IconFolder size={12} />}
              rightSection={
                <ActionIcon
                  size="xs"
                  variant="transparent"
                  aria-label={t("organization.removeFilter", { name: categoryLabel })}
                  onClick={() => setFilter({ category: undefined, tags: filter.tags, q: filter.q })}
                >
                  <IconX size={12} />
                </ActionIcon>
              }
              style={{ textTransform: "none" }}
            >
              {categoryLabel}
            </Badge>
          )}
          {filter.tags.map((tag) => (
            <Badge
              key={tag}
              styles={{ root: { background: "var(--tag-fill, transparent)" } }}
              className={styles.tag}
              size="lg"
              variant="light"
              rightSection={
                <ActionIcon
                  size="xs"
                  variant="transparent"
                  aria-label={t("organization.removeFilter", { name: tag })}
                  onClick={() =>
                    setFilter({
                      category: filterCategory,
                      tags: filter.tags.filter((name) => tagKey(name) !== tagKey(tag)),
                      q: filter.q,
                    })
                  }
                >
                  <IconX size={12} />
                </ActionIcon>
              }
              style={{ textTransform: "none" }}
            >
              {tag}
            </Badge>
          ))}
          <Button
            size="compact-sm"
            variant="subtle"
            onClick={() => setFilter({ category: undefined, tags: [], q: filter.q })}
          >
            {t("organization.clearFilter")}
          </Button>
        </Group>
      )}

      {canEdit && picked.length > 0 && (
        <BulkBar
          ids={picked}
          bookmarks={list.filter((b) => selected.has(b.id))}
          onClear={() => setSelected(new Set())}
        />
      )}
      {canEdit && list.length > 0 && picked.length === 0 && (
        <Checkbox
          size="xs"
          label={t("organization.selectAll", { count: list.length })}
          checked={false}
          onChange={() => setSelected(new Set(list.map((b) => b.id)))}
        />
      )}

      {bookmarks.isError && (
        <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
          {searching ? t("bookmarks.searchFailed") : t("bookmarks.loadFailed")}
        </Alert>
      )}
      {bookmarks.isSuccess && total === 0 && (
        <Scene compact art={searching || filtered ? none : empty}>
          <Stack align="flex-start">
            <Title order={3}>
              {searching
                ? t("bookmarks.searchNoResults", { query: filter.q })
                : filtered
                  ? t("organization.nothingMatches")
                  : canEdit
                    ? t("bookmarks.empty")
                    : t("bookmarks.emptyViewer")}
            </Title>
            {searching || filtered ? (
              <Button onClick={() => setFilter({ category: undefined, tags: [], q: undefined })}>
                {t("organization.clearFilter")}
              </Button>
            ) : canEdit ? (
              <Button onClick={() => urlInput.current?.focus()}>{t("common.enterUrl")}</Button>
            ) : (
              <Button component="a" href="/workspaces">
                {t("shell.allWorkspaces")}
              </Button>
            )}
          </Stack>
        </Scene>
      )}
      <Stack gap="xs">
        {list.map((bookmark) => (
          <BookmarkRow
            key={bookmark.id}
            bookmark={bookmark}
            categoryName={
              bookmark.categoryId && filterCategory !== bookmark.categoryId
                ? categoryNames.get(bookmark.categoryId)
                : undefined
            }
            selected={canEdit ? selected.has(bookmark.id) : undefined}
            onSelect={() => toggle(bookmark.id)}
            onTag={(tag) =>
              filter.tags.some((name) => tagKey(name) === tagKey(tag))
                ? undefined
                : setFilter({ category: filterCategory, tags: [...filter.tags, tag], q: filter.q })
            }
            onEdit={canEdit ? () => setEditing(bookmark) : undefined}
          />
        ))}
      </Stack>

      {pages > 1 && (
        <Pagination
          total={pages}
          value={page}
          onChange={goToPage}
          withEdges
          getControlProps={(control) => ({ "aria-label": t(`bookmarks.page.${control}`) })}
          getItemProps={(item) => ({ "aria-label": t("bookmarks.page.item", { page: item }) })}
          aria-label={t("bookmarks.page.label", { page, pages })}
          mx="auto"
        />
      )}

      {editing && (
        <EditBookmarkModal
          bookmark={editing}
          knownTags={(tags.data ?? []).map((tag) => tag.name)}
          categories={categoryOptions(categories.data ?? [])}
          onClose={() => setEditing(null)}
          onChanged={() => invalidateOrganization(queryClient, workspaceId)}
        />
      )}
    </Stack>
  );
}

function BookmarkRow({
  bookmark,
  categoryName,
  selected,
  onSelect,
  onTag,
  onEdit,
}: {
  bookmark: Bookmark;
  /** Shown when the list isn't already limited to this bookmark's category. */
  categoryName: string | undefined;
  /** `undefined` for viewers: no checkbox. */
  selected: boolean | undefined;
  onSelect: () => void;
  onTag: (tag: string) => void;
  onEdit: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  return (
    <Card className={styles.row} style={{ boxShadow: "var(--lift, none)" }} withBorder padding="sm">
      <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
        {selected !== undefined && (
          <Checkbox
            checked={selected}
            onChange={onSelect}
            aria-label={t("organization.select", { title: bookmark.title })}
            mt={2}
          />
        )}
        <Stack gap={2} style={{ minWidth: 0, flex: 1 }}>
          <Group gap="xs">
            <Group gap="xs" wrap="nowrap" style={{ minWidth: 0, flex: "1 1 160px" }}>
              {bookmark.faviconUrl && <Favicon src={bookmark.faviconUrl} />}
              <Anchor
                href={bookmark.url}
                target="_blank"
                rel="noopener noreferrer"
                fw={600}
                lineClamp={2}
                style={{ overflowWrap: "anywhere", minWidth: 0, flex: "0 1 auto" }}
              >
                {bookmark.title}
              </Anchor>
            </Group>
            {bookmark.duplicate && (
              <Tooltip label={t("bookmarks.duplicateHint")}>
                <Badge
                  color="warning"
                  leftSection={<IconAlertTriangle size={10} />}
                  style={{ flexShrink: 0 }}
                >
                  {t("bookmarks.duplicate")}
                </Badge>
              </Tooltip>
            )}
            <AiRunStatus bookmark={bookmark} canRun={onEdit !== undefined} />
          </Group>
          <Text size="xs" c="dimmed" truncate>
            {hostOf(bookmark.url)} · {format.date(bookmark.createdAt)}
            {bookmark.createdByName ? ` · ${bookmark.createdByName}` : ""}
            {categoryName && (
              <>
                {" "}
                · <IconFolder size={12} /> {categoryName}
              </>
            )}
          </Text>
          {bookmark.description && (
            <Text size="sm" lineClamp={2}>
              {bookmark.descriptionSource === "ai" && (
                <>
                  <AiBadge />{" "}
                </>
              )}
              {bookmark.description}
            </Text>
          )}
          {bookmark.note && (
            <Text size="sm" c="dimmed" fs="italic" lineClamp={3}>
              {bookmark.note}
            </Text>
          )}
          {bookmark.tags.length > 0 && (
            <Group gap={4} mt={2}>
              {bookmark.tags.map((tag) => (
                <Badge
                  key={tag}
                  styles={{ root: { background: "var(--tag-fill, transparent)" } }}
                  className={styles.tag}
                  size="sm"
                  variant="light"
                  component="button"
                  type="button"
                  onClick={() => onTag(tag)}
                  style={{ cursor: "pointer", textTransform: "none" }}
                >
                  {tag}
                </Badge>
              ))}
            </Group>
          )}
        </Stack>
        {bookmark.imageUrl && <PreviewImage src={bookmark.imageUrl} />}
        {onEdit && (
          <ActionIcon variant="subtle" onClick={onEdit} aria-label={t("bookmarks.edit")}>
            <IconPencil size={18} />
          </ActionIcon>
        )}
      </Group>
    </Card>
  );
}

/** Hotlinked from the page; hidden again when it doesn't load. */
function Favicon({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  const url = safeImageUrl(src);
  if (failed || !url) return null;
  return (
    <Image
      src={url}
      alt=""
      w={16}
      h={16}
      fit="contain"
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
      style={{ flexShrink: 0 }}
    />
  );
}

function PreviewImage({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  const url = safeImageUrl(src);
  if (failed || !url) return null;
  return (
    <Image
      src={url}
      alt=""
      w={96}
      h={64}
      radius="sm"
      fit="cover"
      referrerPolicy="no-referrer"
      loading="lazy"
      onError={() => setFailed(true)}
      style={{ flexShrink: 0 }}
    />
  );
}

function EditBookmarkModal({
  bookmark,
  knownTags,
  categories,
  onClose,
  onChanged,
}: {
  bookmark: Bookmark;
  /** Every tag of the collection, offered while typing. */
  knownTags: string[];
  categories: { value: string; label: string }[];
  onClose: () => void;
  onChanged: () => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const workspaceId = useWorkspaceId();
  const [url, setUrl] = useState(bookmark.url);
  const [title, setTitle] = useState(bookmark.title);
  const [description, setDescription] = useState(bookmark.description ?? "");
  const [note, setNote] = useState(bookmark.note ?? "");
  const [categoryId, setCategoryId] = useState<string | null>(bookmark.categoryId);
  const [tagNames, setTagNames] = useState<string[]>(bookmark.tags);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const param = { workspaceId, bookmarkId: bookmark.id };
  const ai = useAiStatus();
  const runAi = useRunAi(onClose);

  const save = useMutation({
    mutationFn: async () => {
      const res = await api.workspaces[":workspaceId"].bookmarks[":bookmarkId"].$patch({
        param,
        json: { url, title, description, note, categoryId, tags: tagNames },
      });
      if (res.status === 400) throw new Error(t("bookmarks.invalidUrl"));
      if (!res.ok) throw new Error(t("bookmarks.saveFailed"));
    },
    onSuccess: async () => {
      await onChanged();
      onClose();
    },
  });
  const remove = useMutation({
    mutationFn: async () => {
      const res = await api.workspaces[":workspaceId"].bookmarks[":bookmarkId"].$delete({ param });
      if (!res.ok && res.status !== 404) throw new Error(t("bookmarks.deleteFailed"));
    },
    onSuccess: async () => {
      await onChanged();
      onClose();
    },
  });

  const refresh = useMutation({
    mutationFn: async () => {
      const res = await api.workspaces[":workspaceId"].bookmarks[":bookmarkId"].refresh.$post({
        param,
      });
      if (!res.ok) throw new Error(t("bookmarks.refreshFailed"));
    },
    onSuccess: async () => {
      await onChanged();
      onClose();
    },
  });

  const error = save.error ?? remove.error ?? refresh.error ?? runAi.error;
  return (
    <Modal opened onClose={onClose} title={t("bookmarks.editTitle")} fullScreen={false}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Stack gap="sm">
          <TextInput
            label={t("bookmarks.url")}
            required
            pattern=".*\S.*"
            maxLength={MAX_BOOKMARK_URL_LENGTH}
            value={url}
            onChange={(e) => setUrl(e.currentTarget.value)}
          />
          <TextInput
            label={t("bookmarks.titleField")}
            maxLength={MAX_BOOKMARK_TITLE_LENGTH}
            value={title}
            onChange={(e) => setTitle(e.currentTarget.value)}
          />
          <Textarea
            label={
              <>
                {t("bookmarks.description")}{" "}
                {bookmark.descriptionSource === "ai" && description === bookmark.description && (
                  <AiBadge />
                )}
              </>
            }
            autosize
            minRows={2}
            maxRows={6}
            maxLength={MAX_BOOKMARK_DESCRIPTION_LENGTH}
            value={description}
            onChange={(e) => setDescription(e.currentTarget.value)}
          />
          <Select
            label={t("organization.category")}
            placeholder={t("organization.inbox")}
            data={categories}
            value={categoryId}
            onChange={setCategoryId}
            clearable
            searchable
            nothingFoundMessage={t("organization.noCategories")}
          />
          <TagsInput
            label={t("organization.tags")}
            description={t("organization.tagsHint")}
            data={knownTags}
            value={tagNames}
            onChange={setTagNames}
            maxTags={MAX_TAGS_PER_BOOKMARK}
            maxLength={MAX_TAG_NAME_LENGTH}
            splitChars={[","]}
            clearable
          />
          <Textarea
            label={t("bookmarks.note")}
            description={t("bookmarks.noteHint")}
            autosize
            minRows={2}
            maxRows={8}
            maxLength={MAX_BOOKMARK_NOTE_LENGTH}
            value={note}
            onChange={(e) => setNote(e.currentTarget.value)}
          />
          <Group gap="xs">
            <Tooltip label={t("bookmarks.refreshHint")} multiline w={280}>
              <Button
                variant="light"
                size="xs"
                leftSection={<IconRefresh size={14} />}
                loading={refresh.isPending}
                disabled={bookmark.metadataStatus === "pending"}
                onClick={() => refresh.mutate()}
              >
                {bookmark.metadataStatus === "pending"
                  ? t("bookmarks.metadataPending")
                  : t("bookmarks.refresh")}
              </Button>
            </Tooltip>
            {ai?.active && (
              <Tooltip label={t("ai.runHint")} multiline w={300}>
                <Button
                  variant="light"
                  size="xs"
                  leftSection={<IconSparkles size={14} />}
                  loading={runAi.isPending}
                  disabled={bookmark.aiStatus === "pending"}
                  onClick={() => runAi.mutate([bookmark.id])}
                >
                  {bookmark.aiStatus === "pending" ? t("ai.pending") : t("ai.run")}
                </Button>
              </Tooltip>
            )}
          </Group>
          {bookmark.metadataStatus === "failed" && (
            <Text size="xs" c="dimmed">
              {t("bookmarks.metadataFailed")}
            </Text>
          )}
          {bookmark.aiStatus === "failed" && (
            <Group gap={4} wrap="nowrap" align="flex-start">
              <IconAlertTriangle size={14} style={{ flexShrink: 0 }} />
              <Text size="xs" style={{ overflowWrap: "anywhere" }}>
                {t("ai.failedHint", { error: bookmark.aiError ?? "" })}
              </Text>
            </Group>
          )}
          {error && (
            <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
              {error.message}
            </Alert>
          )}
          {confirmDelete ? (
            <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
              <Stack gap="sm">
                <Text size="sm">{t("bookmarks.deleteConfirm")}</Text>
                <Group>
                  <Button color="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
                    {t("bookmarks.deleteReally")}
                  </Button>
                  <Button variant="default" onClick={() => setConfirmDelete(false)}>
                    {t("workspace.cancel")}
                  </Button>
                </Group>
              </Stack>
            </Alert>
          ) : (
            <Group justify="space-between">
              <Button
                variant="outline"
                leftSection={<IconTrash size={14} />}
                onClick={() => setConfirmDelete(true)}
              >
                {t("bookmarks.delete")}
              </Button>
              <Group gap="xs">
                <Button variant="default" onClick={onClose}>
                  {t("workspace.cancel")}
                </Button>
                <Button type="submit" loading={save.isPending}>
                  {t("workspace.save")}
                </Button>
              </Group>
            </Group>
          )}
        </Stack>
      </form>
    </Modal>
  );
}
