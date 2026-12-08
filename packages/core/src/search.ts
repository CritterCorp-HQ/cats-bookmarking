/** Reading what a person typed into the search field (docs/domain/search.md). */

export const MAX_SEARCH_LENGTH = 200;
const MAX_TERMS = 10;
const MAX_OPERATORS = 5;
const MAX_TERM_LENGTH = 100;

export interface ParsedSearch {
  /** Words to find in title, description, note, URL and tags; all of them are required. */
  terms: string[];
  /** `#tag`: tag names (lower-cased), all required. */
  tags: string[];
  /** `site:domain`: the page's host is the domain or a subdomain of it; all required. */
  sites: string[];
}

/** One token: `#"two words"`, `site:"x"`, `"a phrase"` (read as its words) or a bare word. */
const TOKEN = /(#|site:)?(?:"([^"]*)"?|(\S+))/giu;

/**
 * Splits a query into words and Raindrop.io's operators `#tag` and `site:domain` (ADR 0101,
 * ADR 0108). A lone `#` or `site:` is ignored, so the query can be typed letter by letter.
 */
export function parseSearch(query: string): ParsedSearch {
  const result: ParsedSearch = { terms: [], tags: [], sites: [] };
  for (const match of query.slice(0, MAX_SEARCH_LENGTH).matchAll(TOKEN)) {
    const operator = match[1]?.toLowerCase();
    const text = (match[2] ?? match[3] ?? "").trim().toLowerCase().slice(0, MAX_TERM_LENGTH);
    // A lone operator while typing: the regex backtracks and reads it as a word.
    if (!text || (!operator && (text === "#" || text === "site:"))) continue;
    if (operator === "#") {
      if (!result.tags.includes(text) && result.tags.length < MAX_OPERATORS) result.tags.push(text);
    } else if (operator === "site:") {
      const host = text
        .replace(/^[a-z]+:\/\//, "")
        .replace(/^www\./, "")
        .replace(/[/:?#].*$/, "");
      if (host && !result.sites.includes(host) && result.sites.length < MAX_OPERATORS) {
        result.sites.push(host);
      }
    } else {
      for (const word of text.split(/\s+/)) {
        if (result.terms.length < MAX_TERMS && !result.terms.includes(word))
          result.terms.push(word);
      }
    }
  }
  return result;
}

/** The letters and digits of a term, as words for the full-text search. */
export function searchWords(term: string): string[] {
  return term.match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Whether the query asks for anything at all. */
export function isEmptySearch(search: ParsedSearch): boolean {
  return search.terms.length + search.tags.length + search.sites.length === 0;
}
