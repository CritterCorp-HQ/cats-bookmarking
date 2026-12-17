/**
 * Fetches a page once and reads its metadata (R4, ADR 0104). A plain HTTP request, never a copy of
 * the page: the first bytes of an HTML response are read, parsed and dropped.
 *
 * `fetch` and `resolve` are injected so this is tested without network. Every hop (the address
 * itself and each redirect) is resolved first and refused unless all of its addresses are public or allowed.
 */

import {
  AI_PAGE_EXCERPT_LENGTH,
  type PageMetadata,
  pageTextExcerpt,
  parsePageMetadata,
} from "@cats-bookmarking/core";
import { DestinationError, guardedFetch, type Resolve } from "../lib/outbound.ts";

export interface FetchLimits {
  /** For the whole fetch, redirects and reading the body included. */
  timeoutMs: number;
  /** Bytes read from the body; the rest is not downloaded. */
  maxBytes: number;
  maxRedirects: number;
}

export const DEFAULT_LIMITS: FetchLimits = {
  timeoutMs: 10_000,
  maxBytes: 1024 * 1024,
  maxRedirects: 5,
};

export type PageFetchFailure =
  | "blocked_address"
  | "unresolvable"
  | "too_many_redirects"
  | "bad_status"
  | "not_html"
  | "timeout"
  | "network";

export class PageFetchError extends Error {
  readonly reason: PageFetchFailure;
  constructor(reason: PageFetchFailure, detail?: string) {
    super(detail ? `${reason}: ${detail}` : reason);
    this.reason = reason;
  }
}

/**
 * The page's metadata and the start of its readable text. The text is only handed to the AI
 * integration (ADR 0106) in memory and never stored.
 */
export type FetchedPage = PageMetadata & { text: string };

export type { Resolve } from "../lib/outbound.ts";

const HTML = /^(text\/html|application\/xhtml\+xml)\b/i;
const USER_AGENT =
  "CATS-bookmarking/1 (link preview; +https://github.com/CritterCorp-HQ/cats-bookmarking)";

function decoderFor(contentType: string, head: Uint8Array): TextDecoder {
  const sniffed = new TextDecoder("latin1").decode(head.subarray(0, 2048));
  const label =
    /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1] ??
    /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(sniffed)?.[1];
  try {
    return new TextDecoder(label ?? "utf-8");
  } catch {
    return new TextDecoder("utf-8");
  }
}

/** The first `maxBytes` of the body; the connection is dropped after that. */
async function readHead(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
  signal: AbortSignal,
) {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  // A body that stalls must not outlive the timeout, whatever the fetch implementation does.
  const aborted = new Promise<never>((_, reject) =>
    signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
  );
  aborted.catch(() => {});
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < maxBytes) {
      const { done, value } = await Promise.race([reader.read(), aborted]);
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const bytes = new Uint8Array(Math.min(size, maxBytes));
  let offset = 0;
  for (const chunk of chunks) {
    const part = chunk.subarray(0, bytes.byteLength - offset);
    bytes.set(part, offset);
    offset += part.byteLength;
    if (offset >= bytes.byteLength) break;
  }
  return bytes;
}

export async function fetchPageMetadata({
  url,
  fetch,
  resolve,
  entries = async () => [],
  limits = DEFAULT_LIMITS,
}: {
  url: string;
  fetch: typeof globalThis.fetch;
  resolve: Resolve;
  entries?: () => Promise<string[]>;
  limits?: FetchLimits;
}): Promise<FetchedPage> {
  const signal = AbortSignal.timeout(limits.timeoutMs);
  try {
    let current = new URL(url);
    for (let hop = 0; ; hop++) {
      const res = await guardedFetch(fetch, resolve, await entries(), current, {
        redirect: "manual",
        signal,
        headers: {
          accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
          "user-agent": USER_AGENT,
        },
      });
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        await res.body?.cancel().catch(() => {});
        if (hop >= limits.maxRedirects) throw new PageFetchError("too_many_redirects");
        try {
          current = new URL(location, current);
        } catch {
          throw new PageFetchError("bad_status", "invalid redirect");
        }
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        throw new PageFetchError("bad_status", String(res.status));
      }
      const contentType = res.headers.get("content-type") ?? "";
      if (!HTML.test(contentType)) {
        await res.body?.cancel().catch(() => {});
        throw new PageFetchError("not_html", contentType);
      }
      const bytes = await readHead(res.body, limits.maxBytes, signal);
      const html = decoderFor(contentType, bytes).decode(bytes);
      return {
        ...parsePageMetadata(html, current),
        text: pageTextExcerpt(html, AI_PAGE_EXCERPT_LENGTH),
      };
    }
  } catch (error) {
    if (error instanceof DestinationError) throw new PageFetchError(error.reason);
    if (error instanceof PageFetchError) throw error;
    if (signal.aborted) throw new PageFetchError("timeout");
    throw new PageFetchError("network", error instanceof Error ? error.message : String(error));
  }
}
