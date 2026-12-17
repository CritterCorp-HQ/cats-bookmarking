import { isPublicLiteral } from "./address.ts";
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

interface TagToken {
  kind: "tag";
  name: string;
  closing: boolean;
  /** Everything between the tag name and the closing `>`. */
  attributes: string;
}
/** Content of an element listed in `rawText`, up to its end tag (`null` when there is none). */
interface RawToken {
  kind: "raw";
  name: string;
  text: string | null;
}
interface TextToken {
  kind: "text";
  text: string;
}
type Token = TagToken | RawToken | TextToken;

const isNameStart = (char: string | undefined) => char !== undefined && /[a-z]/i.test(char);

/** Index of the `>` ending a tag whose attributes start at `from`; quoted values may contain `>`. */
function findTagEnd(html: string, from: number): number {
  let quote = "";
  for (let i = from; i < html.length; i++) {
    const char = html[i];
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === ">") {
      return i;
    }
  }
  return -1;
}

/**
 * Single linear pass over HTML: tags, text and the raw content of `rawText` elements, comments
 * dropped. Every position is looked at a bounded number of times (a search that finds nothing is
 * never repeated), so crafted input with many unclosed tags, comments or elements cannot make it
 * quadratic. An unterminated tag or comment swallows the rest of the input, as in browsers.
 */
function* scan(html: string, rawText: ReadonlySet<string>): Generator<Token> {
  const closePatterns = new Map<string, RegExp>();
  const unclosed = new Set<string>();
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt === -1) break;
    if (lt > i) yield { kind: "text", text: html.slice(i, lt) };
    i = lt + 1;
    if (html.startsWith("!--", i)) {
      const end = html.indexOf("-->", i + 3);
      if (end === -1) return;
      yield { kind: "text", text: " " };
      i = end + 3;
      continue;
    }
    const closing = html[i] === "/";
    const nameStart = closing ? i + 1 : i;
    if (!isNameStart(html[nameStart])) {
      if (html[i] === "!" || html[i] === "?") {
        const end = html.indexOf(">", i);
        if (end === -1) return;
        i = end + 1;
      } else {
        yield { kind: "text", text: "<" };
      }
      continue;
    }
    let nameEnd = nameStart + 1;
    while (nameEnd < html.length && /[^\s/>]/.test(html[nameEnd] ?? "")) nameEnd++;
    const end = findTagEnd(html, nameEnd);
    if (end === -1) return;
    const name = html.slice(nameStart, nameEnd).toLowerCase();
    yield { kind: "tag", name, closing, attributes: html.slice(nameEnd, end) };
    i = end + 1;
    yield { kind: "text", text: " " };

    if (closing || !rawText.has(name) || html[end - 1] === "/" || unclosed.has(name)) continue;
    let pattern = closePatterns.get(name);
    if (!pattern) {
      pattern = new RegExp(`</${name}(?=[\\s/>])`, "gi");
      closePatterns.set(name, pattern);
    }
    pattern.lastIndex = i;
    const close = pattern.exec(html);
    if (!close) {
      unclosed.add(name);
      yield { kind: "raw", name, text: null };
      continue;
    }
    yield { kind: "raw", name, text: html.slice(i, close.index) };
    const closeEnd = findTagEnd(html, close.index + name.length + 2);
    if (closeEnd === -1) return;
    i = closeEnd + 1;
  }
  if (i < html.length) yield { kind: "text", text: html.slice(i) };
}

const attrPattern = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function parseAttributes(attributes: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const [, key = "", quoted, single, bare] of attributes.matchAll(attrPattern)) {
    if (!map.has(key.toLowerCase())) map.set(key.toLowerCase(), quoted ?? single ?? bare ?? "");
  }
  return map;
}

/** Also check previously stored URLs before rendering. URL normalizes unusual IPv4 spellings. */
export function safeImageUrl(value: string, base?: URL): string | null {
  try {
    const url = new URL(value, base);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    const host = url.hostname.replace(/\.$/, "");
    if (host.startsWith("[") || /^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      if (!isPublicLiteral(host.startsWith("[") ? host.slice(1, -1) : host)) return null;
    } else if (
      !host.includes(".") ||
      host.split(".").includes("") ||
      /\.(localhost|local|internal|lan|home|home\.arpa|intranet|localdomain|corp)$/.test(host)
    ) {
      return null;
    }
    return url.href.length <= MAX_ASSET_URL_LENGTH ? url.href : null;
  } catch {
    return null;
  }
}

function absoluteHttpUrl(value: string | undefined, base: URL): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return safeImageUrl(decodeEntities(trimmed), base);
}

/**
 * Reads title, description, icon and preview image from a page's HTML (only the head is looked at;
 * `base` is the address the page was finally served from, relative links are resolved against it).
 * Preference: `<title>` before Open Graph/Twitter titles, `description` before the social ones, a
 * `<link rel=icon>` before the touch icon before `/favicon.ico`.
 */
export function parsePageMetadata(html: string, base: URL): PageMetadata {
  const metas: Map<string, string>[] = [];
  const links: Map<string, string>[] = [];
  let titleTag: string | undefined;
  for (const token of scan(html, new Set(["script", "style", "title"]))) {
    if (token.kind === "tag") {
      if ((token.closing && token.name === "head") || (!token.closing && token.name === "body")) {
        break;
      }
      if (token.closing) continue;
      if (token.name === "meta") metas.push(parseAttributes(token.attributes));
      else if (token.name === "link") links.push(parseAttributes(token.attributes));
    } else if (token.kind === "raw" && token.name === "title" && titleTag === undefined) {
      titleTag = token.text ?? undefined;
    }
  }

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

  const title = clean(titleTag ?? "") || clean(meta("og:title", "twitter:title") ?? "");
  const description = clean(meta("description", "og:description", "twitter:description") ?? "");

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
  const skipped = new Set(["script", "style", "noscript", "svg", "template", "iframe", "head"]);
  const parts: string[] = [];
  for (const token of scan(body, skipped)) {
    if (token.kind === "text") parts.push(token.text);
  }
  return clean(parts.join("")).slice(0, max).trim();
}
