import { createServer, type Server } from "node:http";
import { connect } from "node:net";
import type { Duplex } from "node:stream";
import { afterEach, beforeEach, expect, test } from "vitest";
import { fetchValidatedPublicUrl } from "./http.ts";
import { safePublicFetch } from "./safe-public-fetch.ts";
import { createPinnedLookup, resolvePublicHttpUrl, type HostLookup } from "./url-policy.ts";

const proxyEnvKeys = [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "NO_PROXY",
  "no_proxy",
];
let savedProxyEnv: Map<string, string | undefined>;

beforeEach(() => {
  savedProxyEnv = new Map(proxyEnvKeys.map((key) => [key, process.env[key]]));
  for (const key of proxyEnvKeys) delete process.env[key];
});

afterEach(() => {
  for (const [key, value] of savedProxyEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("resolvePublicHttpUrl resolves once and rejects private or reserved answers", async () => {
  let calls = 0;
  const resolved = await resolvePublicHttpUrl("https://public.example.com/a", async (hostname) => {
    calls += 1;
    expect(hostname).toBe("public.example.com");
    return ["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"];
  });
  expect(calls).toBe(1);
  expect(resolved.hostname).toBe("public.example.com");
  expect(resolved.addresses).toEqual(["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"]);

  await expect(
    resolvePublicHttpUrl("https://rebind.example.com/a", async () => ["93.184.216.34", "10.0.0.5"]),
  ).rejects.toMatchObject({ kind: "configuration" });
  await expect(resolvePublicHttpUrl("http://127.0.0.1/internal")).rejects.toMatchObject({
    kind: "configuration",
  });
  await expect(resolvePublicHttpUrl("ftp://example.com/file")).rejects.toMatchObject({
    kind: "configuration",
  });
});

test("createPinnedLookup only returns validated addresses and refuses other hosts", async () => {
  let dnsCalls = 0;
  const rebindingLookup: HostLookup = async () => {
    dnsCalls += 1;
    return dnsCalls === 1 ? ["93.184.216.34"] : ["127.0.0.1"];
  };
  const resolved = await resolvePublicHttpUrl("https://rebind.example.com/data", rebindingLookup);
  const pinned = createPinnedLookup(resolved.hostname, resolved.addresses);

  const single = await new Promise<{ address: string; family?: number }>((resolve, reject) => {
    pinned("REBIND.example.com.", { all: false, family: 0 }, (error, address, family) => {
      if (error) {
        reject(error);
        return;
      }
      resolve({ address: typeof address === "string" ? address : "", family });
    });
  });
  expect(single.address).toBe("93.184.216.34");
  expect(single.family).toBe(4);

  const all = await new Promise<Array<{ address: string; family: number }>>((resolve, reject) => {
    pinned("rebind.example.com", { all: true }, (error, addresses) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(Array.isArray(addresses) ? addresses : []);
    });
  });
  expect(all).toEqual([{ address: "93.184.216.34", family: 4 }]);
  expect(dnsCalls).toBe(1);

  const otherHostError = await new Promise<NodeJS.ErrnoException>((resolve) => {
    pinned("private.example.com", { all: false }, (error) => {
      resolve(error as NodeJS.ErrnoException);
    });
  });
  expect(otherHostError.code).toBe("ENOTFOUND");
});

test("fetchValidatedPublicUrl connects to the pinned address while preserving Host", async () => {
  const seen: string[] = [];
  const server = createServer((request, response) => {
    seen.push(`${request.method} ${request.url} host=${request.headers.host}`);
    response.setHeader("content-type", "text/plain");
    response.end("pinned-ok");
  });
  const port = await listen(server);
  try {
    const fetched = await fetchValidatedPublicUrl({
      url: new URL(`http://rebind.example.com:${port}/hello`),
      hostname: "rebind.example.com",
      addresses: ["127.0.0.1"],
    });
    try {
      expect(await fetched.response.text()).toBe("pinned-ok");
    } finally {
      await fetched.release();
    }
    expect(seen).toEqual([`GET /hello host=rebind.example.com:${port}`]);
  } finally {
    server.closeAllConnections?.();
    await close(server);
  }
});

test("rebinding DNS after validation cannot redirect the socket to a private address", async () => {
  const hits: string[] = [];
  const server = createServer((_request, response) => {
    hits.push("hit");
    response.end("private-secret");
  });
  const port = await listen(server);
  try {
    let dnsCalls = 0;
    const rebindingLookup: HostLookup = async () => {
      dnsCalls += 1;
      return dnsCalls === 1 ? ["93.184.216.34"] : ["127.0.0.1"];
    };
    const target = await resolvePublicHttpUrl(
      `http://rebind.example.com:${port}/secret`,
      rebindingLookup,
    );
    expect(target.addresses).toEqual(["93.184.216.34"]);
    expect(dnsCalls).toBe(1);

    let reachedLocalServer = false;
    try {
      // The validated public IP is pinned for the socket; the local server must never be hit.
      const fetched = await fetchValidatedPublicUrl(target, {
        signal: AbortSignal.timeout(250),
      });
      try {
        const body = await fetched.response.text();
        reachedLocalServer = body.includes("private-secret");
      } finally {
        await fetched.release();
      }
    } catch {
      // Connecting to the validated public address may fail or time out; that is expected.
    }
    expect(reachedLocalServer).toBe(false);
    expect(hits).toEqual([]);
    expect(dnsCalls).toBe(1);

    // A fresh validation sees the rebound private answer and rejects it.
    await expect(
      resolvePublicHttpUrl(`http://rebind.example.com:${port}/secret`, rebindingLookup),
    ).rejects.toMatchObject({ kind: "configuration" });
    expect(dnsCalls).toBe(2);
  } finally {
    server.closeAllConnections?.();
    await close(server);
  }
});

test("proxy mode validates DNS before proxying and routes requests through the HTTP proxy", async () => {
  await expect(
    safePublicFetch("https://rebind.example.com/data", {
      lookup: async () => ["127.0.0.1"],
    }),
  ).rejects.toMatchObject({ kind: "configuration" });

  const seenHosts: string[] = [];
  const target = createServer((request, response) => {
    seenHosts.push(String(request.headers.host));
    response.end("via-proxy");
  });
  const targetPort = await listen(target);
  const tunnels: string[] = [];
  const sockets = new Set<Duplex>();
  const proxy = createServer();
  proxy.on("connect", (request, clientSocket, head) => {
    tunnels.push(request.url ?? "");
    sockets.add(clientSocket);
    clientSocket.on("close", () => sockets.delete(clientSocket));
    const upstream = connect(targetPort, "127.0.0.1", () => {
      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    sockets.add(upstream);
    upstream.on("close", () => sockets.delete(upstream));
    upstream.on("error", () => clientSocket.destroy());
    clientSocket.on("error", () => upstream.destroy());
  });
  const proxyPort = await listen(proxy);
  process.env.HTTP_PROXY = `http://127.0.0.1:${proxyPort}`;
  try {
    const result = await safePublicFetch("http://public.example.com/asset", {
      lookup: async () => ["93.184.216.34"],
      timeoutMs: 5_000,
    });
    expect(new TextDecoder().decode(result.bytes)).toBe("via-proxy");
    expect(seenHosts).toEqual(["public.example.com"]);
    expect(tunnels).toEqual(["public.example.com:80"]);
  } finally {
    for (const socket of sockets) socket.destroy();
    proxy.closeAllConnections?.();
    target.closeAllConnections?.();
    await Promise.all([close(proxy), close(target)]);
  }
});

function listen(server: Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("test server did not bind a TCP port"));
        return;
      }
      resolve(address.port);
    });
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}
