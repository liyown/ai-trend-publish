import { expect, test } from "vite-plus/test";
import {
  MemoryObjectStorage,
  assertObjectKey,
  objectStorageUri,
  parseObjectStorageUri,
} from "./object-storage.ts";

test("object keys and internal URIs reject path traversal", () => {
  expect(assertObjectKey("assets/abc.jpg")).toBe("assets/abc.jpg");
  expect(objectStorageUri("assets/abc.jpg")).toBe("object://assets/abc.jpg");
  expect(parseObjectStorageUri("object://assets/abc.jpg")).toBe("assets/abc.jpg");
  for (const key of ["../secret", "/absolute", "assets\\secret", "assets//secret", "."]) {
    expect(() => assertObjectKey(key)).toThrow();
  }
  expect(parseObjectStorageUri("object://assets/../secret")).toBeNull();
  expect(parseObjectStorageUri("object://assets/abc.jpg?token=secret")).toBeNull();
});

test("memory object storage owns byte copies", async () => {
  const storage = new MemoryObjectStorage();
  const body = new Uint8Array([1, 2, 3]);
  await storage.put({ key: "assets/a.bin", body, contentType: "application/octet-stream" });
  body[0] = 9;
  const loaded = await storage.get("assets/a.bin");
  expect([...loaded!.body]).toEqual([1, 2, 3]);
  loaded!.body[1] = 8;
  expect([...(await storage.get("assets/a.bin"))!.body]).toEqual([1, 2, 3]);
});
