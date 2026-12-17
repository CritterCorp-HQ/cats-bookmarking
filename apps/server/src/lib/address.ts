import { isIP } from "node:net";
import { isPublicLiteral } from "@cats-bookmarking/core";

/** True for an IP address literal that is routable on the public internet. */
export function isPublicAddress(address: string): boolean {
  const host = address.startsWith("[") ? address.slice(1, -1) : address;
  return isIP(host) !== 0 && isPublicLiteral(host);
}
