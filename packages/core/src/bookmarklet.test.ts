import { describe, expect, it } from "vitest";
import { buildBookmarklet } from "./bookmarklet.ts";

describe("buildBookmarklet", () => {
  it("opens the save popup of the given origin", () => {
    const code = buildBookmarklet("https://cats.example.com");
    expect(code.startsWith("javascript:")).toBe(true);
    expect(code).toContain('"https://cats.example.com/save"');
    expect(code).toContain("window.open(");
  });

  it("is plain text a browser keeps as a bookmark address", () => {
    const code = buildBookmarklet("http://localhost:3000");
    expect(code).not.toMatch(/[%\n]/);
  });

  it("passes address, title and selection to the popup", () => {
    const calls: string[] = [];
    const fakeWindow = {
      getSelection: () => "  some words ",
      location: { href: "https://a.test/x?y=1&z=2" },
      document: { title: "A & B" },
      open: (url: string) => calls.push(url),
    };
    const body = buildBookmarklet("https://cats.test").slice("javascript:".length);
    new Function("getSelection", "location", "document", "window", body)(
      fakeWindow.getSelection,
      fakeWindow.location,
      fakeWindow.document,
      fakeWindow,
    );
    const url = new URL(calls[0] ?? "");
    expect(url.origin + url.pathname).toBe("https://cats.test/save");
    expect(url.searchParams.get("url")).toBe("https://a.test/x?y=1&z=2");
    expect(url.searchParams.get("title")).toBe("A & B");
    expect(url.searchParams.get("note")).toBe("some words");
  });
});
