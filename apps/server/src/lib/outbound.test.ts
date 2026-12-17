import { once } from "node:events";
import { createServer } from "node:http";
import { expect, it } from "vitest";
import { permitted, validEntry } from "./address.ts";
import { checkedAddresses, guardedFetch, outboundFetch, pinnedLookup } from "./outbound.ts";

it("refuses a rebound destination by serving only checked addresses at connect", async () => {
  let answer = "8.8.8.8";
  const resolve = async () => [answer];
  const url = new URL("https://example.com");
  const lookup = pinnedLookup(await checkedAddresses(url, resolve, []));
  answer = "127.0.0.1";
  lookup(url.hostname, { all: true }, (_, addresses) =>
    expect(addresses).toEqual([{ address: "8.8.8.8", family: 4 }]),
  );
  lookup(url.hostname, {}, (_, address) => expect(address).toBe("8.8.8.8"));
  await expect(checkedAddresses(url, resolve, [])).rejects.toThrow("blocked_address");
});
it.each([
  "",
  "*.host",
  "foo..bar",
  "http://host",
  "host:123",
  "10.0.0.0/33",
  "::/129",
  "::1%eth0",
  "foo/1",
  "10.0.0.0/",
  "::/2/3",
  "127.1",
])("rejects malformed entry %s", (entry) => expect(validEntry(entry)).toBe(false));
it("matches exact names, literals and CIDR boundaries", () => {
  expect(permitted("ollama", "::1", ["OLLAMA"])).toBe(true);
  expect(permitted("a.ollama", "::1", ["ollama"])).toBe(false);
  expect(permitted("model", "::1", ["0:0:0:0:0:0:0:1"])).toBe(true);
  expect(permitted("model", "10.0.1.127", ["10.0.1.0/25"])).toBe(true);
  expect(permitted("model", "10.0.1.128", ["10.0.1.0/25"])).toBe(false);
  expect(permitted("model", "fd00:0:0:1::1", ["fd00::/63"])).toBe(true);
  expect(permitted("model", "fd00:0:0:2::1", ["fd00::/63"])).toBe(false);
});

it("pins the production connection to loopback while preserving the original Host", async () => {
  const hosts: (string | undefined)[] = [];
  const server = createServer((req, res) => {
    hosts.push(req.headers.host);
    res.end("pinned");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing TCP address");
    const host = `pinned.invalid:${address.port}`;
    const request = (entries: string[]) =>
      guardedFetch(
        outboundFetch,
        async () => ["127.0.0.1"],
        entries,
        new URL(`http://${host}/`),
        {},
      );
    await expect(request([])).rejects.toThrow("blocked_address");
    expect(hosts).toEqual([]);
    const response = await request(["127.0.0.1"]);
    expect(await response.text()).toBe("pinned");
    expect(hosts).toEqual([host]);
  } finally {
    server.close();
    await once(server, "close");
  }
});
