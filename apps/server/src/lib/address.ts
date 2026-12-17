/**
 * Which addresses the server may connect to when it fetches a page (ADR 0104): public by default.
 * Loopback, private, link-local, shared (CGNAT), documentation, multicast and reserved ranges are
 * refused, IPv6 forms that embed an IPv4 address (mapped, NAT64, 6to4) by that address.
 */
import { BlockList, isIP } from "node:net";

function ipv4Octets(address: string): number[] | null {
  const parts = address.split(".").map(Number);
  return parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
    ? parts
    : null;
}

function isPublicIpv4([a = 0, b = 0, c = 0]: number[]): boolean {
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // shared address space
  if (a === 169 && b === 254) return false; // link-local, cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

/** The eight 16-bit groups of an IPv6 address (an embedded dotted IPv4 tail counts as two). */
function ipv6Groups(address: string): number[] | null {
  let text = address.toLowerCase().split("%")[0] ?? "";
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text)?.[1];
  if (tail) {
    const octets = ipv4Octets(tail);
    if (!octets) return null;
    const hex = (hi: number, lo: number) => ((hi << 8) | lo).toString(16);
    text = `${text.slice(0, -tail.length)}${hex(octets[0] ?? 0, octets[1] ?? 0)}:${hex(octets[2] ?? 0, octets[3] ?? 0)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const side = (s: string) => (s === "" ? [] : s.split(":"));
  const head = side(halves[0] ?? "");
  const rest = side(halves[1] ?? "");
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...rest];
  const numbers = groups.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : Number.NaN));
  return numbers.length === 8 && numbers.every((n) => !Number.isNaN(n)) ? numbers : null;
}

function isPublicIpv6(address: string): boolean {
  const g = ipv6Groups(address);
  if (!g) return false;
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = g;
  const embedded = (hi: number, lo: number) => [hi >> 8, hi & 255, lo >> 8, lo & 255];
  if (g.every((n) => n === 0)) return false; // ::
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 1)
    return false; // ::1
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return isPublicIpv4(embedded(g6, g7)); // IPv4-mapped
  }
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return isPublicIpv4(embedded(g6, g7)); // NAT64
  }
  if (g0 === 0x2002) return isPublicIpv4(embedded(g1, g2)); // 6to4
  if ((g0 & 0xfe00) === 0xfc00) return false; // unique local
  if ((g0 & 0xffc0) === 0xfe80) return false; // link-local
  if ((g0 & 0xff00) === 0xff00) return false; // multicast
  if (g0 === 0x2001 && g1 === 0x0db8) return false; // documentation
  return true;
}

/** True for an IP address literal that is routable on the public internet. */
export function isPublicAddress(address: string): boolean {
  const host = address.startsWith("[") ? address.slice(1, -1) : address;
  const kind = isIP(host);
  if (kind === 4) return isPublicIpv4(ipv4Octets(host) ?? [0, 0, 0, 0]);
  if (kind === 6) return isPublicIpv6(host);
  return false;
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
