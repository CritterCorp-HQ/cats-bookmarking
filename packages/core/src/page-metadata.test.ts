import { describe, expect, it } from "vitest";
import { parsePageMetadata } from "./page-metadata.ts";

const base = new URL("https://www.example.com/articles/one");

describe("parsePageMetadata", () => {
  it("reads title, description, icon and image", () => {
    const html = `<!doctype html><html><head>
      <title>
        Tides &amp; Winds  </title>
      <meta name="description" content="How the &quot;tide&quot; works">
      <meta property="og:image" content="/img/cover.png">
      <link rel="shortcut icon" href="/static/icon.png">
    </head><body><title>ignored</title></body></html>`;
    expect(parsePageMetadata(html, base)).toEqual({
      title: "Tides & Winds",
      description: 'How the "tide" works',
      faviconUrl: "https://www.example.com/static/icon.png",
      imageUrl: "https://www.example.com/img/cover.png",
    });
  });

  it("falls back to Open Graph / Twitter tags and to /favicon.ico", () => {
    const html = `<head>
      <meta property='og:title' content='Social title'>
      <meta property="og:description" content="Social description">
      <meta name="twitter:image" content="https://cdn.example.net/a.jpg">
    </head>`;
    expect(parsePageMetadata(html, base)).toEqual({
      title: "Social title",
      description: "Social description",
      faviconUrl: "https://www.example.com/favicon.ico",
      imageUrl: "https://cdn.example.net/a.jpg",
    });
  });

  it("prefers the plain description and icon over social tags and touch icons", () => {
    const html = `<head>
      <meta property="og:description" content="social">
      <meta name="description" content="plain">
      <link rel="apple-touch-icon" href="touch.png">
      <link rel="icon" href="icon.svg">
    </head>`;
    const result = parsePageMetadata(html, base);
    expect(result.description).toBe("plain");
    expect(result.faviconUrl).toBe("https://www.example.com/articles/icon.svg");
  });

  it("ignores comments, non-http(s) links and empty values", () => {
    const html = `<head><!-- <title>commented</title> -->
      <meta name="description" content="  ">
      <meta property="og:image" content="data:image/png;base64,AAAA">
      <link rel="icon" href="javascript:alert(1)">
    </head>`;
    expect(parsePageMetadata(html, base)).toEqual({
      title: null,
      description: null,
      faviconUrl: null,
      imageUrl: null,
    });
  });

  it("copes with attributes containing > and unquoted values", () => {
    const html = `<head><meta content="a > b" name=description><title>T</title></head>`;
    expect(parsePageMetadata(html, base)).toMatchObject({ title: "T", description: "a > b" });
  });

  it("cuts overlong text", () => {
    const html = `<head><title>${"x".repeat(1000)}</title></head>`;
    expect(parsePageMetadata(html, base).title).toHaveLength(300);
  });
});
