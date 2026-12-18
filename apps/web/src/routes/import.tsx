/**
 * The import page: one card per kind of import. For now there is one, a pasted list of URLs.
 */
import { MAX_IMPORT_URLS, parseUrlList } from "@cats-bookmarking/core";
import { Alert, Button, Card, Group, List, Stack, Text, Textarea, Title } from "@mantine/core";
import { IconAlertTriangle, IconCheck } from "@tabler/icons-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api.ts";
import { bookmarksKey, tagsKey } from "./organization.ts";
import { useWorkspaceId } from "./workspaces.tsx";

export function ImportPage() {
  const { t } = useTranslation();
  return (
    <Stack gap="md">
      <div>
        <Title order={3}>{t("import.title")}</Title>
        <Text size="sm" c="dimmed">
          {t("import.intro")}
        </Text>
      </div>
      <UrlListImport />
    </Stack>
  );
}

function UrlListImport() {
  const { t } = useTranslation();
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();
  const field = useRef<HTMLTextAreaElement>(null);
  const [empty, setEmpty] = useState(false);
  const [text, setText] = useState("");
  // What the server will read, so the button can say how many links it will import.
  const parsed = parseUrlList(text);
  const tooMany = parsed.urls.length > MAX_IMPORT_URLS;

  const run = useMutation({
    mutationFn: async () => {
      const res = await api.workspaces[":workspaceId"].import.urls.$post({
        param: { workspaceId },
        json: { text },
      });
      if (!res.ok) {
        // Middleware and proxy errors are outside the route's inferred status codes.
        const status: number = res.status;
        throw new Error(t(status === 413 ? "import.tooLarge" : "import.failed"));
      }
      return res.json();
    },
    onSuccess: async (result) => {
      // Only what could not be imported stays in the field, for correcting.
      setText(result.invalid.join("\n"));
      await queryClient.invalidateQueries({ queryKey: bookmarksKey(workspaceId) });
      await queryClient.invalidateQueries({ queryKey: tagsKey(workspaceId) });
    },
  });
  const result = run.data;

  return (
    <Card withBorder padding="lg">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!parsed.urls.length && !parsed.invalid.length) {
            setEmpty(true);
            field.current?.focus();
            return;
          }
          run.mutate();
        }}
      >
        <Stack gap="md">
          <div>
            <Title order={4}>{t("import.urls.title")}</Title>
            <Text size="sm" c="dimmed">
              {t("import.urls.intro", { max: MAX_IMPORT_URLS })}
            </Text>
          </div>
          <Textarea
            ref={field}
            aria-label={t("import.urls.title")}
            placeholder={"https://example.com/a\nhttps://example.org/b"}
            autosize
            minRows={8}
            maxRows={20}
            value={text}
            onChange={(e) => {
              setEmpty(false);
              setText(e.currentTarget.value);
              if (run.data || run.error) run.reset();
            }}
            error={
              empty
                ? t("import.urls.empty")
                : tooMany
                  ? t("import.urls.tooMany", { max: MAX_IMPORT_URLS })
                  : undefined
            }
            styles={{ input: { fontFamily: "var(--mantine-font-family-monospace)" } }}
          />
          {run.isError && (
            <Alert color="danger" icon={<IconAlertTriangle size={16} />}>
              {run.error.message}
            </Alert>
          )}
          {result && (
            <Alert
              color={result.imported > 0 ? "success" : "warning"}
              icon={result.imported > 0 ? <IconCheck size={16} /> : <IconAlertTriangle size={16} />}
            >
              <Stack gap="xs">
                <Text size="sm">{t("import.urls.imported", { count: result.imported })}</Text>
                {result.imported > 0 && (
                  <Text size="sm">
                    <Link to="/workspaces/$workspaceId" params={{ workspaceId }}>
                      {t("import.urls.show")}
                    </Link>
                  </Text>
                )}
                {result.repeated > 0 && (
                  <Text size="sm">{t("import.urls.repeated", { count: result.repeated })}</Text>
                )}
                {result.invalidCount > 0 && (
                  <>
                    <Text size="sm">
                      {t("import.urls.invalid", { count: result.invalidCount })}
                    </Text>
                    <List size="sm" spacing={2}>
                      {result.invalid.map((entry) => (
                        <List.Item key={entry} style={{ overflowWrap: "anywhere" }}>
                          {entry}
                        </List.Item>
                      ))}
                    </List>
                  </>
                )}
              </Stack>
            </Alert>
          )}
          <Group>
            <Button type="submit" loading={run.isPending} disabled={tooMany}>
              {parsed.urls.length > 0
                ? t("import.urls.submit", { count: parsed.urls.length })
                : t("import.urls.submitEmpty")}
            </Button>
          </Group>
        </Stack>
      </form>
    </Card>
  );
}
