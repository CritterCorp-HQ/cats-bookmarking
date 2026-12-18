/** Actions on several selected bookmarks at once: move, tag, untag, delete. */
import { compareNames, MAX_TAG_NAME_LENGTH, normalizeTagNames } from "@cats-bookmarking/core";
import {
  Alert,
  Button,
  Group,
  Modal,
  MultiSelect,
  Paper,
  Select,
  Stack,
  TagsInput,
  Text,
} from "@mantine/core";
import {
  IconAlertTriangle,
  IconSparkles,
  IconTag,
  IconTagOff,
  IconTrash,
  IconX,
} from "@tabler/icons-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api.ts";
import { useAiStatus, useRunAi } from "./ai.tsx";
import {
  type Bookmark,
  categoryOptions,
  invalidateOrganization,
  useCategories,
  useTags,
} from "./organization.ts";
import { useWorkspaceId } from "./workspaces.tsx";

const INBOX_VALUE = "__inbox__";

export function BulkBar({
  ids,
  bookmarks,
  onClear,
}: {
  ids: string[];
  bookmarks: Bookmark[];
  onClear: () => void;
}) {
  const { t } = useTranslation();
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();
  const categories = useCategories();
  const tags = useTags();
  const [dialog, setDialog] = useState<"add" | "remove" | "delete" | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const ai = useAiStatus();
  const runAi = useRunAi();

  const close = () => {
    setDialog(null);
    setChosen([]);
  };
  const bulk = useMutation({
    mutationFn: async (change: {
      categoryId?: string | null;
      addTags?: string[];
      removeTags?: string[];
    }) => {
      const res = await api.workspaces[":workspaceId"].bookmarks.bulk.$post({
        param: { workspaceId },
        json: { ids, ...change },
      });
      if (!res.ok) throw new Error(t("organization.bulk.failed"));
    },
    onSuccess: async () => {
      await invalidateOrganization(queryClient, workspaceId);
      close();
    },
  });
  const remove = useMutation({
    mutationFn: async () => {
      const res = await api.workspaces[":workspaceId"].bookmarks["bulk-delete"].$post({
        param: { workspaceId },
        json: { ids },
      });
      if (!res.ok) throw new Error(t("organization.bulk.failed"));
    },
    onSuccess: async () => {
      await invalidateOrganization(queryClient, workspaceId);
      onClear();
      close();
    },
  });

  const present = [...new Set(bookmarks.flatMap((b) => b.tags))].sort(compareNames);
  const error = bulk.error ?? remove.error ?? runAi.error;

  return (
    <Paper withBorder p="xs" radius="md" pos="sticky" top={60} style={{ zIndex: 5 }}>
      <Stack gap="xs">
        <Group gap="xs" wrap="wrap">
          <Text size="sm" fw={600}>
            {t("organization.bulk.selected", { count: ids.length })}
          </Text>
          <Select
            size="xs"
            aria-label={t("organization.bulk.move")}
            placeholder={t("organization.bulk.move")}
            data={[
              { value: INBOX_VALUE, label: t("organization.inbox") },
              ...categoryOptions(categories.data ?? []),
            ]}
            value={null}
            onChange={(value) =>
              value && bulk.mutate({ categoryId: value === INBOX_VALUE ? null : value })
            }
            searchable
            w={200}
          />
          <Button
            size="xs"
            variant="default"
            leftSection={<IconTag size={14} />}
            onClick={() => setDialog("add")}
          >
            {t("organization.bulk.addTags")}
          </Button>
          <Button
            size="xs"
            variant="default"
            leftSection={<IconTagOff size={14} />}
            disabled={present.length === 0}
            onClick={() => setDialog("remove")}
          >
            {t("organization.bulk.removeTags")}
          </Button>
          {ai?.active && (
            <Button
              size="xs"
              variant="light"
              leftSection={<IconSparkles size={14} />}
              loading={runAi.isPending}
              onClick={() => runAi.mutate(ids)}
            >
              {t("ai.bulkRun")}
            </Button>
          )}
          <Button
            size="xs"
            variant="light"
            color="danger"
            leftSection={<IconTrash size={14} />}
            onClick={() => setDialog("delete")}
          >
            {t("bookmarks.delete")}
          </Button>
          <Button size="xs" variant="subtle" leftSection={<IconX size={14} />} onClick={onClear}>
            {t("organization.bulk.clear")}
          </Button>
        </Group>
        {error && dialog === null && (
          <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
            {error.message}
          </Alert>
        )}
        {runAi.data && !runAi.isPending && (
          <Text size="sm">{t("ai.bulkQueued", { count: runAi.data.queued })}</Text>
        )}
      </Stack>

      <Modal
        opened={dialog === "add"}
        onClose={close}
        title={t("organization.bulk.addTagsTitle", { count: ids.length })}
      >
        <Stack gap="sm">
          <TagsInput
            data-autofocus
            label={t("organization.tags")}
            description={t("organization.tagsHint")}
            data={(tags.data ?? []).map((tag) => tag.name)}
            value={chosen}
            onChange={setChosen}
            maxLength={MAX_TAG_NAME_LENGTH}
            splitChars={[","]}
          />
          {error && (
            <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
              {error.message}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={close}>
              {t("workspace.cancel")}
            </Button>
            <Button
              loading={bulk.isPending}
              disabled={normalizeTagNames(chosen).length === 0}
              onClick={() => bulk.mutate({ addTags: normalizeTagNames(chosen) })}
            >
              {t("organization.bulk.addTags")}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={dialog === "remove"}
        onClose={close}
        title={t("organization.bulk.removeTagsTitle", { count: ids.length })}
      >
        <Stack gap="sm">
          <MultiSelect
            label={t("organization.tags")}
            data={present}
            value={chosen}
            onChange={setChosen}
            searchable
          />
          {error && (
            <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
              {error.message}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={close}>
              {t("workspace.cancel")}
            </Button>
            <Button
              loading={bulk.isPending}
              disabled={chosen.length === 0}
              onClick={() => bulk.mutate({ removeTags: chosen })}
            >
              {t("organization.bulk.removeTags")}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal opened={dialog === "delete"} onClose={close} title={t("bookmarks.delete")}>
        <Stack gap="sm">
          <Text size="sm">{t("organization.bulk.deleteConfirm", { count: ids.length })}</Text>
          {error && (
            <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
              {error.message}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={close}>
              {t("workspace.cancel")}
            </Button>
            <Button color="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
              {t("bookmarks.deleteReally")}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Paper>
  );
}
