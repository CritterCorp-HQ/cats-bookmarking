import { describe, expect, it } from "vitest";
import {
  fallbackBookmarkTitle,
  normalizeBookmarkUrl,
  parseBookmarkUrl,
  parseUrlList,
} from "./bookmark.ts";

const parsed = (input: string) => {
  const url = parseBookmarkUrl(input);
  if (!url) throw new Error(`not a URL: ${input}`);
  return url;
};
const normalized = (input: string) => normalizeBookmarkUrl(parsed(input));

describe("parseBookmarkUrl", () => {
  it("accepts http and https and adds a missing scheme", () => {
    expect(parseBookmarkUrl("http://a.example/x")?.href).toBe("http://a.example/x");
    expect(parseBookmarkUrl("  example.com/a ")?.href).toBe("https://example.com/a");
  });

  it("rejects other schemes, blanks, whitespace inside and overlong input", () => {
    for (const input of ["", "  ", "javascript:alert(1)", "ftp://a.example", "a b.example"]) {
      expect(parseBookmarkUrl(input)).toBeNull();
    }
    expect(parseBookmarkUrl(`https://a.example/${"x".repeat(2100)}`)).toBeNull();
  });
});

describe("normalizeBookmarkUrl", () => {
  it("ignores case of the host, default port, fragment and trailing slash", () => {
    const base = normalized("https://example.com/a");
    expect(normalized("HTTPS://Example.COM:443/a/#top")).toBe(base);
    expect(normalized("https://example.com/a/")).toBe(base);
    expect(normalized("https://example.com")).toBe(normalized("https://example.com/"));
  });

  it("drops tracking parameters and sorts the rest", () => {
    expect(normalized("https://e.com/a?utm_source=x&b=2&a=1&fbclid=z")).toBe(
      "https://e.com/a?a=1&b=2",
    );
  });

  it("keeps what makes pages different", () => {
    expect(normalized("https://e.com/a?id=1")).not.toBe(normalized("https://e.com/a?id=2"));
    expect(normalized("http://e.com/a")).not.toBe(normalized("https://e.com/a"));
    expect(normalized("https://e.com/A")).not.toBe(normalized("https://e.com/a"));
  });
});

describe("fallbackBookmarkTitle", () => {
  it("shows the address without scheme, www and trailing slash", () => {
    expect(fallbackBookmarkTitle(parsed("https://www.example.com/"))).toBe("example.com");
    expect(fallbackBookmarkTitle(parsed("https://e.com/a/b?x=1"))).toBe("e.com/a/b?x=1");
  });
});

describe("parseUrlList", () => {
  it("splits on line breaks, blanks, tabs and runs of them", () => {
    const { urls, invalid, repeated } = parseUrlList(
      "https://a.example/1\r\nhttps://a.example/2 https://a.example/3\t\thttps://a.example/4\n\n  \u00a0b.example\n",
    );
    expect(urls.map((u) => u.href)).toEqual([
      "https://a.example/1",
      "https://a.example/2",
      "https://a.example/3",
      "https://a.example/4",
      "https://b.example/",
    ]);
    expect(invalid).toEqual([]);
    expect(repeated).toBe(0);
  });

  it("reports invalid entries and collapses repeats of the same page", () => {
    const { urls, invalid, repeated } = parseUrlList(
      "https://a.example/x ftp://a.example javascript:alert(1) https://A.example/x/#top",
    );
    expect(urls.map((u) => u.href)).toEqual(["https://a.example/x"]);
    expect(invalid).toEqual(["ftp://a.example", "javascript:alert(1)"]);
    expect(repeated).toBe(1);
  });

  it("is empty for blank input", () => {
    expect(parseUrlList(" \n\t ")).toEqual({ urls: [], invalid: [], repeated: 0 });
  });
});
