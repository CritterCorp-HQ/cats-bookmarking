import { describe, expect, it } from "vitest";
import { pageTextExcerpt, parsePageMetadata } from "./page-metadata.ts";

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

describe("pageTextExcerpt", () => {
  it("keeps the readable text of the body and drops scripts, styles and markup", () => {
    const html = `<html><head><title>T</title><style>p{color:red}</style></head>
      <body><nav>Menu</nav><script>var x = "<p>no</p>";</script>
      <!-- hidden --><p>Tides &amp;  winds</p><noscript>enable js</noscript><p>are &lt;fun&gt;</p></body></html>`;
    expect(pageTextExcerpt(html, 1000)).toBe("Menu Tides & winds are <fun>");
  });

  it("cuts to the limit", () => {
    expect(pageTextExcerpt(`<body>${"word ".repeat(100)}</body>`, 12)).toBe("word word wo");
  });

  it("reads a fragment without a body", () => {
    expect(pageTextExcerpt("<p>Just this</p>", 100)).toBe("Just this");
  });
});

describe("pathological input", () => {
  const MiB = 1024 * 1024;
  const patterns = ["<meta ", "<!--", "<title>", "<script>", "<link ", "<svg>", '<meta content="'];
  const inputs = [
    ...patterns.map((pattern) => pattern.repeat(Math.ceil(MiB / pattern.length))),
    patterns.join("").repeat(Math.ceil(MiB / patterns.join("").length)),
  ];

  it.each(inputs.map((input) => [input.slice(0, 24), input]))(
    "parses 1 MiB of %j in linear time",
    (_label, input) => {
      for (const run of [
        () => parsePageMetadata(input as string, base),
        () => pageTextExcerpt(input as string, 1000),
      ]) {
        const started = performance.now();
        run();
        expect(performance.now() - started).toBeLessThan(500);
      }
    },
  );

  it("still finds the head's metadata before an unclosed tag", () => {
    const html = `<head><title>Ok</title><meta name="description" content="d"><meta `;
    expect(parsePageMetadata(html, base)).toMatchObject({ title: "Ok", description: "d" });
  });
});

it.each([
  "192.168.1.1",
  "127.1",
  "0x7f000001",
  "[::1]",
  "[::ffff:10.1.1.1]",
  "localhost",
  "router",
  "printer.local.",
  "db.INTERNAL",
  "foo.localhost",
  "x.home.arpa",
])("drops internal icons and previews from %s", (host) => {
  const url = `http://${host}/asset`;
  expect(
    parsePageMetadata(
      `<link rel="icon" href="${url}"><meta property="og:image" content="${url}">`,
      base,
    ),
  ).toMatchObject({ faviconUrl: null, imageUrl: null });
});
