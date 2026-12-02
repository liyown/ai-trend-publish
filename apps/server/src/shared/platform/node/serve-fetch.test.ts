import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, test } from "vitest";
import { serveFetch } from "./serve-fetch.ts";

describe("serveFetch", () => {
  test("propagates client disconnect to request.signal and cancels SSE stream", async () => {
    let requestAborted = false;
    let streamCancelled = false;
    let resolveAborted!: () => void;
    const abortedPromise = new Promise<void>((resolve) => {
      resolveAborted = resolve;
    });

    const server = serveFetch({ port: 0, hostname: "127.0.0.1" }, (request) => {
      request.signal.addEventListener("abort", () => {
        requestAborted = true;
        resolveAborted();
      });
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("data: hello\n\n"));
        },
        cancel() {
          streamCancelled = true;
        },
      });
      return new Response(body, {
        headers: { "content-type": "text/event-stream" },
      });
    });

    await new Promise<void>((resolve) => {
      if (server.listening) resolve();
      else server.once("listening", () => resolve());
    });

    try {
      const { port } = server.address() as AddressInfo;
      await new Promise<void>((resolve, reject) => {
        const req = http.get(`http://127.0.0.1:${port}/stream`, (res) => {
          res.once("data", () => {
            req.destroy();
            resolve();
          });
        });
        req.on("error", () => undefined);
        req.on("close", () => resolve());
        setTimeout(() => reject(new Error("timeout waiting for SSE chunk")), 3000);
      });

      await Promise.race([
        abortedPromise,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("request.signal was not aborted")), 3000),
        ),
      ]);
      expect(requestAborted).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(streamCancelled).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
