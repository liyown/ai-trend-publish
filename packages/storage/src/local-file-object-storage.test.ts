import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vite-plus/test";
import { LocalFileObjectStorage } from "./local-file-object-storage.ts";

test("local object storage persists bytes and metadata idempotently", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "trendpublish-objects-"));
  try {
    const storage = new LocalFileObjectStorage(root);
    const input = {
      key: "assets/cover.jpg",
      body: new Uint8Array([4, 5, 6]),
      contentType: "image/jpeg",
      metadata: { checksum: "abc" },
    };
    await storage.put(input);
    await storage.put(input);

    expect([...(await storage.get(input.key))!.body]).toEqual([4, 5, 6]);
    expect(await storage.head(input.key)).toMatchObject({
      key: input.key,
      size: 3,
      contentType: "image/jpeg",
      metadata: { checksum: "abc" },
    });
    expect([...new Uint8Array(await readFile(path.join(root, input.key)))]).toEqual([4, 5, 6]);
    expect(await storage.delete(input.key)).toBe(true);
    expect(await storage.delete(input.key)).toBe(false);
    expect(await storage.get(input.key)).toBeNull();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
