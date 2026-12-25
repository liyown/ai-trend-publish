import { expect, test } from "vitest";
import type { ConnectorManager } from "#connectors";
import type { RelayCredential } from "./credential.ts";
import { refreshEntitlementCredential, syncRelayConnections } from "./entitlement-sync.ts";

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
