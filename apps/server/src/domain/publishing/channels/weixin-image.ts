import { parse } from "node:path";
import sharp from "sharp";
import {
  WEIXIN_CONTENT_IMAGE_LIMIT,
  WEIXIN_COVER_IMAGE_LIMIT,
  type WeixinImageConfig,
} from "#shared/config";
import type { LoadedAsset } from "./weixin.ts";

export type WeixinImageRole = "cover" | "content";

const MAX_INPUT_PIXELS = 64_000_000;
const INPUT_FORMATS = new Set(["jpeg", "png", "webp", "gif"]);

export async function prepareWeixinImage(
  asset: LoadedAsset,
  role: WeixinImageRole,
  config: Required<WeixinImageConfig>,
  signal: AbortSignal,
): Promise<LoadedAsset> {
  signal.throwIfAborted();
  const targetBytes =
    role === "cover"
      ? Math.min(config.coverTargetKb * 1024, WEIXIN_COVER_IMAGE_LIMIT)
      : Math.min(config.contentTargetKb * 1024, WEIXIN_CONTENT_IMAGE_LIMIT - 1);
  const image = sharp(asset.bytes, { limitInputPixels: MAX_INPUT_PIXELS });
  const metadata = await image.metadata();
  if (!metadata.format || !INPUT_FORMATS.has(metadata.format)) {
    throw new Error("微信图片预处理仅支持 JPEG、PNG、WebP 和 GIF");
  }
  const { width, height } = metadata.autoOrient;
  const filename = parse(asset.filename).name;
  if (
    (metadata.format === "jpeg" || metadata.format === "png") &&
    (metadata.pages ?? 1) === 1 &&
    asset.bytes.byteLength <= targetBytes
  ) {
    // Decode even on the passthrough path so a truncated image never reaches WeChat.
    await image.stats();
    signal.throwIfAborted();
    return uploadImage(asset.bytes, filename, metadata.format);
  }

  const format = metadata.hasAlpha ? "png" : "jpeg";
  const minimumQuality = Math.min(config.quality, 50);
  let longestEdge = Math.max(width, height);
  while (true) {
    for (let quality = config.quality; ; quality = Math.max(quality - 10, minimumQuality)) {
      signal.throwIfAborted();
      const resized = image.clone().autoOrient().resize({
        width: longestEdge,
        height: longestEdge,
        fit: "inside",
        withoutEnlargement: true,
      });
      const encoded =
        format === "png"
          ? resized.png({ palette: true, quality })
          : resized.jpeg({ quality, mozjpeg: true });
      const bytes = await encoded.toBuffer();
      signal.throwIfAborted();
      if (bytes.byteLength <= targetBytes) return uploadImage(bytes, filename, format);
      if (quality === minimumQuality) break;
    }
    if (longestEdge === 1) break;
    longestEdge = Math.max(1, Math.floor(longestEdge * 0.8));
  }
  throw new Error(`图片压缩后仍超过目标大小（${targetBytes} 字节）`);
}

function uploadImage(bytes: Uint8Array, name: string, format: "jpeg" | "png"): LoadedAsset {
  return {
    bytes,
    mimeType: `image/${format}`,
    filename: `${name}.${format === "jpeg" ? "jpg" : "png"}`,
  };
}
