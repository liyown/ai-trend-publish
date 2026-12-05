import { parse } from "node:path";
import sharp from "sharp";
import type { LoadedAsset } from "./channels/weixin.ts";

export type SupportedImageFormat = "jpeg" | "png" | "webp" | "gif";

export interface ImageDeliverySpec {
  /** Platform protocol hard byte limit (upload will be rejected above this). */
  maxBytes: number;
  /** Optional preferred byte target for fast delivery (defaults to maxBytes). */
  targetBytes?: number;
  /** Image formats accepted natively by the target platform. */
  allowedFormats: readonly SupportedImageFormat[];
  /** Whether transparent backgrounds are meaningful (false for covers → flatten to white + JPEG). */
  allowTransparency: boolean;
  /** Longest edge cap applied when re-encoding is required (defaults to 2048px). */
  maxDimension?: number;
  /** Minimum acceptable longest edge before failing instead of producing unreadable thumbnails (defaults to 320px). */
  minDimension?: number;
  /** Starting lossy quality 1–100 (defaults to 85). */
  initialQuality?: number;
  /** Lowest acceptable lossy quality 1–100 before scaling down (defaults to 55). */
  minQuality?: number;
}

export interface PreparedImageDelivery {
  asset: LoadedAsset;
  transformed: boolean;
  originalBytes: number;
  uploadBytes: number;
  width: number;
  height: number;
  format: SupportedImageFormat;
}

export const DEFAULT_IMAGE_DELIVERY_SPEC: ImageDeliverySpec = {
  maxBytes: 10 * 1024 * 1024,
  allowedFormats: ["jpeg", "png", "webp", "gif"],
  allowTransparency: true,
  maxDimension: 2048,
  minDimension: 320,
};

const MAX_INPUT_PIXELS = 64_000_000;
const INPUT_FORMATS = new Set<SupportedImageFormat>(["jpeg", "png", "webp", "gif"]);
const DEFAULT_MAX_DIMENSION = 2048;
const DEFAULT_MIN_DIMENSION = 320;
const DEFAULT_INITIAL_QUALITY = 85;
const DEFAULT_MIN_QUALITY = 55;

type EncodableFormat = "jpeg" | "png" | "webp";

interface RawImageBuffer {
  data: Buffer;
  width: number;
  height: number;
  channels: 1 | 2 | 3 | 4;
}

interface EncodedCandidate {
  bytes: Uint8Array;
  width: number;
  height: number;
}

/**
 * Validates and normalizes an immutable source image to satisfy a channel's delivery spec.
 *
 * - Valid images already matching format and byte budget pass through zero-copy (after decode check).
 * - Opaque RGBA inputs (common from AI generators and screenshots) convert to JPEG instead of
 *   256-color quantized PNG, while genuinely translucent images keep PNG when allowed.
 * - Re-encoding decodes the source once, applies EXIF orientation and `maxDimension`, then uses
 *   monotonic quality binary search and area-guided scaling down to `minDimension`.
 */
export async function prepareImageForDelivery(
  asset: LoadedAsset,
  spec: ImageDeliverySpec,
  signal: AbortSignal,
): Promise<PreparedImageDelivery> {
  signal.throwIfAborted();
  const maxBytes = assertPositiveInt(spec.maxBytes, "maxBytes");
  const targetBytes = Math.min(
    assertPositiveInt(spec.targetBytes ?? maxBytes, "targetBytes"),
    maxBytes,
  );
  const initialQuality = clampQuality(spec.initialQuality ?? DEFAULT_INITIAL_QUALITY);
  const minQuality = Math.min(initialQuality, clampQuality(spec.minQuality ?? DEFAULT_MIN_QUALITY));
  const maxDimension = spec.maxDimension ?? DEFAULT_MAX_DIMENSION;
  const minDimension = spec.minDimension ?? DEFAULT_MIN_DIMENSION;

  const image = sharp(asset.bytes, { limitInputPixels: MAX_INPUT_PIXELS });
  const metadata = await image.metadata();
  signal.throwIfAborted();

  if (!metadata.format || !isSupportedFormat(metadata.format)) {
    throw new Error("图片预处理仅支持 JPEG、PNG、WebP 和 GIF 格式");
  }
  const { width, height } = metadata.autoOrient;
  if (!(width > 0 && height > 0)) {
    throw new Error("无法解析图片有效尺寸");
  }

  const baseName = normalizedBaseName(asset.filename);
  const format = metadata.format;
  const isAnimated = (metadata.pages ?? 1) > 1;
  const canPassthroughAnimated = format === "gif" || format === "webp";

  if (
    spec.allowedFormats.includes(format) &&
    (!isAnimated || canPassthroughAnimated) &&
    asset.bytes.byteLength <= targetBytes
  ) {
    // Decode even on the passthrough path so truncated/corrupt bytes never reach upstream APIs.
    await image.stats();
    signal.throwIfAborted();
    return {
      asset: buildLoadedAsset(asset.bytes, baseName, format),
      transformed: false,
      originalBytes: asset.bytes.byteLength,
      uploadBytes: asset.bytes.byteLength,
      width,
      height,
      format,
    };
  }

  let preserveAlpha = false;
  if (spec.allowTransparency && metadata.hasAlpha) {
    const stats = await image.stats();
    signal.throwIfAborted();
    preserveAlpha = !stats.isOpaque;
  }

  const primaryFormat = pickTargetFormat(spec.allowedFormats, preserveAlpha);
  const raw = await decodeNormalizedRaw(asset.bytes, width, height, maxDimension, signal);
  const rawLongestEdge = Math.max(raw.width, raw.height);
  const effectiveMinDimension = Math.min(rawLongestEdge, Math.max(1, minDimension));

  const primary = await searchBestEncoding({
    raw,
    format: primaryFormat,
    targetBytes,
    initialQuality,
    minQuality,
    minDimension: effectiveMinDimension,
    signal,
  });

  if (primary.matched) {
    return toPreparedResult(primary.matched, baseName, primaryFormat, asset.bytes.byteLength);
  }

  // Within hard protocol limit even if slightly above soft target (e.g., preserves true transparency).
  if (primary.smallest && primary.smallest.bytes.byteLength <= maxBytes) {
    return toPreparedResult(primary.smallest, baseName, primaryFormat, asset.bytes.byteLength);
  }

  // If a genuinely translucent PNG still exceeds hard limit at minDimension, fall back to flattened JPEG.
  if (primaryFormat === "png" && spec.allowedFormats.includes("jpeg")) {
    const fallback = await searchBestEncoding({
      raw,
      format: "jpeg",
      targetBytes,
      initialQuality,
      minQuality,
      minDimension: effectiveMinDimension,
      signal,
    });
    const chosen =
      fallback.matched ??
      (fallback.smallest && fallback.smallest.bytes.byteLength <= maxBytes
        ? fallback.smallest
        : undefined);
    if (chosen) {
      return toPreparedResult(chosen, baseName, "jpeg", asset.bytes.byteLength);
    }
  }

  throw new Error(
    `图片压缩到最小边长 ${effectiveMinDimension}px 后仍超过上限（原图 ${width}x${height}，${asset.bytes.byteLength} 字节，目标 ${targetBytes} 字节，上限 ${maxBytes} 字节）`,
  );
}

async function decodeNormalizedRaw(
  bytes: Uint8Array,
  width: number,
  height: number,
  maxDimension: number,
  signal: AbortSignal,
): Promise<RawImageBuffer> {
  let pipeline = sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS }).autoOrient();
  const longestEdge = Math.max(width, height);
  if (maxDimension > 0 && longestEdge > maxDimension) {
    pipeline = pipeline.resize({
      width: maxDimension,
      height: maxDimension,
      fit: "inside",
      withoutEnlargement: true,
    });
  }
  const { data, info } = await pipeline.raw().toBuffer({ resolveWithObject: true });
  signal.throwIfAborted();
  return {
    data,
    width: info.width,
    height: info.height,
    channels: info.channels as 1 | 2 | 3 | 4,
  };
}

async function searchBestEncoding(input: {
  raw: RawImageBuffer;
  format: EncodableFormat;
  targetBytes: number;
  initialQuality: number;
  minQuality: number;
  minDimension: number;
  signal: AbortSignal;
}): Promise<{ matched?: EncodedCandidate; smallest?: EncodedCandidate }> {
  const rawLongestEdge = Math.max(input.raw.width, input.raw.height);
  let edge = rawLongestEdge;
  let smallest: EncodedCandidate | undefined;

  while (true) {
    const high = await encodeRawCandidate(
      input.raw,
      edge,
      input.initialQuality,
      input.format,
      input.signal,
    );
    smallest = pickSmaller(smallest, high);
    if (high.bytes.byteLength <= input.targetBytes) {
      return { matched: high, smallest };
    }

    let floorCandidate = high;
    if (input.minQuality < input.initialQuality) {
      const low = await encodeRawCandidate(
        input.raw,
        edge,
        input.minQuality,
        input.format,
        input.signal,
      );
      smallest = pickSmaller(smallest, low);
      if (low.bytes.byteLength <= input.targetBytes) {
        let best = low;
        let lo = input.minQuality;
        let hi = input.initialQuality - 1;
        while (hi - lo > 3) {
          const mid = Math.ceil((lo + hi) / 2);
          const candidate = await encodeRawCandidate(
            input.raw,
            edge,
            mid,
            input.format,
            input.signal,
          );
          if (candidate.bytes.byteLength <= input.targetBytes) {
            best = candidate;
            lo = mid;
          } else {
            hi = mid - 1;
          }
        }
        return { matched: best, smallest };
      }
      floorCandidate = low;
    }

    if (edge <= input.minDimension) {
      return { smallest };
    }

    const estimatedRatio = Math.sqrt(input.targetBytes / floorCandidate.bytes.byteLength) * 0.92;
    const scale = Math.min(0.85, Math.max(0.35, estimatedRatio));
    const nextEdge = Math.max(input.minDimension, Math.floor(edge * scale));
    edge = nextEdge < edge ? nextEdge : edge - 1;
  }
}

async function encodeRawCandidate(
  raw: RawImageBuffer,
  longestEdge: number,
  quality: number,
  format: EncodableFormat,
  signal: AbortSignal,
): Promise<EncodedCandidate> {
  signal.throwIfAborted();
  const rawLongestEdge = Math.max(raw.width, raw.height);
  let pipeline = sharp(raw.data, {
    raw: {
      width: raw.width,
      height: raw.height,
      channels: raw.channels,
    },
  });

  if (longestEdge < rawLongestEdge) {
    pipeline = pipeline.resize({
      width: longestEdge,
      height: longestEdge,
      fit: "inside",
      withoutEnlargement: true,
    });
  }

  if (format === "jpeg" && (raw.channels === 4 || raw.channels === 2)) {
    pipeline = pipeline.flatten({ background: "#ffffff" });
  }

  const encoded =
    format === "png"
      ? pipeline.png({ palette: true, quality, compressionLevel: 9 })
      : format === "webp"
        ? pipeline.webp({ quality })
        : pipeline.jpeg({ quality, mozjpeg: true });

  const { data, info } = await encoded.toBuffer({ resolveWithObject: true });
  signal.throwIfAborted();
  return {
    bytes: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    width: info.width,
    height: info.height,
  };
}

function pickTargetFormat(
  allowedFormats: readonly SupportedImageFormat[],
  preserveAlpha: boolean,
): EncodableFormat {
  if (preserveAlpha) {
    if (allowedFormats.includes("png")) return "png";
    if (allowedFormats.includes("webp")) return "webp";
    if (allowedFormats.includes("jpeg")) return "jpeg";
  } else {
    if (allowedFormats.includes("jpeg")) return "jpeg";
    if (allowedFormats.includes("webp")) return "webp";
    if (allowedFormats.includes("png")) return "png";
  }
  throw new Error("目标渠道未配置支持的图片编码格式（需要 jpeg、png 或 webp）");
}

function toPreparedResult(
  candidate: EncodedCandidate,
  baseName: string,
  format: EncodableFormat,
  originalBytes: number,
): PreparedImageDelivery {
  return {
    asset: buildLoadedAsset(candidate.bytes, baseName, format),
    transformed: true,
    originalBytes,
    uploadBytes: candidate.bytes.byteLength,
    width: candidate.width,
    height: candidate.height,
    format,
  };
}

function buildLoadedAsset(
  bytes: Uint8Array,
  baseName: string,
  format: SupportedImageFormat,
): LoadedAsset {
  const extension = format === "jpeg" ? "jpg" : format;
  return {
    bytes,
    mimeType: `image/${format}`,
    filename: `${baseName}.${extension}`,
  };
}

function normalizedBaseName(filename: string): string {
  const trimmed = filename.trim();
  if (!trimmed) return "image";
  const parsed = parse(trimmed);
  if (!parsed.ext && /^\.[a-z0-9]+$/i.test(parsed.base)) {
    return "image";
  }
  const cleaned = parsed.name.replace(/^\.+/, "").trim();
  return cleaned || "image";
}

function pickSmaller(
  current: EncodedCandidate | undefined,
  candidate: EncodedCandidate,
): EncodedCandidate {
  if (!current || candidate.bytes.byteLength < current.bytes.byteLength) return candidate;
  return current;
}

function isSupportedFormat(value: string): value is SupportedImageFormat {
  return INPUT_FORMATS.has(value as SupportedImageFormat);
}

function assertPositiveInt(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`图片规格 ${name} 必须为正整数`);
  }
  return value;
}

function clampQuality(value: number): number {
  return Math.max(1, Math.min(100, Math.round(value)));
}
