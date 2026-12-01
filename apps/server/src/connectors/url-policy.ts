import { ConnectorError } from "./errors.ts";

/**
 * Guards outbound source fetches against SSRF: rejects non-HTTP(S) schemes and any URL whose
 * host is a loopback, private, link-local, unique-local or cloud-metadata address.
 *
 * This is a synchronous literal/hostname policy. It blocks the direct internal-target vectors
 * (metadata IPs, localhost, private literals, reserved hostnames). DNS-rebinding (a public
 * hostname that resolves to an internal IP) is a residual risk that must be pinned at the
 * transport layer if stronger guarantees are required.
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
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (isReservedHostname(hostname) || isPrivateAddress(hostname)) {
    throw new ConnectorError({
      kind: "configuration",
      message: "来源 URL 指向内网或保留地址，已拒绝抓取",
    });
  }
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

function isPrivateAddress(hostname: string): boolean {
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
  const address = hostname.toLowerCase();
  if (address === "::" || address === "::1") return true;
  // IPv4-mapped (::ffff:a.b.c.d) — 检查内嵌 IPv4。
  const mapped = address.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) return isPrivateAddress(mapped[1]!);
  if (address.startsWith("::ffff:")) return true; // 其余 mapped 形式保守拒绝
  const firstGroup = address.split(":")[0] ?? "";
  if (/^f[cd]/.test(firstGroup)) return true; // fc00::/7 unique-local
  if (/^fe[89ab]/.test(firstGroup)) return true; // fe80::/10 link-local
  return false;
}
