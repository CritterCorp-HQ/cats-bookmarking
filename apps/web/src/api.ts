import type { Api } from "@cats-bookmarking/server/api";
import { hc } from "hono/client";

export const api = hc<Api>("/api");
