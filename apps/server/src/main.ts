import { deriveUpdaterToken } from "@cats-bookmarking/updater";
import { serve } from "@hono/node-server";
import pino from "pino";
import { fetch as undiciFetch } from "undici";
import { createAiService } from "./ai/service.ts";
import { createApp } from "./app.ts";
import { createAuth } from "./auth/auth.ts";
import { createMetadataService } from "./bookmarks/metadata-service.ts";
import { loadConfig } from "./config.ts";
import { createDatabase } from "./db/client.ts";
import { runMigrations } from "./db/migrate.ts";
import { trustedProxies } from "./lib/client-ip.ts";
import { appOrigin } from "./lib/csrf.ts";
import { resolveHost } from "./lib/outbound.ts";
import { SecretBox } from "./lib/secret-box.ts";
import { UpdaterClient } from "./system/updater-client.ts";

const config = loadConfig();
const log = pino({ level: config.LOG_LEVEL });

const { db, close } = createDatabase(config.DATABASE_URL);
await runMigrations(db);
log.info("database migrated");
log.info(
  { origin: appOrigin(config.APP_URL) },
  "state-changing requests are only accepted from this origin (APP_URL)",
);
const updater = config.UPDATER_URL
  ? new UpdaterClient(config.UPDATER_URL, deriveUpdaterToken(config.APP_SECRET))
  : undefined;
const auth = createAuth({
  db,
  secret: config.APP_SECRET,
  baseURL: config.APP_URL,
  breachCheck: config.PASSWORD_BREACH_CHECK
    ? {
        fetch: globalThis.fetch,
        onError: (error) => log.warn({ error }, "breached-password check unavailable, allowing"),
      }
    : undefined,
});
const secrets = new SecretBox(config.APP_SECRET);
// Keep fetch and the dispatcher on the same Undici major. Node bundles an older version.
const outboundFetch = undiciFetch as unknown as typeof globalThis.fetch;
const metadata = createMetadataService({
  db,
  fetch: outboundFetch,
  resolve: resolveHost,
  log,
});
const ai = createAiService({ db, fetch: outboundFetch, secrets, metadata, log });
const app = createApp({
  db,
  auth,
  appUrl: config.APP_URL,
  version: config.APP_VERSION,
  webDist: config.WEB_DIST,
  updater,
  secrets,
  metadata,
  ai,
  fetch: globalThis.fetch,
  proxies: trustedProxies(config.TRUSTED_PROXIES),
  log,
});
// Bookmarks saved but not read yet (restart, or saved before the metadata fetch existed), and
// AI runs that were waiting (they need the page read again).
ai.resumePending()
  .then(() => metadata.resumePending())
  .catch((error) => log.warn({ error }, "could not resume metadata fetches and AI runs"));
const server = serve({ fetch: app.fetch, port: config.PORT }, ({ port }) => {
  log.info({ port, url: config.APP_URL, version: config.APP_VERSION }, "CATS is listening");
});

async function shutdown(signal: string) {
  log.info({ signal }, "shutting down");
  server.close();
  await close();
  process.exit(0);
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
