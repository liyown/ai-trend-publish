import { GetObjectCommand, HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { expect, test } from "vite-plus/test";
import { S3ObjectStorage } from "./s3-object-storage.ts";

test("S3 object storage maps logical keys through its configured prefix", async () => {
  const commands: unknown[] = [];
  const client = {
    async send(command: unknown) {
      commands.push(command);
      if (command instanceof GetObjectCommand) {
        return {
          Body: { transformToByteArray: async () => new Uint8Array([7, 8]) },
          ContentLength: 2,
          ContentType: "image/png",
        };
      }
      if (command instanceof HeadObjectCommand) return { ContentLength: 2 };
      return { ETag: "etag-1" };
    },
  };
  const storage = new S3ObjectStorage({
    bucket: "bucket",
    region: "auto",
    prefix: "tenant/content",
    client,
  });

  await storage.put({
    key: "assets/a.png",
    body: new Uint8Array([7, 8]),
    contentType: "image/png",
  });
  const loaded = await storage.get("assets/a.png");

  expect(commands[0]).toBeInstanceOf(PutObjectCommand);
  expect((commands[0] as PutObjectCommand).input).toMatchObject({
    Bucket: "bucket",
    Key: "tenant/content/assets/a.png",
    ContentType: "image/png",
  });
  expect([...(loaded?.body ?? [])]).toEqual([7, 8]);
  expect(loaded?.key).toBe("assets/a.png");
});

test("S3 object storage treats 404 as a missing object", async () => {
  const storage = new S3ObjectStorage({
    bucket: "bucket",
    region: "auto",
    client: {
      async send() {
        throw { name: "NotFound", $metadata: { httpStatusCode: 404 } };
      },
    },
  });
  expect(await storage.get("assets/missing.jpg")).toBeNull();
  expect(await storage.head("assets/missing.jpg")).toBeNull();
});
