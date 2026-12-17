import { MAX_IMPORT_TEXT_LENGTH } from "@cats-bookmarking/core";
import type { Context, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";

const onError = (c: Context) => c.json({ error: "payload_too_large" }, 413);
// Leave room for a fully escaped bookmark including a 10,000-character note and tags.
const standard = bodyLimit({ maxSize: 128 * 1024, onError });
// Each UTF-16 code unit may occupy six bytes (\uXXXX), plus the JSON envelope.
const urlImport = bodyLimit({ maxSize: MAX_IMPORT_TEXT_LENGTH * 6 + 1024, onError });

export const apiBodyLimit: MiddlewareHandler = (c, next) =>
  c.req.method === "POST" && /^\/api\/workspaces\/[^/]+\/import\/urls$/.test(c.req.path)
    ? urlImport(c, next)
    : standard(c, next);
