import {
  assertPublicHttpUrl,
  assertPublicHttpUrlWithDns,
  type HostLookup,
  type WeixinAssetInput,
} from "#connectors";

export const MAX_RELAY_IMAGE_BYTES = 15 * 1024 * 1024;
export const RELAY_IMAGE_FETCH_TIMEOUT_MS = 30_000;
const MAX_REDIRECTS = 3;

export async function readBoundedBytes(
  stream: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<Uint8Array> {
  if (!stream) return new Uint8Array();
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`图片体积超出上限（最大 ${Math.floor(maxBytes / (1024 * 1024))} MB）`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * Fetches an external image URL safely from the public relay:
 * - Blocks loopback, private, link-local and cloud metadata targets (SSRF guard)
 * - Validates every redirect hop against the same SSRF policy
 * - Enforces both response timeout and maximum byte ceiling
 */
export async function fetchPublicImage(
  imageUrl: string,
  options: {
    fetchImpl?: typeof fetch;
    lookupImpl?: HostLookup;
    maxBytes?: number;
    timeoutMs?: number;
  } = {},
): Promise<{ bytes: Uint8Array; contentType?: string }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const checkDns = options.lookupImpl !== undefined || options.fetchImpl === undefined;
  const maxBytes = options.maxBytes ?? MAX_RELAY_IMAGE_BYTES;
  const timeoutMs = options.timeoutMs ?? RELAY_IMAGE_FETCH_TIMEOUT_MS;

  let currentUrl = imageUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (checkDns) {
      await assertPublicHttpUrlWithDns(currentUrl, options.lookupImpl);
    } else {
      assertPublicHttpUrl(currentUrl);
    }
    const response = await fetchImpl(currentUrl, {
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => undefined);
      if (!location) throw new Error(`图片重定向缺少目标地址（HTTP ${response.status}）`);
      if (hop === MAX_REDIRECTS) throw new Error("图片重定向次数过多");
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`图片下载失败：HTTP ${response.status}`);
    }

    const declaredLength = Number(response.headers.get("content-length") ?? "");
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`图片体积超出上限（最大 ${Math.floor(maxBytes / (1024 * 1024))} MB）`);
    }

    const bytes = response.body
      ? await readBoundedBytes(response.body, maxBytes)
      : new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > maxBytes) {
      throw new Error(`图片体积超出上限（最大 ${Math.floor(maxBytes / (1024 * 1024))} MB）`);
    }
    return {
      bytes,
      contentType: response.headers.get("content-type")?.split(";")[0]?.trim() || undefined,
    };
  }

  throw new Error("图片重定向次数过多");
}

export async function resolveRelayAssetInput(
  payload: Record<string, unknown>,
  options: { fetchImpl?: typeof fetch; maxBytes?: number; timeoutMs?: number } = {},
): Promise<WeixinAssetInput> {
  const mimeType = typeof payload.mimeType === "string" ? payload.mimeType : "image/jpeg";
  const filename = typeof payload.filename === "string" ? payload.filename : "image.jpg";
  const maxBytes = options.maxBytes ?? MAX_RELAY_IMAGE_BYTES;
  const base64 = typeof payload.imageBufferBase64 === "string" ? payload.imageBufferBase64 : "";
  if (base64) {
    const bytes = base64Bytes(base64);
    if (bytes.byteLength > maxBytes) {
      throw new Error(`图片体积超出上限（最大 ${Math.floor(maxBytes / (1024 * 1024))} MB）`);
    }
    return { bytes, mimeType, filename };
  }
  const imageUrl = typeof payload.imageUrl === "string" ? payload.imageUrl.trim() : "";
  if (!imageUrl) throw new Error("图片内容为空");
  const fetched = await fetchPublicImage(imageUrl, options);
  return {
    bytes: fetched.bytes,
    mimeType: fetched.contentType || mimeType,
    filename,
    sourceUrl: imageUrl,
  };
}

function base64Bytes(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}
