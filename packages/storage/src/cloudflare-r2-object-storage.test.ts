import { expect, test } from "vite-plus/test";
import {
  CloudflareR2ObjectStorage,
  type CloudflareR2Bucket,
  type CloudflareR2ObjectBody,
} from "./cloudflare-r2-object-storage.ts";

test("Cloudflare R2 object storage maps put, get, head and delete", async () => {
  const entries = new Map<string, CloudflareR2ObjectBody>();
  const bucket: CloudflareR2Bucket = {
    async put(key, value, options) {
      const body = new Uint8Array(value);
      const object: CloudflareR2ObjectBody = {
        key,
        size: body.byteLength,
        etag: "r2-etag",
        httpMetadata: options?.httpMetadata,
        customMetadata: options?.customMetadata,
        async arrayBuffer() {
          return body.slice().buffer;
        },
      };
      entries.set(key, object);
      return object;
    },
    get: async (key) => entries.get(key) ?? null,
    head: async (key) => entries.get(key) ?? null,
    async delete(key) {
      entries.delete(key);
    },
  };
  const storage = new CloudflareR2ObjectStorage({ bucket, prefix: "objects" });
  await storage.put({
    key: "assets/a.jpg",
    body: new Uint8Array([1, 3, 5]),
    contentType: "image/jpeg",
    metadata: { checksum: "135" },
  });

  expect(entries.has("objects/assets/a.jpg")).toBe(true);
  expect(await storage.head("assets/a.jpg")).toMatchObject({
    key: "assets/a.jpg",
    size: 3,
    contentType: "image/jpeg",
    metadata: { checksum: "135" },
  });
  expect([...(await storage.get("assets/a.jpg"))!.body]).toEqual([1, 3, 5]);
  expect(await storage.delete("assets/a.jpg")).toBe(true);
  expect(await storage.get("assets/a.jpg")).toBeNull();
});
