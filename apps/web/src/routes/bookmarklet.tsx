/** The account page's bookmarklet card: the draggable button and its instructions (docs/domain/capture.md). */
import { buildBookmarklet } from "@cats-bookmarking/core";
import { Button, CopyButton, List, Paper, Stack, Text, Title } from "@mantine/core";
import { IconBookmarkPlus, IconCheck, IconCopy } from "@tabler/icons-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

export function BookmarkletCard() {
  const { t } = useTranslation();
  const code = buildBookmarklet(window.location.origin);
  const link = useRef<HTMLAnchorElement>(null);
  // React refuses `javascript:` addresses in `href`, so it is set on the element itself.
  useEffect(() => link.current?.setAttribute("href", code), [code]);

  return (
    <Paper withBorder p="lg" radius="md">
      <Stack gap="md">
        <div>
          <Title order={3}>{t("bookmarklet.title")}</Title>
          <Text size="sm" c="dimmed">
            {t("bookmarklet.intro")}
          </Text>
        </div>
        <Button
          ref={link}
          component="a"
          // Clicking it here would run it on this page; it is only meant to be dragged.
          onClick={(e: React.MouseEvent) => e.preventDefault()}
          draggable
          variant="light"
          leftSection={<IconBookmarkPlus size={16} />}
          style={{ alignSelf: "flex-start" }}
        >
          {t("bookmarklet.button")}
        </Button>
        <List type="ordered" size="sm" spacing="xs">
          <List.Item>{t("bookmarklet.stepDrag")}</List.Item>
          <List.Item>{t("bookmarklet.stepCopy")}</List.Item>
          <List.Item>{t("bookmarklet.stepUse")}</List.Item>
        </List>
        <CopyButton value={code}>
          {({ copied, copy }) => (
            <Button
              variant="default"
              size="xs"
              onClick={copy}
              leftSection={copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
              style={{ alignSelf: "flex-start" }}
            >
              {copied ? t("bookmarklet.copied") : t("bookmarklet.copy")}
            </Button>
          )}
        </CopyButton>
        <Text size="xs" c="dimmed">
          {t("bookmarklet.limits")}
        </Text>
      </Stack>
    </Paper>
  );
}
