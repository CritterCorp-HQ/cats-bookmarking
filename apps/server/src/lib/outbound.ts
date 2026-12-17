import { lookup } from "node:dns/promises";
import { isIP, type LookupFunction } from "node:net";
import { Agent, fetch as undiciFetch } from "undici";
import { permitted } from "./address.ts";

// Keep fetch and the dispatcher on the same Undici major. Node bundles an older version.
export const outboundFetch = undiciFetch as unknown as typeof globalThis.fetch;

export type Resolve = (hostname: string) => Promise<string[]>;
export const resolveHost: Resolve = async (host) =>
  (await lookup(host, { all: true })).map((a) => a.address);
export class DestinationError extends Error {
  readonly reason: "blocked_address" | "unresolvable";
  constructor(reason: DestinationError["reason"]) {
    super(reason);
    this.reason = reason;
  }
}

export async function checkedAddresses(url: URL, resolve: Resolve, entries: string[]) {
  if (!["http:", "https:"].includes(url.protocol)) throw new DestinationError("blocked_address");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : await resolve(host).catch(() => []);
  if (!addresses.length) throw new DestinationError("unresolvable");
  if (!addresses.every((a) => permitted(host, a, entries)))
    throw new DestinationError("blocked_address");
  return addresses.map((address) => ({ address, family: isIP(address) }));
}

// No second DNS query. Preserve the URL hostname for Host, SNI and certificate checks.
export function pinnedLookup(
  addresses: Awaited<ReturnType<typeof checkedAddresses>>,
): LookupFunction {
  return (_host, options, callback) => {
    const [first] = addresses;
    if (options.all) callback(null, addresses);
    else if (first) callback(null, first.address, first.family);
  };
}

export async function guardedFetch(
  fetch: typeof globalThis.fetch,
  resolve: Resolve,
  entries: string[],
  url: URL,
  init: RequestInit,
) {
  const addresses = await checkedAddresses(url, resolve, entries);
  const dispatcher = new Agent({ connect: { lookup: pinnedLookup(addresses) } });
  try {
    const options = {
      ...init,
      redirect: init.redirect === "manual" ? ("manual" as const) : ("error" as const),
      dispatcher,
    };
    return await fetch(url, options as unknown as RequestInit);
  } finally {
    // Graceful close drains the response. Waiting here would block the body reader.
    void dispatcher.close().catch(() => {});
  }
}
