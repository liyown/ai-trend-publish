import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { expect, test } from "vitest";
import {
  DEFAULT_IMAGE_DELIVERY_SPEC,
  prepareImageForDelivery,
  type ImageDeliverySpec,
} from "./image-delivery.ts";
import { WEIXIN_CONTENT_IMAGE_SPEC, WEIXIN_COVER_IMAGE_SPEC } from "./channels/weixin.ts";

const signal = new AbortController().signal;

test.each(["jpeg", "png"] as const)(
  "passes through valid small %s bytes zero-copy and normalizes MIME/extension",
  async (format) => {
    const bytes = await sharp({
      create: { width: 30, height: 20, channels: 3, background: "orange" },
    })
      .toFormat(format)
      .toBuffer();

    const output = await prepareImageForDelivery(
      { bytes, filename: "photo.webp", mimeType: "application/octet-stream" },
      WEIXIN_CONTENT_IMAGE_SPEC,
      signal,
    );

    expect(output.transformed).toBe(false);
    expect(output.asset.bytes).toBe(bytes);
    expect(output.asset.mimeType).toBe(`image/${format}`);
    expect(output.asset.filename).toBe(format === "jpeg" ? "photo.jpg" : "photo.png");
  },
);

test("converts opaque 4-channel RGBA PNGs to JPEG instead of 256-color palette PNG", async () => {
  const width = 900;
  const height = 600;
  const rgba = Buffer.alloc(width * height * 4);
  const rgbNoise = randomBytes(width * height * 3);
  for (let i = 0; i < width * height; i += 1) {
    rgba[i * 4] = rgbNoise[i * 3]!;
    rgba[i * 4 + 1] = rgbNoise[i * 3 + 1]!;
    rgba[i * 4 + 2] = rgbNoise[i * 3 + 2]!;
    rgba[i * 4 + 3] = 255; // completely opaque alpha channel
  }
  const opaqueRgbaPng = await sharp(rgba, { raw: { width, height, channels: 4 } })
    .png()
    .toBuffer();
  expect(opaqueRgbaPng.byteLength).toBeGreaterThan(800 * 1024);

  const bodyResult = await prepareImageForDelivery(
    { bytes: opaqueRgbaPng, filename: "ai-shot.png", mimeType: "image/png" },
    WEIXIN_CONTENT_IMAGE_SPEC,
    signal,
  );
  expect(bodyResult.transformed).toBe(true);
  expect(bodyResult.asset.mimeType).toBe("image/jpeg");
  expect(bodyResult.asset.filename).toBe("ai-shot.jpg");
  expect(bodyResult.uploadBytes).toBeLessThanOrEqual(800 * 1024);

  const coverResult = await prepareImageForDelivery(
    { bytes: opaqueRgbaPng, filename: "ai-cover.png", mimeType: "image/png" },
    WEIXIN_COVER_IMAGE_SPEC,
    signal,
  );
  expect(coverResult.transformed).toBe(true);
  expect(coverResult.asset.mimeType).toBe("image/jpeg");
  expect(coverResult.uploadBytes).toBeLessThanOrEqual(500 * 1024);
});

test("preserves real alpha on content images while flattening transparent covers to JPEG", async () => {
  const bytes = await sharp({
    create: { width: 32, height: 20, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0.5 } },
  })
    .webp()
    .toBuffer();

  const content = await prepareImageForDelivery(
    { bytes, filename: "transparent.webp", mimeType: "image/webp" },
    WEIXIN_CONTENT_IMAGE_SPEC,
    signal,
  );
  expect(content.asset).toMatchObject({ filename: "transparent.png", mimeType: "image/png" });
  expect(await sharp(content.asset.bytes).metadata()).toMatchObject({
    format: "png",
    width: 32,
    height: 20,
    hasAlpha: true,
  });

  const cover = await prepareImageForDelivery(
    { bytes, filename: "transparent.webp", mimeType: "image/webp" },
    WEIXIN_COVER_IMAGE_SPEC,
    signal,
  );
  expect(cover.asset).toMatchObject({ filename: "transparent.jpg", mimeType: "image/jpeg" });
  expect(await sharp(cover.asset.bytes).metadata()).toMatchObject({
    format: "jpeg",
    width: 32,
    height: 20,
    hasAlpha: false,
  });
});

test("keeps GIF intact when allowed and converts GIF to static output when disallowed", async () => {
  const gifBytes = await sharp({
    create: { width: 24, height: 24, channels: 3, background: "teal" },
  })
    .gif()
    .toBuffer();

  const passthrough = await prepareImageForDelivery(
    { bytes: gifBytes, filename: "anim.gif", mimeType: "image/gif" },
    DEFAULT_IMAGE_DELIVERY_SPEC,
    signal,
  );
  expect(passthrough.transformed).toBe(false);
  expect(passthrough.asset.bytes).toBe(gifBytes);
  expect(passthrough.asset.mimeType).toBe("image/gif");

  const weixin = await prepareImageForDelivery(
    { bytes: gifBytes, filename: "anim.gif", mimeType: "image/gif" },
    WEIXIN_CONTENT_IMAGE_SPEC,
    signal,
  );
  expect(weixin.transformed).toBe(true);
  expect(weixin.asset.mimeType).toBe("image/jpeg");
  expect(weixin.asset.filename).toBe("anim.jpg");
});

test("keeps displayed EXIF orientation when converting a camera image", async () => {
  const bytes = await sharp({
    create: { width: 80, height: 40, channels: 3, background: "orange" },
  })
    .withMetadata({ orientation: 6 })
    .webp()
    .toBuffer();

  const output = await prepareImageForDelivery(
    { bytes, filename: "camera.webp", mimeType: "image/webp" },
    WEIXIN_COVER_IMAGE_SPEC,
    signal,
  );

  expect(await sharp(output.asset.bytes).metadata()).toMatchObject({
    format: "jpeg",
    width: 40,
    height: 80,
  });
});

test("uses monotonic quality search before resizing and preserves aspect ratio when resizing", async () => {
  const width = 600;
  const height = 400;
  const bytes = await sharp(randomBytes(width * height * 3), {
    raw: { width, height, channels: 3 },
  })
    .jpeg({ quality: 100 })
    .toBuffer();
  const asset = { bytes, filename: "photo.jpg", mimeType: "image/jpeg" };
  const lowerQuality = await sharp(bytes).jpeg({ quality: 65, mozjpeg: true }).toBuffer();

  const qualityOnlySpec: ImageDeliverySpec = {
    maxBytes: 1024 * 1024,
    targetBytes: lowerQuality.byteLength + 1024,
    allowedFormats: ["jpeg"],
    allowTransparency: false,
    minDimension: 120,
  };
  const qualityOnly = await prepareImageForDelivery(asset, qualityOnlySpec, signal);
  expect(qualityOnly.uploadBytes).toBeLessThanOrEqual(qualityOnlySpec.targetBytes!);
  expect(await sharp(qualityOnly.asset.bytes).metadata()).toMatchObject({ width, height });

  const resizeSpec: ImageDeliverySpec = {
    maxBytes: 25 * 1024,
    allowedFormats: ["jpeg"],
    allowTransparency: false,
    minDimension: 120,
  };
  const resized = await prepareImageForDelivery(asset, resizeSpec, signal);
  const size = await sharp(resized.asset.bytes).metadata();
  expect(resized.uploadBytes).toBeLessThanOrEqual(25 * 1024);
  expect(size.width).toBeLessThan(width);
  expect(Math.abs(size.width - size.height * (width / height))).toBeLessThanOrEqual(1);
});

test("compresses a cover larger than 10 MiB to the 500 KiB WeChat target", async () => {
  const width = 2_400;
  const height = 1_600;
  const bytes = await sharp(randomBytes(width * height * 3), {
    raw: { width, height, channels: 3 },
  })
    .png()
    .toBuffer();
  expect(bytes.byteLength).toBeGreaterThan(WEIXIN_COVER_IMAGE_SPEC.maxBytes);

  const output = await prepareImageForDelivery(
    { bytes, filename: "cover.png", mimeType: "image/png" },
    WEIXIN_COVER_IMAGE_SPEC,
    signal,
  );
  expect(output.uploadBytes).toBeLessThanOrEqual(500 * 1024);
  expect(output.asset).toMatchObject({ filename: "cover.jpg", mimeType: "image/jpeg" });
}, 30_000);

test("compresses a WeChat body image over 800 KiB even when already below 1 MiB", async () => {
  const width = 640;
  const height = 460;
  const bytes = await sharp(randomBytes(width * height * 3), {
    raw: { width, height, channels: 3 },
  })
    .png()
    .toBuffer();
  expect(bytes.byteLength).toBeGreaterThan(800 * 1024);
  expect(bytes.byteLength).toBeLessThan(WEIXIN_CONTENT_IMAGE_SPEC.maxBytes);

  const output = await prepareImageForDelivery(
    { bytes, filename: "body.png", mimeType: "image/png" },
    WEIXIN_CONTENT_IMAGE_SPEC,
    signal,
  );
  expect(output.uploadBytes).toBeLessThanOrEqual(800 * 1024);
  expect(output.transformed).toBe(true);
});

test("fails explicitly at minDimension floor instead of crushing images to 1x1", async () => {
  const width = 600;
  const height = 400;
  const bytes = await sharp(randomBytes(width * height * 3), {
    raw: { width, height, channels: 3 },
  })
    .jpeg({ quality: 95 })
    .toBuffer();

  await expect(
    prepareImageForDelivery(
      { bytes, filename: "dense.jpg", mimeType: "image/jpeg" },
      {
        maxBytes: 1024, // impossible at 320px floor for random noise
        allowedFormats: ["jpeg"],
        allowTransparency: false,
        minDimension: 320,
      },
      signal,
    ),
  ).rejects.toThrow(/最小边长 320px/);
});

test("rejects corrupt bytes and normalizes empty filenames safely", async () => {
  await expect(
    prepareImageForDelivery(
      {
        bytes: new TextEncoder().encode("invalid"),
        filename: "broken.jpg",
        mimeType: "image/jpeg",
      },
      WEIXIN_CONTENT_IMAGE_SPEC,
      signal,
    ),
  ).rejects.toThrow();

  const validBytes = await sharp({
    create: { width: 16, height: 16, channels: 3, background: "blue" },
  })
    .jpeg()
    .toBuffer();
  const emptyName = await prepareImageForDelivery(
    { bytes: validBytes, filename: ".jpg", mimeType: "image/jpeg" },
    WEIXIN_CONTENT_IMAGE_SPEC,
    signal,
  );
  expect(emptyName.asset.filename).toBe("image.jpg");
});
