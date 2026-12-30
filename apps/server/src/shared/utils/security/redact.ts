const REDACTION_PATTERNS: Array<[RegExp, string]> = [
  [/((?:access_token|api_key|apikey|apiKey|secret|token|password)=)[^&\s"']+/gi, "$1[REDACTED]"],
  [/(Authorization\s*:\s*Bearer\s+)[^\s"']+/gi, "$1[REDACTED]"],
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/g, "$1[REDACTED]"],
  [/("(?:access_token|apiKey|api_key|secret|token|password)"\s*:\s*")[^"]+(")/gi, "$1[REDACTED]$2"],
];

const URL_PATTERN = /\bhttps?:\/\/[^\s"'<>]+/gi;

/** Redacts webhook tokens and generic long token-like path segments while keeping host info. */
const PATH_REDACTION_PATTERNS: Array<[RegExp, string]> = [
  [/\/bot[^/\s"']+\//gi, "/bot[REDACTED]/"],
  [/(\/api\/(?:v\d+\/)?webhooks\/)[^?#\s"']+/gi, "$1[REDACTED]"],
  [/(\/services\/)[^?#\s"']+/gi, "$1[REDACTED]"],
  [/(\/open-apis\/bot\/v2\/hook\/)[^?#\s"']+/gi, "$1[REDACTED]"],
];

export function redactUrlPathSecrets(pathname: string): string {
  let current = pathname;
  for (const [pattern, replacement] of PATH_REDACTION_PATTERNS) {
    current = current.replace(pattern, replacement);
  }
  return current.replace(
    /(\/)([A-Za-z0-9._~-]{20,})(?=\/|$)/g,
    (match, prefix: string, segment: string) =>
      isTokenLikePathSegment(segment) ? `${prefix}[REDACTED]` : match,
  );
}

/**
 * Redacts credentials, URL query values and token-like path segments in one URL string.
 * Unparseable values are returned unchanged so callers never crash while redacting.
 */
export function redactUrlSecrets(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  const keys = [...url.searchParams.keys()];
  const search = keys.length
    ? `?${keys.map((key) => `${encodeURIComponent(key)}=[REDACTED]`).join("&")}`
    : "";
  const pathname = redactUrlPathSecrets(url.pathname);
  return `${url.protocol}//${url.host}${pathname}${search}${url.hash}`;
}

function isTokenLikePathSegment(segment: string): boolean {
  if (segment.length < 20) return false;
  if (/^[a-f0-9]+$/i.test(segment)) return true;
  if (/[A-Za-z]/.test(segment) && /\d/.test(segment)) return true;
  return segment.length >= 32;
}

export function redactSensitiveText(value: unknown): string {
  const text = typeof value === "string" ? value : stringifyForRedaction(value);
  const redacted = REDACTION_PATTERNS.reduce(
    (current, [pattern, replacement]) => current.replace(pattern, replacement),
    text,
  );
  return redacted.replace(URL_PATTERN, (url) => redactUrlSecrets(url));
}

export function redactError(error: unknown): Error {
  if (error instanceof Error) {
    const redacted = new Error(redactSensitiveText(error.message));
    redacted.name = error.name;
    redacted.stack = error.stack ? redactSensitiveText(error.stack) : undefined;
    return redacted;
  }
  return new Error(redactSensitiveText(error));
}

function stringifyForRedaction(value: unknown): string {
  return stringifyUnknown(value);
}
import { stringifyUnknown } from "../common.ts";
