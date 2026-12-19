/** The navigation of a workspace (sidebar, a drawer on phones): the app's screens, then management. */
import { Box, Divider, NavLink, Stack, Text, Title } from "@mantine/core";
import {
  IconBookmarks,
  IconFileImport,
  IconInbox,
  IconSettings,
  IconSparkles,
  IconUsers,
} from "@tabler/icons-react";
import { Link, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import styles from "../app.module.css";
import { useSinglePerson } from "../session.ts";
import { useAiStatus } from "./ai.tsx";
import { useInboxCount } from "./drop.tsx";
import { NavLabel, OrganizationNav } from "./organization-nav.tsx";
import { useCurrentWorkspace } from "./workspaces.tsx";

type Section = "inbox" | "import" | "suggestions" | "members" | "settings";

export function WorkspaceNav({ workspaceId, name }: { workspaceId: string; name: string }) {
  const { t } = useTranslation();
  const singlePerson = useSinglePerson();
  // Subscribes to navigation; reading `router.state` directly wouldn't re-render the links.
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const hasSearch = useRouterState({ select: (state) => Boolean(state.location.searchStr) });
  const canEdit = useCurrentWorkspace()?.role !== "viewer";
  const inboxCount = useInboxCount(workspaceId, canEdit).data;
  const ai = useAiStatus();
  const base = `/workspaces/${workspaceId}`;
  const overviewActive = pathname === base || pathname === `${base}/`;
  const isActive = (path: string) => pathname === `${base}/${path}`;

  const link = (
    label: string,
    icon: ReactNode,
    to: "/workspaces/$workspaceId" | `/workspaces/$workspaceId/${Section}`,
    active: boolean,
    count?: number,
  ) => (
    <NavLink
      renderRoot={(props) => (
        <Link to={to} params={{ workspaceId }} activeOptions={{ exact: true }} {...props} />
      )}
      label={count === undefined ? label : <NavLabel name={label} count={count} />}
      leftSection={icon}
      active={active}
      className={styles.nav}
    />
  );
  const icon = (Icon: typeof IconSettings) => <Icon size={18} stroke={1.5} />;

  return (
    <Stack gap="xs" p="xs" component="nav" aria-label={name}>
      <Title order={4} px="sm" mb={4} lineClamp={2}>
        {name}
      </Title>
      {(!overviewActive || hasSearch) &&
        link(t("workspace.bookmarks"), icon(IconBookmarks), "/workspaces/$workspaceId", false)}
      {(overviewActive || isActive("suggestions")) && (
        <OrganizationNav
          workspaceId={workspaceId}
          canEdit={canEdit}
          onOverview={overviewActive}
          afterCategories={
            // Editors and owners, while the AI is on or suggestions are open (ADR 0106).
            ai && (ai.active || ai.suggestions > 0)
              ? link(
                  t("ai.suggestions.nav"),
                  <IconSparkles size={16} stroke={1.5} />,
                  "/workspaces/$workspaceId/suggestions",
                  isActive("suggestions"),
                  ai.suggestions,
                )
              : null
          }
        />
      )}
      {canEdit &&
        link(
          t("workspace.inbox"),
          icon(IconInbox),
          "/workspaces/$workspaceId/inbox",
          isActive("inbox"),
          inboxCount,
        )}
      {canEdit &&
        link(
          t("workspace.import"),
          icon(IconFileImport),
          "/workspaces/$workspaceId/import",
          isActive("import"),
        )}
      <Divider my="xs" />
      <Box>
        <Text size="xs" fw={600} c="dimmed" tt="uppercase" px="sm" mb={2}>
          {t("workspace.manage")}
        </Text>
        {!singlePerson &&
          link(
            t("workspace.members"),
            icon(IconUsers),
            "/workspaces/$workspaceId/members",
            isActive("members"),
          )}
        {link(
          t("workspace.settings"),
          icon(IconSettings),
          "/workspaces/$workspaceId/settings",
          isActive("settings"),
        )}
      </Box>
    </Stack>
  );
}
