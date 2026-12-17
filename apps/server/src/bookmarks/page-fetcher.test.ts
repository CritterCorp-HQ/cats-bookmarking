import { describe, expect, it } from "vitest";
import { type FetchLimits, fetchPageMetadata, PageFetchError } from "./page-fetcher.ts";

const html = (body: string, headers: Record<string, string> = {}) =>
  new Response(body, { headers: { "content-type": "text/html; charset=utf-8", ...headers } });
const publicDns = async () => ["93.184.216.34"];

function run(
  respond: (url: URL, call: number) => Response | Promise<Response>,
  {
    url = "https://example.com/a",
    resolve = publicDns,
    limits,
  }: { url?: string; resolve?: (host: string) => Promise<string[]>; limits?: FetchLimits } = {},
) {
  const calls: URL[] = [];
  const fetch: typeof globalThis.fetch = async (input) => {
    const target = new URL(String(input));
    calls.push(target);
    return respond(target, calls.length - 1);
  };
  const result = fetchPageMetadata({ url, fetch, resolve, ...(limits && { limits }) });
  return { result, calls };
}

const reasonOf = (promise: Promise<unknown>) =>
  promise.then(
    () => "resolved",
    (error) => (error instanceof PageFetchError ? error.reason : String(error)),
  );

describe("fetchPageMetadata", () => {
  it("reads the metadata of a page", async () => {
    const { result } = run(() => html("<head><title>Hello</title></head>"));
    expect(await result).toMatchObject({ title: "Hello" });
  });

  it("follows redirects and resolves links against the final address", async () => {
    const { result, calls } = run((url) =>
      url.pathname === "/a"
        ? new Response(null, { status: 301, headers: { location: "https://other.example/x/y" } })
        : html('<head><link rel="icon" href="i.png"></head>'),
    );
    expect((await result).faviconUrl).toBe("https://other.example/x/i.png");
    expect(calls.map((u) => u.href)).toEqual([
      "https://example.com/a",
      "https://other.example/x/y",
    ]);
  });

  it("gives up after too many redirects", async () => {
    const { result } = run(
      () => new Response(null, { status: 302, headers: { location: "/again" } }),
      { limits: { timeoutMs: 1000, maxBytes: 1000, maxRedirects: 2 } },
    );
    expect(await reasonOf(result)).toBe("too_many_redirects");
  });

  it("refuses private addresses, literal or resolved, without sending a request", async () => {
    for (const url of [
      "http://127.0.0.1/",
      "http://localhost/",
      "http://[::1]:8080/",
      "http://169.254.169.254/latest/meta-data",
      "http://0x7f.1/",
    ]) {
      const { result, calls } = run(() => html("<title>secret</title>"), {
        url,
        resolve: async () => ["127.0.0.1"],
      });
      expect(await reasonOf(result)).toBe("blocked_address");
      expect(calls).toEqual([]);
    }
    const mixed = run(() => html(""), { resolve: async () => ["93.184.216.34", "10.0.0.7"] });
    expect(await reasonOf(mixed.result)).toBe("blocked_address");
  });

  it("refuses a redirect into the private network", async () => {
    const { result, calls } = run(
      () => new Response(null, { status: 302, headers: { location: "http://192.168.1.1/admin" } }),
    );
    expect(await reasonOf(result)).toBe("blocked_address");
    expect(calls).toHaveLength(1);
  });

  it("refuses other schemes and names that do not resolve", async () => {
    const redirect = run(
      () => new Response(null, { status: 302, headers: { location: "file:///etc/passwd" } }),
    );
    expect(await reasonOf(redirect.result)).toBe("blocked_address");
    const none = run(() => html(""), {
      resolve: async () => {
        throw new Error("ENOTFOUND");
      },
    });
    expect(await reasonOf(none.result)).toBe("unresolvable");
  });

  it("refuses error statuses and anything but HTML", async () => {
    expect(await reasonOf(run(() => new Response("no", { status: 404 })).result)).toBe(
      "bad_status",
    );
    const pdf = run(() => new Response("%PDF", { headers: { "content-type": "application/pdf" } }));
    expect(await reasonOf(pdf.result)).toBe("not_html");
  });

  it("reads only the first bytes of a huge page", async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new TextEncoder().encode(`${"<!-- x -->".repeat(1000)}`));
      },
    });
    const { result } = run(() => new Response(body, { headers: { "content-type": "text/html" } }), {
      limits: { timeoutMs: 1000, maxBytes: 25_000, maxRedirects: 3 },
    });
    await result;
    expect(pulled).toBeLessThan(10);
  });

  it("only knows what is within the byte limit", async () => {
    const page = `<head>${" ".repeat(300)}<title>Late</title></head>`;
    const { result } = run(() => html(page), {
      limits: { timeoutMs: 1000, maxBytes: 100, maxRedirects: 3 },
    });
    expect((await result).title).toBeNull();
  });

  it("times out when the server never answers", async () => {
    const { result } = run(
      (_url) =>
        new Response(new ReadableStream({ start() {} }), {
          headers: { "content-type": "text/html" },
        }),
      { limits: { timeoutMs: 30, maxBytes: 1000, maxRedirects: 3 } },
    );
    expect(await reasonOf(result)).toBe("timeout");
  });

  it("honours the charset of the response", async () => {
    const bytes = new Uint8Array([
      ...new TextEncoder().encode("<title>"),
      0xfc,
      ...new TextEncoder().encode("ber</title>"),
    ]);
    const { result } = run(
      () => new Response(bytes, { headers: { "content-type": "text/html; charset=iso-8859-1" } }),
    );
    expect((await result).title).toBe("über");
  });

  it("reports network errors", async () => {
    const { result } = run(() => {
      throw new Error("socket hang up");
    });
    expect(await reasonOf(result)).toBe("network");
  });
});

it("reads allowed intranet metadata but blocks mixed answers outside the range", async () => {
  const options = {
    url: "http://wiki",
    fetch: async () => html("<title>Wiki</title>"),
    entries: async () => ["10.0.0.0/8"],
  };
  expect(await fetchPageMetadata({ ...options, resolve: async () => ["10.1.2.3"] })).toMatchObject({
    title: "Wiki",
  });
  expect(
    await reasonOf(fetchPageMetadata({ ...options, resolve: async () => ["10.1.2.3", "::1"] })),
  ).toBe("blocked_address");
});
