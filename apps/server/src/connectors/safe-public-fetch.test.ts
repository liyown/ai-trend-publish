import { expect, test } from "vitest";
import { ConnectorError } from "./errors.ts";
import { safePublicFetch } from "./safe-public-fetch.ts";

test("safePublicFetch rejects private literals and private DNS answers before fetching", async () => {
  const fetched: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    fetched.push(String(input));
    return new Response("ok");
  };
  await expect(safePublicFetch("http://127.0.0.1/internal", { fetcher })).rejects.toMatchObject({
    kind: "configuration",
  });
  await expect(
    safePublicFetch("https://rebind.example.com/data", {
      fetcher,
      lookup: async () => ["169.254.169.254"],
    }),
  ).rejects.toBeInstanceOf(ConnectorError);
  expect(fetched).toEqual([]);
});

test("safePublicFetch follows public redirects and validates every hop", async () => {
  const fetched: string[] = [];
  const fetcher: typeof fetch = async (input) => {
    const url = String(input);
    fetched.push(url);
    if (url === "https://cdn.example.com/start") {
      return new Response(null, {
        status: 302,
        headers: { location: "https://cdn2.example.com/final" },
      });
    }
    return new Response("payload", { headers: { "content-type": "image/png; charset=binary" } });
  };
  const result = await safePublicFetch("https://cdn.example.com/start", {
    fetcher,
    lookup: async () => ["93.184.216.34"],
  });
  expect(new TextDecoder().decode(result.bytes)).toBe("payload");
  expect(result.contentType).toBe("image/png");
  expect(result.finalUrl).toBe("https://cdn2.example.com/final");
  expect(fetched).toEqual(["https://cdn.example.com/start", "https://cdn2.example.com/final"]);

  const blockedFetched: string[] = [];
  await expect(
    safePublicFetch("https://cdn.example.com/start", {
      fetcher: async (input) => {
        blockedFetched.push(String(input));
        return new Response(null, {
          status: 302,
          headers: { location: "http://169.254.169.254/latest/meta-data/" },
        });
      },
      lookup: async () => ["93.184.216.34"],
    }),
  ).rejects.toBeInstanceOf(ConnectorError);
  expect(blockedFetched).toEqual(["https://cdn.example.com/start"]);
});

test("safePublicFetch enforces max bytes and timeouts", async () => {
  let cancelled = 0;
  await expect(
    safePublicFetch("https://cdn.example.com/huge", {
      lookup: async () => ["93.184.216.34"],
      maxBytes: 8,
      fetcher: async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new Uint8Array(6));
              controller.enqueue(new Uint8Array(6));
            },
            cancel() {
              cancelled += 1;
            },
          }),
          { status: 200 },
        ),
    }),
  ).rejects.toThrow(/大小上限/);
  expect(cancelled).toBe(1);

  await expect(
    safePublicFetch("https://cdn.example.com/slow", {
      lookup: async () => ["93.184.216.34"],
      timeoutMs: 20,
      fetcher: (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }),
    }),
  ).rejects.toThrow(/下载超时/);
});

test("safePublicFetch rejects non-public schemes and excessive redirects", async () => {
  await expect(safePublicFetch("ftp://example.com/file")).rejects.toBeInstanceOf(ConnectorError);
  await expect(
    safePublicFetch("https://cdn.example.com/loop", {
      lookup: async () => ["93.184.216.34"],
      maxRedirects: 2,
      fetcher: async (input) =>
        new Response(null, {
          status: 302,
          headers: { location: String(input) },
        }),
    }),
  ).rejects.toThrow(/重定向次数过多/);
});

test("safePublicFetch strips credentials on cross-origin redirects", async () => {
  const seen: Array<HeadersInit | undefined> = [];
  await safePublicFetch("https://cdn.example.com/start", {
    lookup: async () => ["93.184.216.34"],
    headers: { Authorization: "Bearer secret", "X-Other": "keep" },
    fetcher: async (input, init) => {
      seen.push(init?.headers);
      if (String(input).includes("cdn.example.com")) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://other.example.com/final" },
        });
      }
      return new Response("ok");
    },
  });
  expect(seen[0]).toMatchObject({ Authorization: "Bearer secret", "X-Other": "keep" });
  expect(seen[1]).toMatchObject({ "X-Other": "keep" });
  expect(seen[1]).not.toHaveProperty("Authorization");
});
