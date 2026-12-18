/**
 * The AI integration (ADR 0106, docs/domain/ai.md): the owners' settings card, the run status on
 * bookmarks, and the screen where editors accept or dismiss the AI's category suggestions.
 */
import {
  AI_DESCRIPTION_LANGUAGES,
  type AiDescriptionLanguage,
  compareNames,
  MAX_AI_API_KEY_LENGTH,
  MAX_AI_BASE_URL_LENGTH,
  MAX_AI_HINTS_LENGTH,
  MAX_AI_MODEL_LENGTH,
  MAX_CATEGORY_NAME_LENGTH,
} from "@cats-bookmarking/core";
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  Loader,
  PasswordInput,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
  Title,
  Tooltip,
} from "@mantine/core";
import {
  IconAlertTriangle,
  IconCheck,
  IconFolderPlus,
  IconFolderShare,
  IconInfoCircle,
  IconPlayerPause,
  IconRefresh,
  IconSparkles,
  IconTrash,
  IconX,
} from "@tabler/icons-react";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InferResponseType } from "hono/client";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api.ts";
import { useFormat } from "../i18n/format.ts";
import {
  type Bookmark,
  bookmarkListKey,
  bookmarksKey,
  categoryOptions,
  invalidateOrganization,
  useCategories,
} from "./organization.ts";
import { useCurrentWorkspace, useWorkspaceId } from "./workspaces.tsx";

export const aiKey = (workspaceId: string) => ["workspaces", workspaceId, "ai"];
const settingsKey = (workspaceId: string) => ["workspaces", workspaceId, "ai", "settings"];
const suggestionsKey = (workspaceId: string) => ["workspaces", workspaceId, "ai", "suggestions"];

/** Whether bookmarks of the collection wait for page metadata or an AI run. */
export function anythingPending(queryClient: QueryClient, workspaceId: string) {
  return queryClient
    .getQueriesData<{ items: Bookmark[] }>({ queryKey: bookmarkListKey(workspaceId) })
    .some(([, page]) =>
      page?.items.some((b) => b.aiStatus === "pending" || b.metadataStatus === "pending"),
    );
}

/** `{ active, suggestions }` for editors and owners; `undefined` for viewers. */
export function useAiStatus() {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();
  const canEdit = useCurrentWorkspace()?.role !== "viewer";
  return useQuery({
    queryKey: aiKey(workspaceId),
    enabled: canEdit,
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"].ai.$get({ param: { workspaceId } });
      if (!res.ok) throw new Error("failed");
      return res.json();
    },
    // Runs finish in the background and may leave suggestions.
    refetchInterval: () => (anythingPending(queryClient, workspaceId) ? 3000 : 60_000),
  }).data;
}

/** Starts AI runs for bookmarks (edit dialog, bulk bar, retry). */
export function useRunAi(onDone?: () => void) {
  const { t } = useTranslation();
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => {
      const res = await api.workspaces[":workspaceId"].ai.run.$post({
        param: { workspaceId },
        json: { ids },
      });
      if (res.status === 409) throw new Error(t("ai.runInactive"));
      if (!res.ok) throw new Error(t("ai.runFailed"));
      return res.json();
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: bookmarksKey(workspaceId) });
      onDone?.();
    },
  });
}

/** Marks a description the AI wrote. */
export function AiBadge() {
  const { t } = useTranslation();
  return (
    <Tooltip label={t("ai.badgeHint")}>
      <Badge
        component="span"
        size="xs"
        variant="light"
        leftSection={<IconSparkles size={10} />}
        style={{ flexShrink: 0, verticalAlign: "middle" }}
      >
        {t("ai.badge")}
      </Badge>
    </Tooltip>
  );
}

/** The run's state on a bookmark row: working, or failed with the reason and a retry. */
export function AiRunStatus({ bookmark, canRun }: { bookmark: Bookmark; canRun: boolean }) {
  const { t } = useTranslation();
  const run = useRunAi();
  if (bookmark.aiStatus === "pending") {
    return (
      <Badge
        size="sm"
        variant="light"
        leftSection={<Loader size={10} />}
        style={{ textTransform: "none", flexShrink: 0 }}
      >
        {t("ai.pending")}
      </Badge>
    );
  }
  if (bookmark.aiStatus !== "failed") return null;
  return (
    <Group gap={4} wrap="nowrap" style={{ flexShrink: 0 }}>
      <Tooltip label={t("ai.failedHint", { error: bookmark.aiError ?? "" })} multiline maw={320}>
        <Badge
          size="sm"
          color="danger"
          leftSection={<IconAlertTriangle size={10} />}
          style={{ textTransform: "none" }}
        >
          {t("ai.failed")}
        </Badge>
      </Tooltip>
      {canRun && (
        <Tooltip label={t("ai.retry")}>
          <ActionIcon
            size="sm"
            variant="subtle"
            aria-label={t("ai.retry")}
            loading={run.isPending}
            onClick={() => run.mutate([bookmark.id])}
          >
            <IconRefresh size={14} />
          </ActionIcon>
        </Tooltip>
      )}
    </Group>
  );
}

// --- Owners: settings -------------------------------------------------------------------

interface Form {
  baseUrl: string;
  apiKey: string;
  removeApiKey: boolean;
  model: string;
  enabled: boolean;
  auto: boolean;
  tags: boolean;
  allowNewTags: boolean;
  categories: boolean;
  description: boolean;
  descriptionLanguage: AiDescriptionLanguage | null;
  hints: string;
}

const emptyForm: Form = {
  baseUrl: "",
  apiKey: "",
  removeApiKey: false,
  model: "",
  enabled: true,
  auto: true,
  tags: true,
  allowNewTags: true,
  categories: true,
  description: true,
  descriptionLanguage: null,
  hints: "",
};

export function AiSettings() {
  const { t } = useTranslation();
  const { dateTime } = useFormat();
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();
  const key = settingsKey(workspaceId);
  const [form, setForm] = useState<Form | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const settings = useQuery({
    queryKey: key,
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"].ai.settings.$get({
        param: { workspaceId },
      });
      if (!res.ok) throw new Error(t("members.failed"));
      return res.json();
    },
  });
  const integration = settings.data?.integration ?? null;
  const current: Form =
    form ??
    (integration
      ? {
          ...emptyForm,
          baseUrl: integration.baseUrl,
          model: integration.model,
          enabled: integration.enabled,
          auto: integration.auto,
          tags: integration.tags,
          allowNewTags: integration.allowNewTags,
          categories: integration.categories,
          description: integration.description,
          descriptionLanguage: integration.descriptionLanguage,
          hints: integration.hints ?? "",
        }
      : emptyForm);
  const set = (patch: Partial<Form>) => setForm({ ...current, ...patch });

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: aiKey(workspaceId) });
    await queryClient.invalidateQueries({ queryKey: bookmarksKey(workspaceId) });
  };
  const save = useMutation({
    mutationFn: async () => {
      const { apiKey, removeApiKey, hints, ...rest } = current;
      const res = await api.workspaces[":workspaceId"].ai.settings.$put({
        param: { workspaceId },
        json: {
          ...rest,
          hints: hints.trim() || null,
          ...(removeApiKey ? { apiKey: null } : apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        },
      });
      if (res.status === 400) {
        const body = await res.json();
        const error = "error" in body ? body.error : null;
        if (error === "blocked_address") throw new Error(t("ai.settings.blockedAddress"));
        if (error === "unresolvable") throw new Error(t("ai.settings.unresolvable"));
      }
      if (!res.ok) throw new Error(t("ai.settings.saveFailed"));
      return res.json();
    },
    onSuccess: async (data) => {
      queryClient.setQueryData(key, data);
      setForm(null);
      test.reset();
      await refresh();
    },
  });
  const test = useMutation({
    mutationFn: async () => {
      const res = await api.workspaces[":workspaceId"].ai.test.$post({ param: { workspaceId } });
      if (!res.ok) throw new Error(t("members.failed"));
      return res.json();
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  const remove = useMutation({
    mutationFn: async () => {
      const res = await api.workspaces[":workspaceId"].ai.settings.$delete({
        param: { workspaceId },
      });
      if (!res.ok) throw new Error(t("members.failed"));
    },
    onSuccess: async () => {
      setConfirmDelete(false);
      setForm(null);
      test.reset();
      save.reset();
      await queryClient.invalidateQueries({ queryKey: key });
      await refresh();
    },
  });
  const clearDismissals = useMutation({
    mutationFn: async () => {
      const res = await api.workspaces[":workspaceId"].ai.dismissals.$delete({
        param: { workspaceId },
      });
      if (!res.ok) throw new Error(t("members.failed"));
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });

  const languages = [
    { value: "", label: t("ai.settings.languagePage") },
    ...AI_DESCRIPTION_LANGUAGES.map((code) => ({
      value: code,
      label: t(`ai.settings.languages.${code}`),
    })),
  ];
  const error = save.error ?? remove.error ?? clearDismissals.error ?? settings.error;
  const switchRow = (field: keyof Form, label: string, hint?: string, disabled = false) => (
    <Switch
      label={label}
      description={hint}
      checked={current[field] as boolean}
      disabled={disabled}
      onChange={(e) => set({ [field]: e.currentTarget.checked })}
    />
  );

  return (
    <Card withBorder padding="lg">
      <Stack gap="md">
        <div>
          <Group gap="xs">
            <IconSparkles size={18} />
            <Title order={4}>{t("ai.settings.title")}</Title>
            {integration && (
              <Badge
                {...(integration.enabled && { color: "success" })}
                leftSection={
                  integration.enabled ? <IconCheck size={12} /> : <IconPlayerPause size={12} />
                }
              >
                {integration.enabled
                  ? t("ai.settings.statusActive")
                  : t("ai.settings.statusPaused")}
              </Badge>
            )}
          </Group>
          <Text size="sm" c="dimmed">
            {t("ai.settings.intro")}
          </Text>
        </div>
        <Alert icon={<IconInfoCircle size={16} />}>{t("ai.settings.dataNotice")}</Alert>
        {settings.isSuccess && !integration && (
          <Text size="sm" c="dimmed">
            {t("ai.settings.notConfigured")}
          </Text>
        )}
        {integration?.lastError && integration.lastErrorAt && (
          <Alert
            color="danger"
            icon={<IconAlertTriangle size={16} />}
            title={t("ai.settings.lastError", { date: dateTime(integration.lastErrorAt) })}
          >
            <Text size="sm" style={{ overflowWrap: "anywhere" }}>
              {integration.lastError}
            </Text>
          </Alert>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Stack gap="sm">
            <TextInput
              label={t("ai.settings.baseUrl")}
              description={t("ai.settings.baseUrlHint")}
              placeholder="http://localhost:11434/v1"
              required
              maxLength={MAX_AI_BASE_URL_LENGTH}
              value={current.baseUrl}
              onChange={(e) => set({ baseUrl: e.currentTarget.value })}
            />
            <PasswordInput
              label={t("ai.settings.apiKey")}
              description={t("ai.settings.apiKeyHint")}
              placeholder={integration?.hasApiKey ? t("ai.settings.apiKeyStored") : undefined}
              autoComplete="off"
              maxLength={MAX_AI_API_KEY_LENGTH}
              disabled={current.removeApiKey}
              value={current.apiKey}
              onChange={(e) => set({ apiKey: e.currentTarget.value })}
            />
            {integration?.hasApiKey && (
              <Checkbox
                size="xs"
                label={t("ai.settings.removeApiKey")}
                checked={current.removeApiKey}
                onChange={(e) => set({ removeApiKey: e.currentTarget.checked, apiKey: "" })}
              />
            )}
            <TextInput
              label={t("ai.settings.model")}
              placeholder={t("ai.settings.modelPlaceholder")}
              required
              maxLength={MAX_AI_MODEL_LENGTH}
              value={current.model}
              onChange={(e) => set({ model: e.currentTarget.value })}
            />
            {switchRow("enabled", t("ai.settings.enabled"), t("ai.settings.enabledHint"))}
            {switchRow("auto", t("ai.settings.auto"), t("ai.settings.autoHint"))}
            {switchRow("tags", t("ai.settings.tags"), t("ai.settings.tagsHint"))}
            <Stack pl="xl" gap="sm">
              {switchRow("allowNewTags", t("ai.settings.allowNewTags"), undefined, !current.tags)}
            </Stack>
            {switchRow("categories", t("ai.settings.categories"), t("ai.settings.categoriesHint"))}
            {switchRow(
              "description",
              t("ai.settings.description"),
              t("ai.settings.descriptionHint"),
            )}
            <Select
              label={t("ai.settings.language")}
              data={languages}
              value={current.descriptionLanguage ?? ""}
              onChange={(value) =>
                set({ descriptionLanguage: (value || null) as AiDescriptionLanguage | null })
              }
              allowDeselect={false}
              disabled={!current.description}
            />
            <Textarea
              label={t("ai.settings.hints")}
              description={t("ai.settings.hintsHint")}
              autosize
              minRows={2}
              maxRows={6}
              maxLength={MAX_AI_HINTS_LENGTH}
              value={current.hints}
              onChange={(e) => set({ hints: e.currentTarget.value })}
            />
            {error && (
              <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
                {error.message}
              </Alert>
            )}
            {save.isSuccess && form === null && (
              <Group gap={4}>
                <IconCheck size={16} />
                <Text size="sm">{t("ai.settings.saved")}</Text>
              </Group>
            )}
            {test.data &&
              (test.data.ok ? (
                <Alert color="success" icon={<IconCheck size={16} />}>
                  {t("ai.settings.testOk")}
                </Alert>
              ) : (
                <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
                  {t("ai.settings.testFailed", { error: test.data.error })}
                </Alert>
              ))}
            <Group>
              <Button
                type="submit"
                loading={save.isPending}
                disabled={!current.baseUrl.trim() || !current.model.trim()}
              >
                {t("ai.settings.save")}
              </Button>
              {integration && (
                <Button
                  variant="default"
                  loading={test.isPending}
                  disabled={form !== null}
                  onClick={() => test.mutate()}
                >
                  {t("ai.settings.test")}
                </Button>
              )}
            </Group>
          </Stack>
        </form>

        {settings.data && settings.data.dismissals > 0 && (
          <Group gap="sm">
            <Text size="sm" c="dimmed">
              {t("ai.settings.dismissals", { count: settings.data.dismissals })}
            </Text>
            <Button
              size="compact-sm"
              variant="subtle"
              loading={clearDismissals.isPending}
              onClick={() => clearDismissals.mutate()}
            >
              {t("ai.settings.clearDismissals")}
            </Button>
          </Group>
        )}

        {integration &&
          (confirmDelete ? (
            <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
              <Stack gap="sm">
                <Text size="sm">{t("ai.settings.deleteConfirm")}</Text>
                <Group>
                  <Button color="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
                    {t("ai.settings.deleteReally")}
                  </Button>
                  <Button variant="default" onClick={() => setConfirmDelete(false)}>
                    {t("workspace.cancel")}
                  </Button>
                </Group>
              </Stack>
            </Alert>
          ) : (
            <Group>
              <Button
                variant="outline"
                leftSection={<IconTrash size={14} />}
                onClick={() => setConfirmDelete(true)}
              >
                {t("ai.settings.delete")}
              </Button>
            </Group>
          ))}
      </Stack>
    </Card>
  );
}

// --- Editors: suggestions ---------------------------------------------------------------

type Suggestion = InferResponseType<
  (typeof api.workspaces)[":workspaceId"]["ai"]["suggestions"]["$get"],
  200
>[number];

interface Target {
  key: string;
  kind: "new" | "move";
  /** The target: an existing category, or a new name below an optional parent. */
  categoryId: string | null;
  newName: string | null;
  newParentId: string | null;
  items: Suggestion[];
}

/** One group per target: new categories first, then moves, each alphabetical. */
function groupSuggestions(rows: readonly Suggestion[], labelOf: (id: string) => string): Target[] {
  const groups = new Map<string, Target>();
  for (const row of rows) {
    const key = row.categoryId
      ? `move:${row.categoryId}`
      : `new:${row.newName?.toLowerCase()}:${row.newParentId ?? ""}`;
    const group = groups.get(key) ?? {
      key,
      kind: row.categoryId ? ("move" as const) : ("new" as const),
      categoryId: row.categoryId,
      newName: row.newName,
      newParentId: row.newParentId,
      items: [],
    };
    group.items.push(row);
    groups.set(key, group);
  }
  const label = (g: Target) => (g.categoryId ? labelOf(g.categoryId) : (g.newName ?? ""));
  return [...groups.values()].sort((a, b) =>
    a.kind !== b.kind ? (a.kind === "new" ? -1 : 1) : compareNames(label(a), label(b)),
  );
}

export function SuggestionsPage() {
  const { t } = useTranslation();
  const workspaceId = useWorkspaceId();
  const categories = useCategories();
  const suggestions = useQuery({
    queryKey: suggestionsKey(workspaceId),
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"].ai.suggestions.$get({
        param: { workspaceId },
      });
      if (!res.ok) throw new Error(t("members.failed"));
      return res.json();
    },
  });
  const options = categoryOptions(categories.data ?? []);
  const labelOf = (id: string) => options.find((o) => o.value === id)?.label ?? "?";
  const groups = groupSuggestions(suggestions.data ?? [], labelOf);

  return (
    <Stack gap="md" maw={860}>
      <div>
        <Title order={3}>{t("ai.suggestions.title")}</Title>
        <Text size="sm" c="dimmed">
          {t("ai.suggestions.intro")}
        </Text>
      </div>
      {suggestions.isPending && <Loader size="sm" />}
      {suggestions.isError && (
        <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
          {suggestions.error.message}
        </Alert>
      )}
      {suggestions.data?.length === 0 && <Text c="dimmed">{t("ai.suggestions.empty")}</Text>}
      {groups.map((group) => (
        <SuggestionGroup key={group.key} group={group} options={options} labelOf={labelOf} />
      ))}
    </Stack>
  );
}

function SuggestionGroup({
  group,
  options,
  labelOf,
}: {
  group: Target;
  options: { value: string; label: string }[];
  labelOf: (id: string) => string;
}) {
  const { t } = useTranslation();
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();
  // Everything is preselected; people uncheck what they don't want.
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(new Set());
  const [name, setName] = useState(group.newName ?? "");
  const [parentId, setParentId] = useState<string | null>(group.newParentId);
  const selected = group.items.filter((item) => !unchecked.has(item.bookmarkId));

  const settle = async () => {
    await queryClient.invalidateQueries({ queryKey: aiKey(workspaceId) });
    await invalidateOrganization(queryClient, workspaceId);
  };
  const accept = useMutation({
    mutationFn: async (ids: string[]) => {
      const res = await api.workspaces[":workspaceId"].ai.suggestions.accept.$post({
        param: { workspaceId },
        json: {
          bookmarkIds: ids,
          target:
            group.kind === "move" && group.categoryId
              ? { categoryId: group.categoryId }
              : { newName: name, parentId },
        },
      });
      if (res.status === 400) throw new Error(t("ai.suggestions.tooDeep"));
      if (!res.ok) throw new Error(t("ai.suggestions.failed"));
    },
    onSettled: settle,
  });
  const dismiss = useMutation({
    mutationFn: async (ids: string[]) => {
      const res = await api.workspaces[":workspaceId"].ai.suggestions.dismiss.$post({
        param: { workspaceId },
        json: { bookmarkIds: ids },
      });
      if (!res.ok) throw new Error(t("ai.suggestions.failed"));
    },
    onSettled: settle,
  });
  const busy = accept.isPending || dismiss.isPending;
  const error = accept.error ?? dismiss.error;
  const ids = selected.map((item) => item.bookmarkId);

  let heading: ReactNode;
  if (group.kind === "move" && group.categoryId) {
    heading = (
      <Group gap="xs">
        <IconFolderShare size={18} />
        <Text fw={600}>
          {t("ai.suggestions.moveTo")}: {labelOf(group.categoryId)}
        </Text>
      </Group>
    );
  } else {
    heading = (
      <Stack gap="xs">
        <Group gap="xs">
          <IconFolderPlus size={18} />
          <Badge variant="light" style={{ textTransform: "none" }}>
            {t("ai.suggestions.newCategory")}
          </Badge>
        </Group>
        <Group grow align="flex-start">
          <TextInput
            label={t("ai.suggestions.name")}
            maxLength={MAX_CATEGORY_NAME_LENGTH}
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
          />
          <Select
            label={t("ai.suggestions.parent")}
            placeholder={t("ai.suggestions.topLevel")}
            data={options}
            value={parentId}
            onChange={setParentId}
            clearable
            searchable
          />
        </Group>
      </Stack>
    );
  }

  return (
    <Card withBorder padding="md" radius="md">
      <Stack gap="sm">
        {heading}
        <Stack gap={6}>
          {group.items.map((item) => (
            <Group key={item.bookmarkId} wrap="nowrap" gap="sm" align="flex-start">
              <Checkbox
                mt={2}
                aria-label={t("ai.suggestions.select", { title: item.title })}
                checked={!unchecked.has(item.bookmarkId)}
                onChange={() =>
                  setUnchecked((current) => {
                    const next = new Set(current);
                    if (!next.delete(item.bookmarkId)) next.add(item.bookmarkId);
                    return next;
                  })
                }
              />
              <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
                <Text size="sm" fw={500} truncate>
                  {item.title}
                </Text>
                <Text size="xs" c="dimmed" truncate>
                  {t("ai.suggestions.current", {
                    category: item.currentCategoryId
                      ? labelOf(item.currentCategoryId)
                      : t("organization.inbox"),
                  })}
                </Text>
              </Stack>
              <Tooltip label={t("ai.suggestions.accept")}>
                <ActionIcon
                  variant="light"
                  color="success"
                  aria-label={`${t("ai.suggestions.accept")}: ${item.title}`}
                  disabled={busy || (group.kind === "new" && !name.trim())}
                  onClick={() => accept.mutate([item.bookmarkId])}
                >
                  <IconCheck size={16} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label={t("ai.suggestions.dismiss")}>
                <ActionIcon
                  variant="light"
                  aria-label={`${t("ai.suggestions.dismiss")}: ${item.title}`}
                  disabled={busy}
                  onClick={() => dismiss.mutate([item.bookmarkId])}
                >
                  <IconX size={16} />
                </ActionIcon>
              </Tooltip>
            </Group>
          ))}
        </Stack>
        {error && (
          <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
            {error.message}
          </Alert>
        )}
        <Group gap="xs">
          <Button
            size="xs"
            leftSection={<IconCheck size={14} />}
            loading={accept.isPending}
            disabled={
              ids.length === 0 || dismiss.isPending || (group.kind === "new" && !name.trim())
            }
            onClick={() => accept.mutate(ids)}
          >
            {t("ai.suggestions.acceptSelected", { count: ids.length })}
          </Button>
          <Button
            size="xs"
            variant="default"
            leftSection={<IconX size={14} />}
            loading={dismiss.isPending}
            disabled={ids.length === 0 || accept.isPending}
            onClick={() => dismiss.mutate(ids)}
          >
            {t("ai.suggestions.dismissSelected")}
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}
