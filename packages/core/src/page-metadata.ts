import { MAX_BOOKMARK_DESCRIPTION_LENGTH, MAX_BOOKMARK_TITLE_LENGTH } from "./bookmark.ts";

/** What a page says about itself (R4). Every field is `null` when the page doesn't tell. */
export interface PageMetadata {
  title: string | null;
  description: string | null;
  /** Absolute http(s) URL of the page's icon. */
  faviconUrl: string | null;
  /** Absolute http(s) URL of the preview image (Open Graph / Twitter card). */
  imageUrl: string | null;
}

const MAX_ASSET_URL_LENGTH = 2048;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (match, body: string) => {
    if (body.startsWith("#")) {
      const code =
        body[1]?.toLowerCase() === "x" ? parseInt(body.slice(2), 16) : Number(body.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

const clean = (text: string) => decodeEntities(text).replace(/\s+/g, " ").trim();

/** `<meta …>` / `<link …>` tags of the head as attribute maps (names in lower case). */
function tags(head: string, name: "meta" | "link"): Map<string, string>[] {
  const tagPattern = new RegExp(`<${name}\\b((?:"[^"]*"|'[^']*'|[^>"'])*)>`, "gi");
  const attrPattern = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  const found: Map<string, string>[] = [];
  for (const [, attributes = ""] of head.matchAll(tagPattern)) {
    const map = new Map<string, string>();
    for (const [, key = "", quoted, single, bare] of attributes.matchAll(attrPattern)) {
      if (!map.has(key.toLowerCase())) map.set(key.toLowerCase(), quoted ?? single ?? bare ?? "");
    }
    found.push(map);
  }
  return found;
}

function absoluteHttpUrl(value: string | undefined, base: URL): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(decodeEntities(trimmed), base);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.href.length <= MAX_ASSET_URL_LENGTH ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Reads title, description, icon and preview image from a page's HTML (only the head is looked at;
 * `base` is the address the page was finally served from, relative links are resolved against it).
 * Preference: `<title>` before Open Graph/Twitter titles, `description` before the social ones, a
 * `<link rel=icon>` before the touch icon before `/favicon.ico`.
 */
export function parsePageMetadata(html: string, base: URL): PageMetadata {
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, "");
  const bodyStart = withoutComments.search(/<\/head\s*>|<body\b/i);
  const head = bodyStart === -1 ? withoutComments : withoutComments.slice(0, bodyStart);

  const metas = tags(head, "meta");
  const meta = (...names: string[]) => {
    for (const wanted of names) {
      for (const tag of metas) {
        const key = (tag.get("property") ?? tag.get("name"))?.toLowerCase();
        const content = tag.get("content");
        if (key === wanted && content !== undefined && clean(content) !== "") return content;
      }
    }
    return undefined;
  };

  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(head)?.[1];
  const title = clean(titleTag ?? "") || clean(meta("og:title", "twitter:title") ?? "");
  const description = clean(meta("description", "og:description", "twitter:description") ?? "");

  const links = tags(head, "link");
  const iconHref = (match: (rel: string[]) => boolean) =>
    links
      .find((tag) => match((tag.get("rel") ?? "").toLowerCase().split(/\s+/)) && tag.get("href"))
      ?.get("href");
  const favicon =
    iconHref((rel) => rel.includes("icon")) ??
    iconHref((rel) => rel.includes("apple-touch-icon")) ??
    "/favicon.ico";

  return {
    title: title ? title.slice(0, MAX_BOOKMARK_TITLE_LENGTH) : null,
    description: description ? description.slice(0, MAX_BOOKMARK_DESCRIPTION_LENGTH) : null,
    faviconUrl: absoluteHttpUrl(favicon, base),
    imageUrl: absoluteHttpUrl(
      meta("og:image", "og:image:url", "twitter:image", "twitter:image:src"),
      base,
    ),
  };
}

/**
 * Readable text of a page's body, for the AI integration (ADR 0106): scripts, styles and markup
 * removed, entities decoded, whitespace collapsed, cut to `max` characters. Never stored.
 */
export function pageTextExcerpt(html: string, max: number): string {
  const bodyStart = html.search(/<body\b/i);
  const body = bodyStart === -1 ? html : html.slice(bodyStart);
  const text = body
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe|head)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<[^>]*>/g, " ");
  return clean(text).slice(0, max).trim();
}
