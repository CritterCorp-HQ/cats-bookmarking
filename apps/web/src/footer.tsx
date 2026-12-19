import { Anchor, Group, Text } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api } from "./api.ts";
import styles from "./app.module.css";

/** The app's source code (open source, CritterCorp organization). */
export const REPOSITORY_URL = "https://github.com/CritterCorp-HQ/cats-bookmarking";

/** The CritterCorp website (not live yet; the footer links to its stable URL). */
export const CRITTERCORP_URL = "https://crittercorp.app";

/** The running version, so bug reports can name it. `/api/health` needs no session. */
function useVersion() {
  return useQuery({
    queryKey: ["version"],
    queryFn: async () => {
      const res = await api.health.$get();
      return ((await res.json()) as { version: string }).version;
    },
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  }).data;
}

export function Footer() {
  const { t } = useTranslation();
  const version = useVersion();
  return (
    <Group className={styles.footer} component="footer" justify="center" gap="md" p="sm">
      <Anchor href={REPOSITORY_URL} target="_blank" rel="noopener noreferrer" size="sm">
        {t("footer.source")}
      </Anchor>
      <Anchor href={CRITTERCORP_URL} target="_blank" rel="noopener noreferrer" size="sm">
        {t("footer.crittercorp")}
      </Anchor>
      {version && (
        <Text size="sm" c="dimmed">
          {t("footer.version", { version })}
        </Text>
      )}
    </Group>
  );
}
