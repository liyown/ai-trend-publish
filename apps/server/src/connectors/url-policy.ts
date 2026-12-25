import { lookup } from "node:dns/promises";
import { ConnectorError } from "./errors.ts";

/**
 * Guards outbound source fetches against SSRF: rejects non-HTTP(S) schemes and any URL whose
 * host is a loopback, private, link-local, unique-local or cloud-metadata address.
 */
export function assertPublicHttpUrl(value: string): void {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConnectorError({ kind: "configuration", message: "来源 URL 无效" });
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ConnectorError({
      kind: "configuration",
      message: "来源 URL 只支持 http:// 或 https://",
    });
  }
  const hostname = normalizeHostname(url.hostname);
  if (isReservedHostname(hostname) || isPrivateAddress(hostname)) {
    throw new ConnectorError({
      kind: "configuration",
      message: "来源 URL 指向内网或保留地址，已拒绝抓取",
    });
  }
}

export function isPublicHttpUrl(value: string): boolean {
  try {
    assertPublicHttpUrl(value);
    return true;
  } catch {
    return false;
  }
}

export type HostLookup = (hostname: string) => Promise<string[]>;

const defaultHostLookup: HostLookup = async (hostname) => {
  const entries = await lookup(hostname, { all: true, verbatim: true });
  return entries.map((entry) => entry.address);
};

/**
 * Validates both the literal URL and its resolved DNS records against private/internal IP ranges.
 * Used by public-facing fetchers (such as the hosted WeChat relay) to mitigate DNS-rebinding /
 * nip.io-style SSRF into localhost, VPC, or cloud metadata endpoints.
 */
export async function assertPublicHttpUrlWithDns(
  value: string,
  lookupImpl: HostLookup = defaultHostLookup,
): Promise<void> {
  assertPublicHttpUrl(value);
  const hostname = normalizeHostname(new URL(value).hostname);
  if (isIpLiteral(hostname)) return;
  let addresses: string[];
  try {
    addresses = await lookupImpl(hostname);
  } catch (cause) {
    throw new ConnectorError({
      kind: "network",
      message: `无法解析目标域名：${hostname}`,
      cause,
    });
  }
  if (
    !addresses.length ||
    addresses.some((address) => isPrivateAddress(normalizeHostname(address)))
  ) {
    throw new ConnectorError({
      kind: "configuration",
      message: "来源 URL 解析到内网或保留地址，已拒绝抓取",
    });
  }
}

function normalizeHostname(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
}

function isIpLiteral(hostname: string): boolean {
  if (hostname.includes(":")) return true;
  const octets = hostname.split(".");
  return octets.length === 4 && octets.every((part) => /^\d{1,3}$/.test(part));
}

const reservedHostnameSuffixes = [
  ".localhost",
  ".local",
  ".internal",
  ".corp",
  ".lan",
  ".home",
  ".invalid",
  ".test",
  ".example",
];

function isReservedHostname(hostname: string): boolean {
  if (!hostname) return true;
  if (hostname === "localhost" || hostname === "metadata.google.internal") return true;
  // 纯数字主机名通常是十进制/八进制 IP 编码绕过，一律拒绝。
  if (/^\d+$/.test(hostname)) return true;
  return reservedHostnameSuffixes.some((suffix) => hostname.endsWith(suffix));
}

export function isPrivateAddress(hostname: string): boolean {
  if (hostname.includes(":")) return isPrivateIpv6(hostname);
  const octets = hostname.split(".");
  if (octets.length !== 4 || octets.some((part) => !/^\d{1,3}$/.test(part))) return false;
  const numbers = octets.map((part) => Number(part));
  if (numbers.some((value) => value > 255)) return false;
  return isPrivateIpv4(numbers as [number, number, number, number]);
}

function isPrivateIpv4([a, b]: [number, number, number, number]): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local + cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 192 && b === 0) return true; // 192.0.0.0/24 + 192.0.2.0/24 documentation
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 198 && b === 51) return true; // documentation
  if (a === 203 && b === 0) return true; // documentation
  if (a >= 224) return true; // multicast + reserved
  return false;
}

function isPrivateIpv6(hostname: string): boolean {
  const address = hostname.toLowerCase().split("%")[0] ?? "";
  if (address === "::" || address === "::1") return true;
  // IPv4-mapped (::ffff:a.b.c.d / ::ffff:xxxx:yyyy) & deprecated IPv4-compatible (::a.b.c.d / ::xxxx:yyyy)
  if (address.startsWith("::ffff:")) return true;
  const ipv4Compat = address.match(/^::(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (ipv4Compat) return isPrivateAddress(ipv4Compat[1]!);
  const ipv4CompatHex = address.match(/^::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (ipv4CompatHex) {
    const hi = Number.parseInt(ipv4CompatHex[1]!, 16);
    const lo = Number.parseInt(ipv4CompatHex[2]!, 16);
    return isPrivateIpv4([(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff]);
  }
  // NAT64 well-known prefix (64:ff9b::/96) and local-use (64:ff9b:1::/48)
  if (address.startsWith("64:ff9b:")) return true;
  const firstGroup = address.split(":")[0] ?? "";
  if (/^f[cd]/.test(firstGroup)) return true; // fc00::/7 unique-local
  if (/^fe[89ab]/.test(firstGroup)) return true; // fe80::/10 link-local
  if (firstGroup.startsWith("ff")) return true; // ff00::/8 multicast
  return false;
}
