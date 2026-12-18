/**
 * The bookmarklet's popup (`/save?url=&title=&note=`, docs/domain/capture.md): a small window on the
 * app's own origin, so saving uses the normal session. Nothing is saved before the person clicks.
 */
import {
  MAX_BOOKMARK_NOTE_LENGTH,
  MAX_BOOKMARK_TITLE_LENGTH,
  MAX_BOOKMARK_URL_LENGTH,
  MAX_TAG_NAME_LENGTH,
  normalizeTagNames,
} from "@cats-bookmarking/core";
import {
  Alert,
  Box,
  Button,
  Group,
  Select,
  Stack,
  TagsInput,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { IconAlertTriangle, IconCheck } from "@tabler/icons-react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type FormEvent, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api.ts";
import { readLastWorkspace, rememberWorkspace } from "../last-workspace.ts";
import { meQuery } from "../session.ts";
import { categoryOptions, useCategoriesOf, useTagsOf } from "./organization.ts";

export interface SaveSearch {
  url?: string;
  title?: string;
  note?: string;
}

/** What the bookmarklet sent, cut to what the API accepts; anything but text is dropped. */
export function parseSaveSearch(search: Record<string, unknown>): SaveSearch {
  const text = (value: unknown, max: number) =>
    typeof value === "string" && value.trim() ? value.slice(0, max) : undefined;
  const url = text(search.url, MAX_BOOKMARK_URL_LENGTH);
  const title = text(search.title, MAX_BOOKMARK_TITLE_LENGTH);
  const note = text(search.note, MAX_BOOKMARK_NOTE_LENGTH);
  return { ...(url && { url }), ...(title && { title }), ...(note && { note }) };
}

/** Closes the window after saving; a tab the script did not open stays, and says so. */
const CLOSE_DELAY_MS = 1200;

export function SavePage({ search }: { search: SaveSearch }) {
  const { t } = useTranslation();
  const me = useQuery(meQuery);
  // Only collections one may add to.
  const writable = (me.data?.workspaces ?? []).filter((w) => w.role !== "viewer");
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const chosen =
    writable.find((w) => w.id === workspaceId) ??
    writable.find((w) => w.id === readLastWorkspace()) ??
    writable[0];

  return (
    <Box maw={520} mx="auto" p="md">
      <Stack gap="md">
        <Title pb="xs" style={{ borderBottom: "var(--cc-rule)" }} order={3}>
          {t("save.title")}
        </Title>
        {me.data && !chosen ? (
          <Alert color="warning" icon={<IconAlertTriangle size={16} />}>
            {t("save.noWorkspace")}
          </Alert>
        ) : chosen ? (
          <SaveForm
            // A fresh form per collection: its category and tags don't carry over.
            key={chosen.id}
            search={search}
            workspaceId={chosen.id}
            workspaces={writable}
            onWorkspace={setWorkspaceId}
          />
        ) : null}
      </Stack>
    </Box>
  );
}

function SaveForm({
  search,
  workspaceId,
  workspaces,
  onWorkspace,
}: {
  search: SaveSearch;
  workspaceId: string;
  workspaces: { id: string; name: string }[];
  onWorkspace: (id: string) => void;
}) {
  const { t } = useTranslation();
  const categories = useCategoriesOf(workspaceId);
  const tags = useTagsOf(workspaceId);
  const [url, setUrl] = useState(search.url ?? "");
  const [title, setTitle] = useState(search.title ?? "");
  const [note, setNote] = useState(search.note ?? "");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [chosenTags, setChosenTags] = useState<string[]>([]);
  const [closing, setClosing] = useState(false);

  const save = useMutation({
    mutationFn: async () => {
      const res = await api.workspaces[":workspaceId"].bookmarks.$post({
        param: { workspaceId },
        json: {
          url: url.trim(),
          ...(title.trim() && { title: title.trim() }),
          ...(note.trim() && { note: note.trim() }),
          ...(categoryId && { categoryId }),
          tags: normalizeTagNames(chosenTags),
        },
      });
      if (res.status === 400) throw new Error(t("bookmarks.invalidUrl"));
      if (!res.ok) throw new Error(t("bookmarks.addFailed"));
    },
    onSuccess: () => {
      rememberWorkspace(workspaceId);
      setClosing(true);
    },
  });

  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => window.close(), CLOSE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [closing]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (url.trim()) save.mutate();
  };

  if (closing) {
    return (
      <Alert color="success" icon={<IconCheck size={16} />} title={t("save.saved")}>
        {t("save.closeHint")}
      </Alert>
    );
  }

  return (
    <form onSubmit={submit}>
      <Stack gap="sm">
        <TextInput
          label={t("bookmarks.urlLabel")}
          type="text"
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          required
          pattern=".*\S.*"
          maxLength={MAX_BOOKMARK_URL_LENGTH}
          value={url}
          onChange={(e) => {
            setUrl(e.currentTarget.value);
            if (save.isError) save.reset();
          }}
        />
        <TextInput
          label={t("save.titleLabel")}
          maxLength={MAX_BOOKMARK_TITLE_LENGTH}
          value={title}
          onChange={(e) => setTitle(e.currentTarget.value)}
        />
        <Select
          label={t("shell.workspace")}
          allowDeselect={false}
          data={workspaces.map((w) => ({ value: w.id, label: w.name }))}
          value={workspaceId}
          onChange={(value) => value && onWorkspace(value)}
        />
        <Select
          label={t("organization.category")}
          placeholder={t("organization.inbox")}
          clearable
          searchable
          nothingFoundMessage={t("organization.noCategories")}
          data={categoryOptions(categories.data ?? [])}
          value={categoryId}
          onChange={setCategoryId}
        />
        <TagsInput
          label={t("organization.tags")}
          description={t("organization.tagsHint")}
          data={(tags.data ?? []).map((tag) => tag.name)}
          value={chosenTags}
          onChange={setChosenTags}
          maxLength={MAX_TAG_NAME_LENGTH}
          splitChars={[","]}
        />
        {(search.note || note) && (
          <Textarea
            label={t("save.noteLabel")}
            rows={3}
            maxLength={MAX_BOOKMARK_NOTE_LENGTH}
            value={note}
            onChange={(e) => setNote(e.currentTarget.value)}
          />
        )}
        {save.isError && (
          <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
            {save.error.message}
          </Alert>
        )}
        <Group justify="space-between">
          <Text size="xs" c="dimmed">
            {t("save.hint")}
          </Text>
          <Button type="submit" loading={save.isPending}>
            {t("save.save")}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
