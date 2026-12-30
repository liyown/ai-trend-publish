import { ConnectorError } from "./errors.ts";
import {
  environmentAwareFetch,
  fetchValidatedPublicUrl,
  readBoundedResponseBytes,
} from "./http.ts";
import { resolvePublicHttpUrl, type HostLookup } from "./url-policy.ts";

export const DEFAULT_PUBLIC_FETCH_MAX_BYTES = 25 * 1024 * 1024;
export const DEFAULT_PUBLIC_FETCH_TIMEOUT_MS = 60_000;
export const DEFAULT_PUBLIC_FETCH_MAX_REDIRECTS = 5;

export interface SafePublicFetchOptions {
  signal?: AbortSignal;
  /** Injected fetch implementation (defaults to the environment-aware fetch). */
  fetcher?: typeof fetch;
  /** DNS resolver override for tests. */
  lookup?: HostLookup;
  /** Maximum response body size in bytes. */
  maxBytes?: number;
  /** Total timeout across redirects and body download. */
  timeoutMs?: number;
  maxRedirects?: number;
  headers?: Record<string, string>;
  /** Label used in user-facing error messages, e.g. "素材" or "图片资源". */
  resourceLabel?: string;
}

export interface SafePublicFetchResult {
  bytes: Uint8Array;
  contentType?: string;
  finalUrl: string;
  status: number;
  headers: Headers;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * Downloads a public HTTP(S) resource with SSRF protections: literal + DNS validation on the
 * initial URL and every redirect hop, manual redirect handling, a total timeout and a bounded body
 * size. Intended for publication assets and generated images instead of calling fetch directly.
 */
export async function safePublicFetch(
  url: string,
  options: SafePublicFetchOptions = {},
): Promise<SafePublicFetchResult> {
  const customFetcher = options.fetcher;
  // `environmentAwareFetch` is the default fetcher even when callers pass it explicitly; treat it
  // as the default path so direct requests pin the validated DNS answer instead of re-resolving.
  const useDefaultOutbound = !customFetcher || (customFetcher as unknown) === environmentAwareFetch;
  const maxBytes = options.maxBytes ?? DEFAULT_PUBLIC_FETCH_MAX_BYTES;
  const timeoutMs = options.timeoutMs ?? DEFAULT_PUBLIC_FETCH_TIMEOUT_MS;
  const maxRedirects = Math.max(0, options.maxRedirects ?? DEFAULT_PUBLIC_FETCH_MAX_REDIRECTS);
  const label = options.resourceLabel ?? "远程资源";
  const timeoutSignal = timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined;
  const signal =
    options.signal && timeoutSignal
      ? AbortSignal.any([options.signal, timeoutSignal])
      : (options.signal ?? timeoutSignal);

  let currentUrl = url;
  let headers = options.headers ? { ...options.headers } : undefined;
  try {
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const target = await resolvePublicHttpUrl(currentUrl, options.lookup);
      const init: RequestInit = {
        method: "GET",
        headers,
        signal,
        redirect: "manual",
      };
      let response: Response;
      let release: () => Promise<void> = async () => {};
      if (useDefaultOutbound) {
        const fetched = await fetchValidatedPublicUrl(target, init);
        response = fetched.response;
        release = fetched.release;
      } else {
        response = await customFetcher(currentUrl, init);
      }
      try {
        if (REDIRECT_STATUSES.has(response.status)) {
          const location = response.headers.get("location");
          await response.body?.cancel().catch(() => undefined);
          if (!location) {
            throw new Error(`${label}下载失败：HTTP ${response.status}`);
          }
          if (hop === maxRedirects) {
            throw new Error(`${label}下载失败：重定向次数过多`);
          }
          const nextUrl = new URL(location, currentUrl).toString();
          if (new URL(nextUrl).origin !== new URL(currentUrl).origin && headers) {
            const nextHeaders = { ...headers };
            for (const key of Object.keys(nextHeaders)) {
              if (key.toLowerCase() === "authorization" || key.toLowerCase() === "cookie") {
                delete nextHeaders[key];
              }
            }
            headers = nextHeaders;
          }
          currentUrl = nextUrl;
          continue;
        }
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          throw new Error(`${label}下载失败：HTTP ${response.status}`);
        }
        const bytes = await readBoundedResponseBytes(response, maxBytes, signal);
        const contentType =
          response.headers.get("content-type")?.split(";")[0]?.trim() || undefined;
        return {
          bytes,
          ...(contentType ? { contentType } : {}),
          finalUrl: currentUrl,
          status: response.status,
          headers: response.headers,
        };
      } finally {
        await release();
      }
    }
    throw new Error(`${label}下载失败：重定向次数过多`);
  } catch (error) {
    if (error instanceof ConnectorError) throw error;
    if (signal?.aborted && isTimeoutReason(signal.reason)) {
      throw new Error(`${label}下载超时`, { cause: error });
    }
    if (signal?.aborted && options.signal?.aborted) {
      throw options.signal.reason instanceof Error
        ? options.signal.reason
        : new Error(`${label}下载已取消`, { cause: error });
    }
    if (error instanceof Error && error.message.startsWith(`${label}下载`)) throw error;
    throw new Error(`${label}下载失败：${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
}

function isTimeoutReason(reason: unknown): boolean {
  return reason instanceof DOMException && reason.name === "TimeoutError";
}
