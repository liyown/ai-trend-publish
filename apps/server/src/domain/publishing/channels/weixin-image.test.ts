import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { expect, test } from "vitest";
import {
  resolveWeixinImageConfig,
  WEIXIN_CONTENT_IMAGE_LIMIT,
  WEIXIN_COVER_IMAGE_LIMIT,
} from "#shared/config";
import { prepareWeixinImage } from "./weixin-image.ts";

const signal = new AbortController().signal;
const config = resolveWeixinImageConfig();

test.each(["jpeg", "png"] as const)(
  "keeps small %s bytes and detects the actual MIME type",
  async (format) => {
    const bytes = await sharp({
      create: { width: 30, height: 20, channels: 3, background: "orange" },
    })
      .toFormat(format)
      .toBuffer();

    const output = await prepareWeixinImage(
      { bytes, filename: "photo.webp", mimeType: "application/octet-stream" },
      "content",
      config,
      signal,
    );

    expect(output.bytes).toBe(bytes);
    expect(output.mimeType).toBe(`image/${format}`);
    expect(output.filename).toBe(format === "jpeg" ? "photo.jpg" : "photo.png");
  },
);

test("converts transparent WebP to PNG and preserves its alpha channel", async () => {
  const bytes = await sharp({
    create: { width: 32, height: 20, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0.5 } },
  })
    .webp()
    .toBuffer();

  const output = await prepareWeixinImage(
    { bytes, filename: "transparent.webp", mimeType: "image/webp" },
    "content",
    config,
    signal,
  );

  expect(output).toMatchObject({ filename: "transparent.png", mimeType: "image/png" });
  expect(await sharp(output.bytes).metadata()).toMatchObject({
    format: "png",
    width: 32,
    height: 20,
    hasAlpha: true,
  });
});

test("keeps the displayed orientation when converting a camera image", async () => {
  const bytes = await sharp({
    create: { width: 80, height: 40, channels: 3, background: "orange" },
  })
    .withMetadata({ orientation: 6 })
    .webp()
    .toBuffer();

  const output = await prepareWeixinImage(
    { bytes, filename: "camera.webp", mimeType: "image/webp" },
    "cover",
    config,
    signal,
  );

  expect(await sharp(output.bytes).metadata()).toMatchObject({
    format: "jpeg",
    width: 40,
    height: 80,
  });
});

test("reduces JPEG quality before resizing and keeps the displayed aspect ratio when resizing", async () => {
  const width = 600;
  const height = 400;
  const bytes = await sharp(randomBytes(width * height * 3), {
    raw: { width, height, channels: 3 },
  })
    .jpeg({ quality: 100 })
    .toBuffer();
  const asset = { bytes, filename: "photo.jpg", mimeType: "image/jpeg" };
  const lowerQuality = await sharp(bytes).jpeg({ quality: 65, mozjpeg: true }).toBuffer();
  const contentTargetKb = Math.ceil(lowerQuality.byteLength / 1024);
  const qualityOnly = await prepareWeixinImage(
    asset,
    "content",
    resolveWeixinImageConfig({ contentTargetKb, quality: 85 }),
    signal,
  );
  expect(qualityOnly.bytes.byteLength).toBeLessThanOrEqual(contentTargetKb * 1024);
  expect(await sharp(qualityOnly.bytes).metadata()).toMatchObject({ width, height });

  const resized = await prepareWeixinImage(
    asset,
    "content",
    resolveWeixinImageConfig({ contentTargetKb: 15, quality: 75 }),
    signal,
  );
  const size = await sharp(resized.bytes).metadata();
  expect(resized.bytes.byteLength).toBeLessThanOrEqual(15 * 1024);
  expect(size.width).toBeLessThan(width);
  expect(Math.abs(size.width - size.height * (width / height))).toBeLessThanOrEqual(1);
});

test("compresses a cover larger than the 10 MiB limit to the 500 KiB default target", async () => {
  const width = 2_400;
  const height = 1_600;
  const bytes = await sharp(randomBytes(width * height * 3), {
    raw: { width, height, channels: 3 },
  })
    .png()
    .toBuffer();
  expect(bytes.byteLength).toBeGreaterThan(WEIXIN_COVER_IMAGE_LIMIT);

  const output = await prepareWeixinImage(
    { bytes, filename: "cover.png", mimeType: "image/png" },
    "cover",
    config,
    signal,
  );
  expect(output.bytes.byteLength).toBeLessThanOrEqual(500 * 1024);
  expect(output).toMatchObject({ filename: "cover.jpg", mimeType: "image/jpeg" });
}, 30_000);

test("handles a body image over 800 KiB even when it is already below 1 MiB", async () => {
  const width = 640;
  const height = 460;
  const bytes = await sharp(randomBytes(width * height * 3), {
    raw: { width, height, channels: 3 },
  })
    .png()
    .toBuffer();
  expect(bytes.byteLength).toBeGreaterThan(800 * 1024);
  expect(bytes.byteLength).toBeLessThan(WEIXIN_CONTENT_IMAGE_LIMIT);

  const output = await prepareWeixinImage(
    { bytes, filename: "body.png", mimeType: "image/png" },
    "content",
    config,
    signal,
  );
  expect(output.bytes.byteLength).toBeLessThanOrEqual(800 * 1024);
  expect(output.bytes).not.toBe(bytes);
});

test("rejects invalid input even when its declared MIME type is allowed", async () => {
  await expect(
    prepareWeixinImage(
      {
        bytes: new TextEncoder().encode("invalid"),
        filename: "broken.jpg",
        mimeType: "image/jpeg",
      },
      "content",
      config,
      signal,
    ),
  ).rejects.toThrow();
});
