import {
  Anchor,
  AppShell,
  Box,
  Burger,
  Button,
  Drawer,
  Group,
  Image,
  Indicator,
  Menu,
  Stack,
  Title,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import {
  IconArrowUp,
  IconBuildingCommunity,
  IconCheck,
  IconChevronRight,
  IconLayoutList,
  IconLogout,
  IconPlus,
  IconSettings,
  IconShieldLock,
  IconUser,
  IconUsers,
} from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  redirect,
  useNavigate,
  useParams,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import styles from "./app.module.css";
import drop from "./assets/illustrations/drop.png";
import login from "./assets/illustrations/login.png";
import missing from "./assets/illustrations/not-found.png";
import { Footer } from "./footer.tsx";
import { LanguageMenu, LanguageSubMenu } from "./language-menu.tsx";
import { readLastWorkspace, rememberWorkspace } from "./last-workspace.ts";
import { queryClient } from "./query-client.ts";
import { AccountPage } from "./routes/account.tsx";
import { SuggestionsPage } from "./routes/ai.tsx";
import { LoginPage, SetupPage } from "./routes/auth.tsx";
import { BookmarksPage } from "./routes/bookmarks.tsx";
import { DropPage, InboxPage } from "./routes/drop.tsx";
import { ImportPage } from "./routes/import.tsx";
import { InvitePage } from "./routes/invite.tsx";
import { MembersPage } from "./routes/members.tsx";
import { parseSaveSearch, SavePage } from "./routes/save.tsx";
import { SystemPage } from "./routes/system.tsx";
import { fetchSystem, systemQueryKey, updateAvailable } from "./routes/system-query.ts";
import { UsersPage } from "./routes/users.tsx";
import { WorkspaceNav } from "./routes/workspace-nav.tsx";
import { WorkspaceLayout, WorkspaceSettingsPage, WorkspacesPage } from "./routes/workspaces.tsx";
import { Scene } from "./scene.tsx";
import { meQuery, safeRedirect, setupQuery, signOut } from "./session.ts";

/** Whether an update is available (the updater checks hourly); only the owner may ask. */
function useUpdateAvailable(enabled: boolean) {
  const system = useQuery({
    queryKey: systemQueryKey,
    queryFn: fetchSystem,
    retry: false,
    enabled,
    staleTime: 5 * 60_000,
    refetchInterval: 30 * 60_000,
  });
  return updateAvailable(system.data);
}

const rootRoute = createRootRoute({
  notFoundComponent: () => <MissingPage />,
  errorComponent: () => <MissingPage error />,
  component: () => <Outlet />,
});

function MissingPage({ error = false }: { error?: boolean }) {
  const { t } = useTranslation();
  return (
    <Scene art={missing}>
      <Stack align="flex-start">
        <AppTitle />
        <Title>{t(error ? "common.failed" : "common.missing")}</Title>
        <Button component="a" href="/">
          {t("common.home")}
        </Button>
      </Stack>
    </Scene>
  );
}
function AppTitle() {
  const { t } = useTranslation();
  return (
    <Group gap="xs" wrap="nowrap">
      <Image src="/logo.png" alt="" w={32} h={32} />
      <Title order={4}>{t("common.appName")}</Title>
    </Group>
  );
}

// --- Public pages (no session): first-run setup, login, invitations ---------------

function PublicLayout() {
  const dropPage = useRouterState({ select: (s) => s.location.pathname.startsWith("/drop/") });
  return (
    <Box mih="100vh">
      <Group className={styles.header} justify="space-between" p="sm">
        <AppTitle />
        <LanguageMenu />
      </Group>
      <Scene art={dropPage ? drop : login}>
        <Outlet />
      </Scene>
      <Footer />
    </Box>
  );
}

const publicRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "public",
  component: PublicLayout,
});

const setupRoute = createRoute({
  getParentRoute: () => publicRoute,
  path: "/setup",
  beforeLoad: async () => {
    if (!(await queryClient.fetchQuery(setupQuery)).needed) throw redirect({ to: "/login" });
  },
  component: SetupPage,
});

const loginRoute = createRoute({
  getParentRoute: () => publicRoute,
  path: "/login",
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => {
    const target = safeRedirect(search.redirect);
    return target ? { redirect: target } : {};
  },
  beforeLoad: async () => {
    if ((await queryClient.fetchQuery(setupQuery)).needed) throw redirect({ to: "/setup" });
    if (await queryClient.fetchQuery(meQuery)) throw redirect({ to: "/" });
  },
  component: function Login() {
    const { redirect } = loginRoute.useSearch();
    return <LoginPage redirect={redirect} />;
  },
});

const inviteRoute = createRoute({
  getParentRoute: () => publicRoute,
  path: "/invite/$token",
  component: InvitePage,
});

// The drop link (ADR 0102): works without a session and shows nothing of the collection.
const dropRoute = createRoute({
  getParentRoute: () => publicRoute,
  path: "/drop/$token",
  component: DropPage,
});

// --- Authenticated app --------------------------------------------------------

function AppLayout() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const me = useQuery(meQuery);
  const { workspaceId } = useParams({ strict: false }) as { workspaceId?: string };
  const user = me.data?.user;
  const workspaces = me.data?.workspaces ?? [];
  const isOwner = user?.instanceRole === "owner";
  const singlePerson = me.data?.singlePerson ?? false;
  const available = useUpdateAvailable(isOwner);
  const currentWorkspace = workspaces.find((b) => b.id === workspaceId);
  // Phones: the navigation is a drawer behind the burger and closes with every navigation.
  const [navOpened, nav] = useDisclosure(false);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes on navigation only
  useEffect(() => nav.close(), [pathname]);

  return (
    <AppShell header={{ height: 56 }} padding="md">
      <AppShell.Header className={styles.header}>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            {currentWorkspace && (
              <Burger
                opened={navOpened}
                onClick={nav.toggle}
                hiddenFrom="sm"
                size="sm"
                aria-label={t("shell.navigation")}
              />
            )}
            <Anchor component={Link} to="/" underline="never" c="inherit">
              <AppTitle />
            </Anchor>
          </Group>
          <Group gap="sm" wrap="nowrap">
            {user && (
              <Menu position="bottom-end" withinPortal>
                <Menu.Target>
                  <Anchor
                    component="button"
                    type="button"
                    c="dimmed"
                    aria-label={
                      available ? `${user.name} – ${t("system.updates.indicator")}` : user.name
                    }
                  >
                    <Indicator
                      color="success"
                      size={16}
                      label={<IconArrowUp size={14} color="var(--cc-ink)" />}
                      disabled={!available}
                    >
                      <IconUser size={20} stroke={1.5} style={{ display: "block" }} />
                    </Indicator>
                  </Anchor>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Label>{t("shell.loggedInAs", { name: user.name })}</Menu.Label>
                  {!singlePerson && (
                    <Menu.Sub>
                      <Menu.Sub.Target>
                        <Menu.Sub.Item
                          leftSection={<IconBuildingCommunity size={14} />}
                          rightSection={<IconChevronRight size={14} />}
                        >
                          {t("shell.workspace")}
                        </Menu.Sub.Item>
                      </Menu.Sub.Target>
                      <Menu.Sub.Dropdown>
                        {workspaces.map((b) => (
                          <Menu.Item
                            key={b.id}
                            rightSection={b.id === workspaceId ? <IconCheck size={14} /> : null}
                            onClick={() =>
                              navigate({
                                to: "/workspaces/$workspaceId",
                                params: { workspaceId: b.id },
                              })
                            }
                          >
                            {b.name}
                          </Menu.Item>
                        ))}
                        {workspaces.length > 0 && <Menu.Divider />}
                        <Menu.Item
                          leftSection={<IconPlus size={14} />}
                          onClick={() => navigate({ to: "/workspaces" })}
                        >
                          {t("shell.newWorkspace")}
                        </Menu.Item>
                      </Menu.Sub.Dropdown>
                    </Menu.Sub>
                  )}
                  <LanguageSubMenu />
                  <Menu.Divider />
                  {!singlePerson && (
                    <Menu.Item
                      component={Link}
                      to="/workspaces"
                      leftSection={<IconLayoutList size={14} />}
                    >
                      {t("shell.allWorkspaces")}
                    </Menu.Item>
                  )}
                  <Menu.Item
                    component={Link}
                    to="/account"
                    leftSection={<IconShieldLock size={14} />}
                  >
                    {t("shell.account")}
                  </Menu.Item>
                  {isOwner && !singlePerson && (
                    <Menu.Item
                      component={Link}
                      to="/admin/users"
                      leftSection={<IconUsers size={14} />}
                    >
                      {t("nav.users")}
                    </Menu.Item>
                  )}
                  {isOwner && (
                    <Menu.Item
                      component={Link}
                      to="/admin/system"
                      leftSection={<IconSettings size={14} />}
                      rightSection={
                        available ? (
                          <IconArrowUp size={16} aria-label={t("system.updates.indicator")} />
                        ) : null
                      }
                    >
                      {t("nav.system")}
                    </Menu.Item>
                  )}
                  <Menu.Item
                    leftSection={<IconLogout size={14} />}
                    onClick={async () => {
                      await signOut();
                      await navigate({ to: "/login" });
                    }}
                  >
                    {t("shell.logout")}
                  </Menu.Item>
                </Menu.Dropdown>
              </Menu>
            )}
          </Group>
        </Group>
      </AppShell.Header>
      {currentWorkspace && (
        // Phones only; on wider screens the navigation is part of the page (see WorkspaceLayout).
        <Drawer
          opened={navOpened}
          onClose={nav.close}
          hiddenFrom="sm"
          size={300}
          padding={0}
          withCloseButton={false}
          title={null}
        >
          <WorkspaceNav workspaceId={currentWorkspace.id} name={currentWorkspace.name} />
        </Drawer>
      )}
      <AppShell.Main>
        <Outlet />
        <Footer />
      </AppShell.Main>
    </AppShell>
  );
}

/** Route guard: first-run setup pending → /setup; nobody logged in → /login, then back here. */
async function requireSession(location: { href: string }) {
  if ((await queryClient.fetchQuery(setupQuery)).needed) throw redirect({ to: "/setup" });
  const me = await queryClient.fetchQuery(meQuery);
  if (!me) throw redirect({ to: "/login", search: { redirect: location.href } });
  return { me };
}

const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "app",
  beforeLoad: ({ location }) => requireSession(location),
  component: AppLayout,
});

// The bookmarklet's popup (docs/domain/capture.md): signed in, but without the app shell.
const saveRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/save",
  validateSearch: parseSaveSearch,
  beforeLoad: ({ location }) => requireSession(location),
  component: function Save() {
    return <SavePage search={saveRoute.useSearch()} />;
  },
});

/**
 * `/` goes to the last used workspace, or the workspace list. In single-person mode the account's
 * only workspace always exists (the server creates it with the first `/me`).
 */
const indexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/",
  beforeLoad: ({ context: { me } }) => {
    const last = me.workspaces.find((b) => b.id === readLastWorkspace()) ?? me.workspaces[0];
    if (last) throw redirect({ to: "/workspaces/$workspaceId", params: { workspaceId: last.id } });
    if (me.singlePerson) throw new Error("single-person mode: the account has no workspace");
    throw redirect({ to: "/workspaces" });
  },
});

/** Single-person mode: screens about sharing and choosing workspaces lead to the workspace. */
const notInSinglePerson = ({ context: { me } }: { context: { me: { singlePerson: boolean } } }) => {
  if (me.singlePerson) throw redirect({ to: "/" });
};

const workspacesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/workspaces",
  beforeLoad: notInSinglePerson,
  component: WorkspacesPage,
});

const workspaceRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/workspaces/$workspaceId",
  // Fresh membership data, so a workspace that was just created, left or deleted is handled.
  beforeLoad: async ({ params }) => {
    const me = await queryClient.fetchQuery(meQuery);
    if (!me?.workspaces.some((b) => b.id === params.workspaceId))
      throw redirect({ to: "/workspaces" });
    rememberWorkspace(params.workspaceId);
  },
  component: WorkspaceLayout,
});
const workspaceOverviewRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/",
  // The bookmark list's filter: a category (id or "none" for the inbox) and tags, all required,
  // the search query `q` (docs/domain/search.md) and the `page` (from 2 on).
  validateSearch: (
    search: Record<string, unknown>,
  ): { category?: string; tag?: string[]; q?: string; page?: number } => ({
    ...(typeof search.category === "string" && { category: search.category }),
    ...(typeof search.q === "string" && search.q.trim() && { q: search.q.slice(0, 200) }),
    ...(Number.isInteger(Number(search.page)) &&
      Number(search.page) > 1 && { page: Math.min(Number(search.page), 1_000_000) }),
    ...(Array.isArray(search.tag) && {
      tag: search.tag.filter((tag): tag is string => typeof tag === "string").slice(0, 20),
    }),
  }),
  component: BookmarksPage,
});
const workspaceSettingsRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/settings",
  component: WorkspaceSettingsPage,
});
const inboxRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/inbox",
  component: InboxPage,
});
const importRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/import",
  component: ImportPage,
});
const suggestionsRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/suggestions",
  component: SuggestionsPage,
});
const membersRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/members",
  beforeLoad: notInSinglePerson,
  component: MembersPage,
});

// The app's own screens go here, as children of `workspaceRoute`.

const accountSettingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/account",
  component: AccountPage,
});

const systemRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/system",
  // Only the instance owner sees (and may use) the system page; the API enforces it as well.
  beforeLoad: ({ context: { me } }) => {
    if (me.user.instanceRole !== "owner") throw redirect({ to: "/" });
  },
  component: SystemPage,
});

const usersRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/users",
  // Instance owner only; the API enforces it as well. Single-person mode has no other users.
  beforeLoad: ({ context: { me } }) => {
    if (me.user.instanceRole !== "owner" || me.singlePerson) throw redirect({ to: "/" });
  },
  component: UsersPage,
});

export const router = createRouter({
  routeTree: rootRoute.addChildren([
    publicRoute.addChildren([setupRoute, loginRoute, inviteRoute, dropRoute]),
    saveRoute,
    appRoute.addChildren([
      indexRoute,
      workspacesRoute,
      workspaceRoute.addChildren([
        workspaceOverviewRoute,
        inboxRoute,
        importRoute,
        suggestionsRoute,
        membersRoute,
        workspaceSettingsRoute,
      ]),
      accountSettingsRoute,
      systemRoute,
      usersRoute,
    ]),
  ]),
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
