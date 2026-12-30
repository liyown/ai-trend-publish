import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { readRelayCredential, writeRelayCredential } from "../../relay/credential.ts";
import { createHttpApp } from "../app.ts";
import { auth, buildTestDeps } from "../app-test-support.ts";

describe("BecomeOPC subscription HTTP routes", () => {
  let homeDir: string;
  let prevHome: string | undefined;

  beforeEach(() => {
    homeDir = mkdtempSync(path.join(tmpdir(), "tp-becomeopc-"));
    prevHome = process.env.TRENDPUBLISH_HOME;
    process.env.TRENDPUBLISH_HOME = homeDir;
  });

  afterEach(() => {
    if (prevHome === undefined) delete process.env.TRENDPUBLISH_HOME;
    else process.env.TRENDPUBLISH_HOME = prevHome;
    rmSync(homeDir, { recursive: true, force: true });
  });

  test("returns unconnected status and BecomeOPC subscribe/manage URLs without leaking secrets", async () => {
    const app = createHttpApp(buildTestDeps());
    const res = await app.request("http://127.0.0.1:53683/api/becomeopc/status", { headers: auth });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      connected: false,
      entitled: false,
      expired: false,
      canBrowserLogin: true,
      managedRelayUrl: "https://weixin.liuyaowen.cn",
      urls: {
        home: "https://becomeopc.com",
        subscribe: "https://becomeopc.com/trendpublish/zh#pricing",
        manage: "https://becomeopc.com/dashboard?product=trendpublish&lang=zh",
      },
    });
    expect(body).not.toHaveProperty("token");
    expect(body).not.toHaveProperty("refreshToken");
  });

  test("returns connected metadata and supports disconnecting", async () => {
    writeRelayCredential({
      token: "secret-jwt-value",
      refreshToken: "secret-refresh-value",
      expiresAt: "2099-01-01T00:00:00.000Z",
      product: "trendpublish",
      plan: "trendpublish-monthly",
      status: "active",
      periodEnd: "2099-02-01T00:00:00.000Z",
    });

    const app = createHttpApp(buildTestDeps());
    const statusRes = await app.request("http://127.0.0.1:53683/api/becomeopc/status", {
      headers: auth,
    });
    expect(statusRes.status).toBe(200);
    const text = await statusRes.text();
    expect(text).not.toContain("secret-jwt-value");
    expect(text).not.toContain("secret-refresh-value");
    expect(JSON.parse(text)).toMatchObject({
      connected: true,
      entitled: true,
      expired: false,
      plan: "trendpublish-monthly",
      status: "active",
    });

    const disconnectRes = await app.request("http://127.0.0.1:53683/api/becomeopc/connection", {
      method: "DELETE",
      headers: auth,
    });
    expect(disconnectRes.status).toBe(200);
    expect(await disconnectRes.json()).toMatchObject({
      ok: true,
      cleared: true,
      subscription: { connected: false, entitled: false },
    });
  });

  test("disconnect clears relayToken from managed relay connections", async () => {
    writeRelayCredential({
      token: "secret-jwt-value",
      expiresAt: "2099-01-01T00:00:00.000Z",
      product: "trendpublish",
      status: "active",
    });
    const saved: Array<Record<string, unknown>> = [];
    const managedConnection = {
      id: "relay-managed-1",
      connectorId: "weixin-relay",
      revision: 4,
      name: "公众号 Relay",
      enabled: true,
      settings: { relayUrl: "https://weixin.liuyaowen.cn" },
      metadata: {},
      credentialState: { relayToken: true, appId: true, appSecret: true },
    };
    const deps = buildTestDeps({
      connectionManager: {
        list: async () => [managedConnection],
        get: async () => managedConnection,
        save: async (input: Record<string, unknown>) => {
          saved.push(input);
          return {
            ...managedConnection,
            revision: 5,
            credentialState: { relayToken: false, appId: true, appSecret: true },
          };
        },
        remove: async () => undefined,
        definitions: () => [],
      } as never,
    });

    const res = await createHttpApp(deps).request(
      "http://127.0.0.1:53683/api/becomeopc/connection",
      {
        method: "DELETE",
        headers: auth,
      },
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      cleared: true,
      clearedConnections: 1,
      subscription: { connected: false, entitled: false },
    });
    expect(readRelayCredential()).toBeNull();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      id: "relay-managed-1",
      revision: 4,
      clearCredentials: ["relayToken"],
    });
  });

  test("starts browser OAuth on CLI loopback port and rejects non-CLI port", async () => {
    const app = createHttpApp(buildTestDeps());
    const rejected = await app.request("http://127.0.0.1:8000/api/becomeopc/oauth/start", {
      method: "POST",
      headers: auth,
    });
    expect(rejected.status).toBe(400);

    const started = await app.request("http://127.0.0.1:53683/api/becomeopc/oauth/start", {
      method: "POST",
      headers: auth,
    });
    expect(started.status).toBe(200);
    const { state, authorizeUrl } = (await started.json()) as {
      state: string;
      authorizeUrl: string;
    };
    expect(state).toBeTruthy();
    expect(authorizeUrl).toContain("https://becomeopc.com/auth/authorize");
    expect(authorizeUrl).toContain("redirect_uri=http%3A%2F%2F127.0.0.1%3A53683%2Fcallback");

    const poll = await app.request(
      `http://127.0.0.1:53683/api/becomeopc/oauth/status?state=${encodeURIComponent(state)}`,
      { headers: auth },
    );
    expect(poll.status).toBe(200);
    expect(await poll.json()).toEqual({ status: "pending" });
  });
});
