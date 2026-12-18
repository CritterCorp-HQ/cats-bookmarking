/**
 * The drop link (ADR 0102): the public page that takes a link without a session, the owner's
 * settings card for the link, and the inbox where editors approve what was dropped.
 */
import { MAX_BOOKMARK_URL_LENGTH, MAX_DROP_NOTE_LENGTH } from "@cats-bookmarking/core";
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  CopyButton,
  Group,
  Loader,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
  Tooltip,
} from "@mantine/core";
import { IconAlertTriangle, IconCheck, IconCopy, IconInbox, IconTrash } from "@tabler/icons-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api.ts";
import { useFormat } from "../i18n/format.ts";
import { useWorkspaceId } from "./workspaces.tsx";

// --- Public page ------------------------------------------------------------------

type Outcome = "sent" | "invalid" | "tooFast" | "dead" | "failed";

/**
 * Remembers nothing on the device: no cookies are sent or kept (`credentials: "omit"`), nothing
 * goes to local storage, and the page shows no data of the collection.
 */
export function DropPage() {
  const { token } = useParams({ strict: false }) as { token: string };
  return <DropForm token={token} />;
}

export function DropForm({ token }: { token: string }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState(false);
  const endpoint = `/api/drop/${encodeURIComponent(token)}`;

  const alive = useQuery({
    queryKey: ["drop", token],
    retry: false,
    queryFn: async () => {
      const res = await fetch(endpoint, { credentials: "omit" });
      if (res.status === 404) return false;
      if (!res.ok) throw new Error("failed");
      return true;
    },
  });

  async function submit() {
    setBusy(true);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        credentials: "omit",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url, ...(note.trim() && { note }) }),
      });
      const next: Outcome =
        res.status === 202
          ? "sent"
          : res.status === 400
            ? "invalid"
            : res.status === 429
              ? "tooFast"
              : res.status === 404
                ? "dead"
                : "failed";
      setOutcome(next);
      if (next === "sent") {
        setUrl("");
        setNote("");
      }
    } catch {
      setOutcome("failed");
    } finally {
      setBusy(false);
    }
  }

  if (alive.isPending) return <Loader size="sm" mx="auto" display="block" />;
  if (alive.data === false || outcome === "dead") {
    return (
      <Stack gap="xs">
        <Title order={3}>{t("drop.deadTitle")}</Title>
        <Text c="dimmed">{t("drop.deadBody")}</Text>
      </Stack>
    );
  }

  return (
    <Stack gap="md">
      <div>
        <Title order={3}>{t("drop.title")}</Title>
        <Text size="sm" c="dimmed">
          {t("drop.intro")}
        </Text>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Stack gap="sm">
          <TextInput
            label={t("drop.url")}
            placeholder="https://"
            required
            autoFocus
            maxLength={MAX_BOOKMARK_URL_LENGTH}
            value={url}
            onChange={(e) => setUrl(e.currentTarget.value)}
          />
          <Textarea
            label={t("drop.note")}
            maxLength={MAX_DROP_NOTE_LENGTH}
            rows={3}
            value={note}
            onChange={(e) => setNote(e.currentTarget.value)}
          />
          <Button type="submit" loading={busy} disabled={url.trim() === ""}>
            {t("drop.send")}
          </Button>
        </Stack>
      </form>
      {outcome === "sent" && (
        <Alert color="success" icon={<IconCheck size={16} />}>
          {t("drop.sent")}
        </Alert>
      )}
      {(outcome === "invalid" || outcome === "tooFast" || outcome === "failed") && (
        <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
          {t(`drop.${outcome}`)}
        </Alert>
      )}
    </Stack>
  );
}

// --- Owner: the link ----------------------------------------------------------------

export function DropLinkSettings() {
  const { t } = useTranslation();
  const { dateTime } = useFormat();
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();
  const key = ["workspaces", workspaceId, "drop-link"];
  const [confirmReplace, setConfirmReplace] = useState(false);

  const status = useQuery({
    queryKey: key,
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"]["drop-link"].$get({
        param: { workspaceId },
      });
      if (!res.ok) throw new Error(t("members.failed"));
      return res.json();
    },
  });
  // The address comes back once, with the response that created it.
  const create = useMutation({
    mutationFn: async () => {
      const res = await api.workspaces[":workspaceId"]["drop-link"].$post({
        param: { workspaceId },
      });
      if (!res.ok) throw new Error(t("members.failed"));
      return res.json();
    },
    onSuccess: async () => {
      setConfirmReplace(false);
      await queryClient.invalidateQueries({ queryKey: key });
    },
  });
  const disable = useMutation({
    mutationFn: async () => {
      const res = await api.workspaces[":workspaceId"]["drop-link"].$delete({
        param: { workspaceId },
      });
      if (!res.ok) throw new Error(t("members.failed"));
    },
    onSuccess: async () => {
      create.reset();
      await queryClient.invalidateQueries({ queryKey: key });
    },
  });

  const active = status.data?.active === true;
  const error = create.error ?? disable.error ?? status.error;
  return (
    <Card withBorder padding="lg">
      <Stack gap="md">
        <div>
          <Title order={4}>{t("drop.settingsTitle")}</Title>
          <Text size="sm" c="dimmed">
            {t("drop.settingsIntro")}
          </Text>
        </div>

        {create.data && (
          <Alert color="success" icon={<IconCheck size={16} />} title={t("drop.linkReady")}>
            <Group wrap="nowrap" gap="xs">
              <TextInput
                readOnly
                aria-label={t("drop.linkReady")}
                value={create.data.url}
                onFocus={(e) => e.currentTarget.select()}
                style={{ flex: 1 }}
              />
              <CopyButton value={create.data.url}>
                {({ copied, copy }) => (
                  <Button
                    variant="default"
                    leftSection={copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
                    onClick={copy}
                  >
                    {copied ? t("members.copied") : t("members.copy")}
                  </Button>
                )}
              </CopyButton>
            </Group>
          </Alert>
        )}
        {error && (
          <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
            {error.message}
          </Alert>
        )}

        {status.data &&
          (active ? (
            <Stack gap="sm">
              <Text size="sm">
                {t("drop.active", {
                  date: status.data.createdAt ? dateTime(status.data.createdAt) : "",
                })}
              </Text>
              {confirmReplace ? (
                <Alert color="warning" icon={<IconAlertTriangle size={16} />}>
                  <Stack gap="sm">
                    <Text size="sm">{t("drop.replaceConfirm")}</Text>
                    <Group>
                      <Button loading={create.isPending} onClick={() => create.mutate()}>
                        {t("drop.replaceReally")}
                      </Button>
                      <Button variant="default" onClick={() => setConfirmReplace(false)}>
                        {t("workspace.cancel")}
                      </Button>
                    </Group>
                  </Stack>
                </Alert>
              ) : (
                <Group>
                  <Button variant="default" onClick={() => setConfirmReplace(true)}>
                    {t("drop.replace")}
                  </Button>
                  <Button
                    variant="subtle"
                    color="danger"
                    loading={disable.isPending}
                    onClick={() => disable.mutate()}
                  >
                    {t("drop.disable")}
                  </Button>
                </Group>
              )}
            </Stack>
          ) : (
            <Group>
              <Button loading={create.isPending} onClick={() => create.mutate()}>
                {t("drop.create")}
              </Button>
            </Group>
          ))}
      </Stack>
    </Card>
  );
}

// --- Editors: the inbox --------------------------------------------------------------

export const inboxKey = (workspaceId: string) => ["workspaces", workspaceId, "inbox"];

/** Number of entries waiting for approval; `undefined` while unknown or for viewers. */
export function useInboxCount(workspaceId: string, enabled: boolean) {
  return useQuery({
    queryKey: inboxKey(workspaceId),
    enabled,
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"].inbox.$get({ param: { workspaceId } });
      if (!res.ok) throw new Error("failed");
      return res.json();
    },
    refetchInterval: 60_000,
    select: (rows) => rows.length,
  });
}

export function InboxPage() {
  const { t } = useTranslation();
  const { dateTime } = useFormat();
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();
  const key = inboxKey(workspaceId);

  const entries = useQuery({
    queryKey: key,
    queryFn: async () => {
      const res = await api.workspaces[":workspaceId"].inbox.$get({ param: { workspaceId } });
      if (!res.ok) throw new Error(t("members.failed"));
      return res.json();
    },
  });
  const settle = useMutation({
    mutationFn: async ({ entryId, approve }: { entryId: string; approve: boolean }) => {
      const param = { workspaceId, entryId };
      const res = approve
        ? await api.workspaces[":workspaceId"].inbox[":entryId"].approve.$post({ param })
        : await api.workspaces[":workspaceId"].inbox[":entryId"].$delete({ param });
      // Someone else already settled it: the refreshed list shows that.
      if (!res.ok && res.status !== 404) throw new Error(t("members.failed"));
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: key });
      await queryClient.invalidateQueries({ queryKey: ["workspaces", workspaceId, "bookmarks"] });
    },
  });

  return (
    <Stack gap="md">
      <div>
        <Title order={3}>{t("inbox.title")}</Title>
        <Text size="sm" c="dimmed">
          {t("inbox.intro")}
        </Text>
      </div>
      {entries.isPending && <Loader size="sm" />}
      {entries.isError && (
        <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
          {entries.error.message}
        </Alert>
      )}
      {settle.isError && (
        <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
          {settle.error.message}
        </Alert>
      )}
      {entries.data?.length === 0 && (
        <Group gap="xs" c="dimmed">
          <IconInbox size={18} stroke={1.5} />
          <Text>{t("inbox.empty")}</Text>
        </Group>
      )}
      {entries.data?.map((entry) => (
        <Card key={entry.id} withBorder padding="sm">
          <Group justify="space-between" wrap="nowrap" align="flex-start">
            <Stack gap={2} style={{ minWidth: 0 }}>
              {/* Plain text on purpose: an unapproved address must not be one click from opening. */}
              <Text fw={500} style={{ overflowWrap: "anywhere" }}>
                {entry.url}
              </Text>
              {entry.note && (
                <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                  {entry.note}
                </Text>
              )}
              <Text size="xs" c="dimmed">
                {dateTime(entry.createdAt)}
              </Text>
            </Stack>
            <Group gap="xs" wrap="nowrap">
              <Tooltip label={t("inbox.approve")}>
                <ActionIcon
                  color="success"
                  variant="light"
                  aria-label={t("inbox.approve")}
                  loading={settle.isPending && settle.variables?.entryId === entry.id}
                  onClick={() => settle.mutate({ entryId: entry.id, approve: true })}
                >
                  <IconCheck size={16} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label={t("inbox.discard")}>
                <ActionIcon
                  color="danger"
                  variant="light"
                  aria-label={t("inbox.discard")}
                  disabled={settle.isPending}
                  onClick={() => settle.mutate({ entryId: entry.id, approve: false })}
                >
                  <IconTrash size={16} />
                </ActionIcon>
              </Tooltip>
            </Group>
          </Group>
        </Card>
      ))}
    </Stack>
  );
}

export function InboxBadge({ count }: { count: number | undefined }) {
  if (!count) return null;
  return (
    <Badge size="sm" circle>
      {count}
    </Badge>
  );
}
