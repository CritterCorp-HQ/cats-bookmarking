import {
  MAX_BOOKMARK_DESCRIPTION_LENGTH,
  MAX_BOOKMARK_NOTE_LENGTH,
  MAX_BOOKMARK_TITLE_LENGTH,
  MAX_BOOKMARK_URL_LENGTH,
} from "@cats-bookmarking/core";
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  Image,
  Modal,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
  Tooltip,
} from "@mantine/core";
import { IconAlertTriangle, IconPencil, IconPlus, IconRefresh } from "@tabler/icons-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api.ts";
import { useFormat } from "../i18n/format.ts";
import { useCurrentWorkspace, useWorkspaceId } from "./workspaces.tsx";

type Bookmark = InferResponseType<
  (typeof api.workspaces)[":workspaceId"]["bookmarks"]["$get"],
  200
>[number];

/** The host without `www.`, shown next to the title. */
function hostOf(url: string) {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** The collection's start page: add a URL, see, edit and delete the bookmarks. */
export function BookmarksPage() {
  const { t } = useTranslation();
  const workspace = useCurrentWorkspace();
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();
  const [url, setUrl] = useState("");
  const [editing, setEditing] = useState<Bookmark | null>(null);
  const canEdit = workspace?.role !== "viewer";
  const queryKey = ["workspaces", workspaceId, "bookmarks"];

  const bookmarks = useQuery({
    queryKey,
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"].bookmarks.$get({ param: { workspaceId } });
      if (!res.ok) throw new Error(t("bookmarks.loadFailed"));
      return res.json();
    },
    // Page metadata arrives shortly after saving (ADR 0104): look again until nothing is pending.
    refetchInterval: (query) =>
      query.state.data?.some((b) => b.metadataStatus === "pending") ? 2000 : false,
  });

  const add = useMutation({
    mutationFn: async (value: string) => {
      const res = await api.workspaces[":workspaceId"].bookmarks.$post({
        param: { workspaceId },
        json: { url: value },
      });
      if (res.status === 400) throw new Error(t("bookmarks.invalidUrl"));
      if (!res.ok) throw new Error(t("bookmarks.addFailed"));
    },
    onSuccess: async () => {
      setUrl("");
      await queryClient.invalidateQueries({ queryKey });
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (url.trim()) add.mutate(url);
  };

  if (!workspace) return null;
  const list = bookmarks.data ?? [];
  return (
    <Stack gap="md" maw={860}>
      <Title order={2}>{workspace.name}</Title>

      {canEdit && (
        <form onSubmit={submit}>
          <Group align="flex-start" wrap="nowrap" gap="xs">
            <TextInput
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
                if (add.isError) add.reset();
              }}
              error={add.isError ? add.error.message : undefined}
              style={{ flex: 1 }}
            />
            <Button
              type="submit"
              leftSection={<IconPlus size={16} />}
              loading={add.isPending}
              disabled={!url.trim()}
            >
              {t("bookmarks.add")}
            </Button>
          </Group>
        </form>
      )}

      {bookmarks.isError && <Alert color="red">{t("bookmarks.loadFailed")}</Alert>}
      {bookmarks.isSuccess && list.length === 0 && (
        <Text c="dimmed">{canEdit ? t("bookmarks.empty") : t("bookmarks.emptyViewer")}</Text>
      )}
      <Stack gap="xs">
        {list.map((bookmark) => (
          <BookmarkRow
            key={bookmark.id}
            bookmark={bookmark}
            onEdit={canEdit ? () => setEditing(bookmark) : undefined}
          />
        ))}
      </Stack>

      {editing && (
        <EditBookmarkModal
          bookmark={editing}
          onClose={() => setEditing(null)}
          onChanged={() => queryClient.invalidateQueries({ queryKey })}
        />
      )}
    </Stack>
  );
}

function BookmarkRow({
  bookmark,
  onEdit,
}: {
  bookmark: Bookmark;
  onEdit: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  return (
    <Card withBorder padding="sm" radius="md">
      <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
        <Stack gap={2} style={{ minWidth: 0, flex: 1 }}>
          <Group gap="xs" wrap="nowrap">
            {bookmark.faviconUrl && <Favicon src={bookmark.faviconUrl} />}
            <Anchor
              href={bookmark.url}
              target="_blank"
              rel="noopener noreferrer"
              fw={600}
              lineClamp={2}
              style={{ overflowWrap: "anywhere" }}
            >
              {bookmark.title}
            </Anchor>
            {bookmark.duplicate && (
              <Tooltip label={t("bookmarks.duplicateHint")}>
                <Badge variant="light" color="yellow" style={{ flexShrink: 0 }}>
                  {t("bookmarks.duplicate")}
                </Badge>
              </Tooltip>
            )}
          </Group>
          <Text size="xs" c="dimmed" truncate>
            {hostOf(bookmark.url)} · {format.date(bookmark.createdAt)}
            {bookmark.createdByName ? ` · ${bookmark.createdByName}` : ""}
          </Text>
          {bookmark.description && (
            <Text size="sm" lineClamp={2}>
              {bookmark.description}
            </Text>
          )}
          {bookmark.note && (
            <Text size="sm" c="dimmed" fs="italic" lineClamp={3}>
              {bookmark.note}
            </Text>
          )}
        </Stack>
        {bookmark.imageUrl && <PreviewImage src={bookmark.imageUrl} />}
        {onEdit && (
          <ActionIcon
            variant="subtle"
            color="gray"
            onClick={onEdit}
            aria-label={t("bookmarks.edit")}
          >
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
  if (failed) return null;
  return (
    <Image
      src={src}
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
  if (failed) return null;
  return (
    <Image
      src={src}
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
  onClose,
  onChanged,
}: {
  bookmark: Bookmark;
  onClose: () => void;
  onChanged: () => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const workspaceId = useWorkspaceId();
  const [url, setUrl] = useState(bookmark.url);
  const [title, setTitle] = useState(bookmark.title);
  const [description, setDescription] = useState(bookmark.description ?? "");
  const [note, setNote] = useState(bookmark.note ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const param = { workspaceId, bookmarkId: bookmark.id };

  const save = useMutation({
    mutationFn: async () => {
      const res = await api.workspaces[":workspaceId"].bookmarks[":bookmarkId"].$patch({
        param,
        json: { url, title, description, note },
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

  const error = save.error ?? remove.error ?? refresh.error;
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
            label={t("bookmarks.description")}
            autosize
            minRows={2}
            maxRows={6}
            maxLength={MAX_BOOKMARK_DESCRIPTION_LENGTH}
            value={description}
            onChange={(e) => setDescription(e.currentTarget.value)}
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
          <Tooltip label={t("bookmarks.refreshHint")} multiline w={280}>
            <Button
              variant="light"
              size="xs"
              leftSection={<IconRefresh size={14} />}
              loading={refresh.isPending}
              disabled={bookmark.metadataStatus === "pending"}
              onClick={() => refresh.mutate()}
              style={{ alignSelf: "flex-start" }}
            >
              {bookmark.metadataStatus === "pending"
                ? t("bookmarks.metadataPending")
                : t("bookmarks.refresh")}
            </Button>
          </Tooltip>
          {bookmark.metadataStatus === "failed" && (
            <Text size="xs" c="dimmed">
              {t("bookmarks.metadataFailed")}
            </Text>
          )}
          {error && (
            <Alert color="red" icon={<IconAlertTriangle size={16} />}>
              {error.message}
            </Alert>
          )}
          {confirmDelete ? (
            <Alert color="red" icon={<IconAlertTriangle size={16} />}>
              <Stack gap="sm">
                <Text size="sm">{t("bookmarks.deleteConfirm")}</Text>
                <Group>
                  <Button color="red" loading={remove.isPending} onClick={() => remove.mutate()}>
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
              <Button variant="subtle" color="red" onClick={() => setConfirmDelete(true)}>
                {t("bookmarks.delete")}
              </Button>
              <Group gap="xs">
                <Button variant="default" onClick={onClose}>
                  {t("workspace.cancel")}
                </Button>
                <Button type="submit" loading={save.isPending} disabled={!url.trim()}>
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
