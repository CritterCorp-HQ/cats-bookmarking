import { BlockList, isIP } from "node:net";
import { isPublicLiteral } from "@cats-bookmarking/core";

/** True for an IP address literal that is routable on the public internet. */
export function isPublicAddress(address: string): boolean {
  const host = address.startsWith("[") ? address.slice(1, -1) : address;
  return isIP(host) !== 0 && isPublicLiteral(host);
}

/** Exact ASCII DNS names, bare IP literals or CIDR networks. */
export function validEntry(entry: string): boolean {
  if (entry.includes("%")) return false;
  const [host = "", bits, ...extra] = entry.split("/");
  const family = isIP(host);
  if (bits !== undefined)
    return (
      !extra.length &&
      !!family &&
      /^(0|[1-9]\d{0,2})$/.test(bits) &&
      Number(bits) <= (family === 4 ? 32 : 128)
    );
  return (
    !!family ||
    (host.length <= 253 &&
      !/^[\d.]+$/.test(host) &&
      host.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)))
  );
}

export function permitted(host: string, address: string, entries: readonly string[]): boolean {
  const family = isIP(address);
  if (!family) return false;
  if (isPublicAddress(address)) return true;
  return entries.some((entry) => {
    if (!validEntry(entry)) return false;
    const [network = "", bits] = entry.split("/");
    if (!isIP(network)) return network.toLowerCase() === host.toLowerCase();
    if (isIP(network) !== family) return false;
    const type = family === 4 ? "ipv4" : "ipv6";
    const range = new BlockList();
    range.addSubnet(network, Number(bits ?? (family === 4 ? 32 : 128)), type);
    return range.check(address, type);
  });
}
