import { expect, test } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ConnectorManager } from "#connectors";
import { readRelayCredential, writeRelayCredential, type RelayCredential } from "./credential.ts";
import {
  disconnectRelayCredential,
  refreshEntitlementCredential,
  runEntitlementSync,
  syncRelayConnections,
} from "./entitlement-sync.ts";

const ISSUER = "https://becomeopc.com/auth";

function credential(overrides: Partial<RelayCredential> = {}): RelayCredential {
  return {
    token: "old-jwt",
    refreshToken: "ref",
    expiresAt: "2026-12-08T00:00:00.000Z",
    product: "trendpublish",
    ...overrides,
  };
}

test("keeps a fresh credential without refreshing", async () => {
  const now = Date.parse("2026-12-01T00:00:00.000Z");
  const failingFetch = (async () => {
    throw new Error("should not fetch while fresh");
  }) as typeof fetch;
  const result = await refreshEntitlementCredential(ISSUER, credential(), failingFetch, now);
  expect(result.token).toBe("old-jwt");
});

test("refreshes near expiry via the refresh-token grant", async () => {
  const now = Date.parse("2026-12-07T12:00:00.000Z");
  const fetchImpl = (async (input: string | URL) => {
    const url = String(input);
    if (url.endsWith("/token")) {
      return new Response(JSON.stringify({ access_token: "acc", refresh_token: "ref2" }), {
        headers: { "content-type": "application/json" },
      });
    }
    if (url.includes("/entitlement")) {
      return new Response(
        JSON.stringify({
          token: "new-jwt",
          expires_at: "2026-12-15T00:00:00.000Z",
          product: "trendpublish",
          plan: "trendpublish-monthly",
          status: "active",
          period_end: null,
          trial_end: null,
        }),
        { headers: { "content-type": "application/json" } },
      );
    }
    throw new Error(`unexpected url ${url}`);
  }) as typeof fetch;
  const result = await refreshEntitlementCredential(ISSUER, credential(), fetchImpl, now);
  expect(result.token).toBe("new-jwt");
  expect(result.refreshToken).toBe("ref2");
  expect(result.expiresAt).toBe("2026-12-15T00:00:00.000Z");
});

test("cannot refresh without a refresh token", async () => {
  const now = Date.parse("2026-12-07T12:00:00.000Z");
  const result = await refreshEntitlementCredential(
    ISSUER,
    credential({ refreshToken: undefined }),
    (async () => {
      throw new Error("should not fetch");
    }) as typeof fetch,
    now,
  );
  expect(result.token).toBe("old-jwt");
});

test("syncRelayConnections updates only managed weixin-relay connections and preserves overrides", async () => {
  const saved: Array<{
    id: string;
    revision?: number;
    credentials?: Record<string, unknown>;
    overrides?: Record<string, unknown>;
  }> = [];
  const connections = {
    list: async () => [
      {
        id: "c1",
        connectorId: "weixin-relay",
        revision: 3,
        name: "managed-relay",
        enabled: true,
        settings: { relayUrl: "https://weixin.liuyaowen.cn/" },
        overrides: { headers: { "X-Custom": "1" } },
        metadata: {},
      },
      {
        id: "c-self",
        connectorId: "weixin-relay",
        revision: 2,
        name: "self-hosted-relay",
        enabled: true,
        settings: { relayUrl: "https://my-relay.example.com" },
        metadata: {},
      },
      {
        id: "c2",
        connectorId: "openai-compatible",
        revision: 1,
        name: "chat",
        enabled: true,
        settings: {},
        metadata: {},
      },
    ],
    save: async (input: {
      id: string;
      revision?: number;
      credentials?: Record<string, unknown>;
      overrides?: Record<string, unknown>;
    }) => {
      saved.push(input);
      return input;
    },
  } as unknown as ConnectorManager;

  const count = await syncRelayConnections(connections, "new-jwt");
  expect(count).toBe(1);
  expect(saved[0]?.id).toBe("c1");
  expect(saved[0]?.credentials?.relayToken).toBe("new-jwt");
  expect(saved[0]?.overrides).toEqual({ headers: { "X-Custom": "1" } });
  expect(saved[0]?.revision).toBe(3);
});

test("disconnectRelayCredential clears relay.json and relayToken from managed relay connections", async () => {
  const home = mkdtempSync(path.join(tmpdir(), "tp-relay-disconnect-"));
  const previousHome = process.env.TRENDPUBLISH_HOME;
  process.env.TRENDPUBLISH_HOME = home;
  try {
    writeRelayCredential({
      ...credential(),
      expiresAt: "2099-01-01T00:00:00.000Z",
    });
    const saved: Array<Record<string, unknown>> = [];
    const connections = {
      list: async () => [
        {
          id: "c1",
          connectorId: "weixin-relay",
          revision: 3,
          name: "managed-relay",
          enabled: true,
          settings: { relayUrl: "https://weixin.liuyaowen.cn/" },
          overrides: { headers: { "X-Custom": "1" } },
          metadata: {},
        },
        {
          id: "c-self",
          connectorId: "weixin-relay",
          revision: 2,
          name: "self-hosted-relay",
          enabled: true,
          settings: { relayUrl: "https://my-relay.example.com" },
          metadata: {},
        },
        {
          id: "c2",
          connectorId: "openai-compatible",
          revision: 1,
          name: "chat",
          enabled: true,
          settings: {},
          metadata: {},
        },
      ],
      save: async (input: Record<string, unknown>) => {
        saved.push(input);
        return input;
      },
    } as unknown as ConnectorManager;

    const result = await disconnectRelayCredential(connections);
    expect(result).toEqual({ cleared: true, clearedConnections: 1 });
    expect(readRelayCredential()).toBeNull();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      id: "c1",
      revision: 3,
      clearCredentials: ["relayToken"],
    });
    expect(saved[0]?.credentials).toBeUndefined();
  } finally {
    if (previousHome === undefined) delete process.env.TRENDPUBLISH_HOME;
    else process.env.TRENDPUBLISH_HOME = previousHome;
    rmSync(home, { recursive: true, force: true });
  }
});

test("an in-flight entitlement sync cannot resurrect a credential cleared during refresh", async () => {
  const home = mkdtempSync(path.join(tmpdir(), "tp-relay-inflight-"));
  const previousHome = process.env.TRENDPUBLISH_HOME;
  process.env.TRENDPUBLISH_HOME = home;
  try {
    writeRelayCredential(credential({ expiresAt: "2020-01-01T00:00:00.000Z" }));
    let releaseFetch!: () => void;
    const fetchGate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    let markFetchStarted!: () => void;
    const fetchStarted = new Promise<void>((resolve) => {
      markFetchStarted = resolve;
    });
    const fetchImpl = (async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith("/token")) {
        markFetchStarted();
        await fetchGate;
        return new Response(JSON.stringify({ access_token: "acc", refresh_token: "ref2" }), {
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/entitlement")) {
        return new Response(
          JSON.stringify({
            token: "resurrected-jwt",
            expires_at: "2026-12-15T00:00:00.000Z",
            product: "trendpublish",
            plan: "trendpublish-monthly",
            status: "active",
            period_end: null,
            trial_end: null,
          }),
          { headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`unexpected url ${url}`);
    }) as typeof fetch;

    const saved: Array<Record<string, unknown>> = [];
    const connections = {
      list: async () => [
        {
          id: "c1",
          connectorId: "weixin-relay",
          revision: 1,
          name: "managed-relay",
          enabled: true,
          settings: { relayUrl: "https://weixin.liuyaowen.cn" },
          metadata: {},
        },
      ],
      save: async (input: Record<string, unknown>) => {
        saved.push(input);
        return input;
      },
    } as unknown as ConnectorManager;

    const syncPromise = runEntitlementSync({
      issuer: ISSUER,
      connections,
      fetchImpl,
      nowMs: Date.parse("2026-12-07T12:00:00.000Z"),
      forceRefresh: true,
    });
    await fetchStarted;
    const disconnectPromise = disconnectRelayCredential(connections);
    releaseFetch();
    const syncResult = await syncPromise;
    const disconnectResult = await disconnectPromise;

    expect(syncResult).toBeNull();
    expect(readRelayCredential()).toBeNull();
    // Only the disconnect clear write happens; the aborted sync never pushes a token back.
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ id: "c1", clearCredentials: ["relayToken"] });
    expect(saved[0]?.credentials).toBeUndefined();
    expect(disconnectResult).toEqual({ cleared: true, clearedConnections: 1 });
  } finally {
    if (previousHome === undefined) delete process.env.TRENDPUBLISH_HOME;
    else process.env.TRENDPUBLISH_HOME = previousHome;
    rmSync(home, { recursive: true, force: true });
  }
});
