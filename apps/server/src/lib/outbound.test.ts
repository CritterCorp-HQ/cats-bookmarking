import { expect, it } from "vitest";
import { permitted, validEntry } from "./address.ts";
import { checkedAddresses, pinnedLookup } from "./outbound.ts";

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
