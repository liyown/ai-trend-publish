import { describe, expect, test } from "vitest";
import { fetchPublicImage, resolveRelayAssetInput } from "./asset.ts";

describe("relay asset SSRF and size protections", () => {
  test("rejects private, loopback, and cloud metadata URLs before calling fetch", async () => {
    let called = false;
    const fetchImpl = (async () => {
      called = true;
      return new Response("ok");
    }) as typeof fetch;

    for (const url of [
      "http://127.0.0.1:8080/health",
      "http://169.254.169.254/latest/meta-data/",
      "http://10.0.0.5/secret.png",
      "http://localhost/image.jpg",
      "file:///etc/passwd",
    ]) {
      await expect(fetchPublicImage(url, { fetchImpl })).rejects.toThrow();
    }
    expect(called).toBe(false);
  });

  test("blocks redirects that pivot to a private/internal address", async () => {
    const fetchImpl = (async (input: string | URL) => {
      expect(String(input)).toBe("https://cdn.example.org/cover.jpg");
      return new Response(null, {
        status: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data/" },
      });
    }) as typeof fetch;

    await expect(
      fetchPublicImage("https://cdn.example.org/cover.jpg", { fetchImpl }),
    ).rejects.toThrow("内网或保留地址");
  });

  test("rejects streamed image responses exceeding maxBytes", async () => {
    const chunk = new Uint8Array(600);
    const fetchImpl = (async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(chunk);
            controller.enqueue(chunk);
            controller.close();
          },
        }),
        { status: 200, headers: { "content-type": "image/png" } },
      )) as typeof fetch;

    await expect(
      fetchPublicImage("https://cdn.example.org/huge.png", { fetchImpl, maxBytes: 1024 }),
    ).rejects.toThrow("体积超出上限");
  });

  test("rejects oversized base64 payload", async () => {
    const oversized = Buffer.alloc(2048, 1).toString("base64");
    await expect(
      resolveRelayAssetInput({ imageBufferBase64: oversized }, { maxBytes: 1024 }),
    ).rejects.toThrow("体积超出上限");
  });
});
