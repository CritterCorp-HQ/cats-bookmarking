/** Longest URL accepted (server and web agree on it). */
export const MAX_BOOKMARK_URL_LENGTH = 2048;
export const MAX_BOOKMARK_TITLE_LENGTH = 300;
export const MAX_BOOKMARK_DESCRIPTION_LENGTH = 2000;
export const MAX_BOOKMARK_NOTE_LENGTH = 10000;
/** Bookmarks per page of the list (fixed for now; the server cuts the list, not the client). */
export const BOOKMARKS_PAGE_SIZE = 24;
/** A note on a link dropped without signing in (ADR 0102) is shorter than one written in the app. */
export const MAX_DROP_NOTE_LENGTH = 1000;
/** Unapproved dropped links per collection; more are refused until someone clears the inbox. */
export const MAX_DROP_INBOX = 500;

/** Most links one bulk import takes (a longer list is refused as a whole). */
export const MAX_IMPORT_URLS = 1000;
/** Longest pasted list: room for `MAX_IMPORT_URLS` maximal URLs and their separators. */
export const MAX_IMPORT_TEXT_LENGTH = MAX_IMPORT_URLS * (MAX_BOOKMARK_URL_LENGTH + 1);

/** Query parameters that only track where a visitor came from, never which page it is. */
const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "igshid",
]);
const isTracking = (key: string) => key.startsWith("utm_") || TRACKING_PARAMS.has(key);

/**
 * Parses what a person typed or pasted into an http(s) URL. A missing scheme is added
 * (`example.com/a` → `https://example.com/a`). `null` for anything else (other schemes, no host,
 * too long).
 */
export function parseBookmarkUrl(input: string): URL | null {
  const trimmed = input.trim();
  if (trimmed === "" || trimmed.length > MAX_BOOKMARK_URL_LENGTH || /\s/.test(trimmed)) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  try {
    const url = new URL(hasScheme ? trimmed : `https://${trimmed}`);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.hostname === "") return null;
    return url;
  } catch {
    return null;
  }
}

/**
 * The form in which two URLs count as the same page (ADR 0103): scheme and host in lower case,
 * default port, fragment, tracking parameters and a trailing slash dropped, query parameters
 * sorted. Only used to compare; the URL as entered is what gets stored and opened.
 */
export function normalizeBookmarkUrl(url: URL): string {
  const copy = new URL(url.href);
  copy.hash = "";
  const kept = [...copy.searchParams].filter(([key]) => !isTracking(key.toLowerCase()));
  kept.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  copy.search = "";
  for (const [key, value] of kept) copy.searchParams.append(key, value);
  const path = copy.pathname.length > 1 ? copy.pathname.replace(/\/+$/, "") : "";
  return `${copy.protocol}//${copy.host}${path}${copy.search}`;
}

/** Title for a bookmark saved without one: the address without scheme, `www.` and trailing slash. */
export function fallbackBookmarkTitle(url: URL): string {
  const text = `${url.host}${url.pathname}${url.search}`.replace(/^www\./, "").replace(/\/$/, "");
  return text.slice(0, MAX_BOOKMARK_TITLE_LENGTH);
}

/** Trims; collapses an empty string to `null` for optional text fields. */
export function optionalText(value: string, max: number): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed.slice(0, max);
}

/** The result of reading a pasted list of URLs. */
export interface ParsedUrlList {
  /** Valid URLs in order of appearance, a page listed twice (by normalized URL) only once. */
  urls: URL[];
  /** Entries that are not http(s) URLs, as written. */
  invalid: string[];
  /** How many entries repeated an earlier one of the list. */
  repeated: number;
}

/**
 * Reads URLs separated by any whitespace (line breaks, blanks, tabs, …; several in a row count
 * as one separator).
 */
export function parseUrlList(text: string): ParsedUrlList {
  const urls: URL[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  let repeated = 0;
  for (const entry of text.split(/\s+/)) {
    if (entry === "") continue;
    const url = parseBookmarkUrl(entry);
    if (!url) {
      invalid.push(entry);
      continue;
    }
    const key = normalizeBookmarkUrl(url);
    if (seen.has(key)) {
      repeated += 1;
      continue;
    }
    seen.add(key);
    urls.push(url);
  }
  return { urls, invalid, repeated };
}
