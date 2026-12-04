import { describe, expect, test } from "vitest";
import { EXTENSION_PLATFORM_IDS, ExtensionPlatformId } from "@trendpublish/contracts";
import {
  getPlatformDriver,
  juejinDriver,
  PLATFORM_DRIVERS,
  PlatformDriverError,
  zhihuDriver,
  type PlatformDriver,
} from "./drivers/index.ts";
import { buildPlatformDnrRules, PLATFORM_DNR_SPECS } from "./lib/dnr.ts";
import { ServerClientError, TrendPublishServerClient } from "./lib/server-client.ts";
import {
  decryptJson,
  encryptJson,
  generateMasterKeyBase64,
  saveVaultSlotCookies,
  withIsolatedAccountSlot,
  type CookieStoreAdapter,
  type SerializedCookie,
  type VaultStorageAdapter,
} from "./lib/session-vault.ts";

function createMemoryVaultStorage(): VaultStorageAdapter {
  const store = new Map<string, unknown>();
  return {
    async get(key) {
      return store.get(key);
    },
    async set(key, value) {
      store.set(key, value);
    },
  };
}

function createMemoryCookieAdapter(initial: SerializedCookie[]): CookieStoreAdapter & {
  snapshot(): SerializedCookie[];
} {
  let cookies = [...initial];
  return {
    snapshot() {
      return [...cookies];
    },
    async getAll({ domain }) {
      return cookies.filter((c) => c.domain === domain || c.domain.endsWith(`.${domain}`));
    },
    async set(cookie) {
      cookies = cookies.filter(
        (c) => !(c.domain === cookie.domain && c.path === cookie.path && c.name === cookie.name),
      );
      cookies.push(cookie);
    },
    async remove(cookie) {
      cookies = cookies.filter(
        (c) => !(c.domain === cookie.domain && c.path === cookie.path && c.name === cookie.name),
      );
    },
  };
}

describe("TrendPublish Companion Extension", () => {
  test("builds isolated MV3 DNR rules for all supported platforms", () => {
    const rules = buildPlatformDnrRules("test-extension-id");
    expect(rules).toHaveLength(PLATFORM_DNR_SPECS.length);
    for (const rule of rules) {
      expect(rule.condition.initiatorDomains).toEqual(["test-extension-id"]);
      expect(rule.action.requestHeaders?.map((h) => h.header)).toEqual(["Origin", "Referer"]);
    }
  });

  test("registers all 20 extension platform drivers with cookieDomains", () => {
    const driverIds = PLATFORM_DRIVERS.map((driver) => driver.meta.id).sort();
    const expectedIds = [...EXTENSION_PLATFORM_IDS].sort();
    expect(driverIds).toEqual(expectedIds);
    expect(PLATFORM_DRIVERS).toHaveLength(20);
    for (const driver of PLATFORM_DRIVERS) {
      expect(driver.meta.cookieDomains.length).toBeGreaterThan(0);
    }
    expect(getPlatformDriver("juejin")?.meta.engine).toBe("web-api");
    expect(getPlatformDriver("bilibili")?.meta.engine).toBe("web-api");
    expect(getPlatformDriver("xiaohongshu")?.meta.highRiskMultiAccount).toBe(true);
    expect(getPlatformDriver("medium")?.meta.category).toBe("global");
  });

  test("Session Vault encrypts and decrypts cookie payloads with local AES-GCM-256", async () => {
    const key = generateMasterKeyBase64();
    const secretPayload = [{ name: "sessionid", value: "top-secret-cookie", domain: ".zhihu.com" }];
    const encrypted = await encryptJson(secretPayload, key);
    expect(encrypted.v).toBe(1);
    expect(encrypted.ct).not.toContain("top-secret-cookie");

    const decrypted = await decryptJson<typeof secretPayload>(encrypted, key);
    expect(decrypted).toEqual(secretPayload);

    const wrongKey = generateMasterKeyBase64();
    await expect(decryptJson(encrypted, wrongKey)).rejects.toThrow();
  });

  test("withIsolatedAccountSlot switches cookies transactionally, verifies platformUserId, and restores main session", async () => {
    const storage = createMemoryVaultStorage();
    const mainCookie: SerializedCookie = {
      name: "sid",
      value: "main-user-cookie",
      domain: ".zhihu.com",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "lax",
      hostOnly: false,
    };
    const slotCookie: SerializedCookie = {
      name: "sid",
      value: "matrix-user-cookie",
      domain: ".zhihu.com",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "lax",
      hostOnly: false,
    };
    const cookieAdapter = createMemoryCookieAdapter([mainCookie]);

    const savedSlot = await saveVaultSlotCookies({
      platform: ExtensionPlatformId.Zhihu,
      label: "矩阵号 B",
      session: {
        platform: ExtensionPlatformId.Zhihu,
        loggedIn: true,
        platformUserId: "uid-matrix-b",
        username: "矩阵号B",
        checkedAt: new Date().toISOString(),
      },
      cookies: [slotCookie],
      storage,
    });

    const mockDriver: PlatformDriver = {
      meta: zhihuDriver.meta,
      async checkSession() {
        const activeSid = cookieAdapter.snapshot().find((c) => c.name === "sid")?.value;
        if (activeSid === "matrix-user-cookie") {
          return {
            platform: ExtensionPlatformId.Zhihu,
            loggedIn: true,
            platformUserId: "uid-matrix-b",
            username: "矩阵号B",
            checkedAt: new Date().toISOString(),
          };
        }
        return {
          platform: ExtensionPlatformId.Zhihu,
          loggedIn: true,
          platformUserId: "uid-main",
          username: "主号",
          checkedAt: new Date().toISOString(),
        };
      },
      async publish() {
        throw new Error("unused");
      },
    };

    let observedSidDuringRun: string | undefined;
    const output = await withIsolatedAccountSlot({
      driver: mockDriver,
      targetAccount: {
        slotId: savedSlot.slotId,
        platformUserId: "uid-matrix-b",
        username: "矩阵号B",
      },
      cookieAdapter,
      vaultStorage: storage,
      async run(verifiedSession) {
        observedSidDuringRun = cookieAdapter.snapshot().find((c) => c.name === "sid")?.value;
        return verifiedSession.platformUserId;
      },
    });

    expect(observedSidDuringRun).toBe("matrix-user-cookie");
    expect(output).toBe("uid-matrix-b");
    // Primary browser session must be cleanly restored after isolated execution!
    expect(cookieAdapter.snapshot().map((c) => c.value)).toEqual(["main-user-cookie"]);

    // Anti-mismatch guard: if expected platformUserId differs, abort with ACCOUNT_MISMATCH and still restore main cookies!
    await expect(
      withIsolatedAccountSlot({
        driver: mockDriver,
        targetAccount: {
          slotId: savedSlot.slotId,
          platformUserId: "uid-someone-else",
        },
        cookieAdapter,
        vaultStorage: storage,
        async run() {
          throw new Error("should never execute when mismatched");
        },
      }),
    ).rejects.toMatchObject({ code: "ACCOUNT_MISMATCH" } satisfies Partial<PlatformDriverError>);
    expect(cookieAdapter.snapshot().map((c) => c.value)).toEqual(["main-user-cookie"]);
  });

  test("server client handles ping, deliveries, binary assets, and auth errors", async () => {
    const calls: string[] = [];
    const client = new TrendPublishServerClient({
      serverUrl: "http://127.0.0.1:3000/",
      pairingToken: "pair-secret-1234",
      fetcher: async (input, init) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        calls.push(`${init?.method ?? "GET"} ${url}`);
        expect((init?.headers as Record<string, string>)?.Authorization).toBe(
          "Bearer pair-secret-1234",
        );
        if (url.endsWith("/api/executors/ping")) {
          return new Response(
            JSON.stringify({
              ok: true,
              connectionId: "conn-ext-1",
              nodeName: "Mac Chrome",
              serverVersion: "4.0.0",
              pendingCount: 2,
              draftOnlyDefault: true,
              autoDispatchDefault: true,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url.includes("/assets/cover-1")) {
          return new Response(new Uint8Array([1, 2, 3, 4]), {
            status: 200,
            headers: { "Content-Type": "image/png" },
          });
        }
        return new Response(JSON.stringify({ error: "配对令牌无效" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        });
      },
    });

    const ping = await client.ping();
    expect(ping.nodeName).toBe("Mac Chrome");
    expect(ping.pendingCount).toBe(2);

    const asset = await client.fetchAsset("delivery_1", "cover-1");
    expect(asset.mimeType).toBe("image/png");
    expect([...asset.bytes]).toEqual([1, 2, 3, 4]);

    await expect(client.listDeliveries("pending")).rejects.toBeInstanceOf(ServerClientError);
    expect(calls).toHaveLength(3);
  });

  test("server client supports reverse capture polling, result submission, and one-click web clipping", async () => {
    const requests: Array<{ method: string; url: string }> = [];
    const client = new TrendPublishServerClient({
      serverUrl: "http://127.0.0.1:3000",
      pairingToken: "pair-secret-1234",
      fetcher: async (input, init) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const pathname = new URL(url).pathname;
        requests.push({ method: init?.method ?? "GET", url });
        if (pathname === "/api/executors/captures") {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: "cap_1",
                  connectionId: "conn_1",
                  url: "https://mp.weixin.qq.com/s/demo",
                  status: "pending",
                  createdAt: "2026-12-04T09:00:00Z",
                  expiresAt: "2026-12-04T09:00:30Z",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (pathname === "/api/executors/captures/cap_1/result") {
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (pathname === "/api/executors/clips") {
          return new Response(
            JSON.stringify({
              ok: true,
              knowledgeBaseId: "kb_clip_1",
              knowledgeBaseName: "浏览器剪藏",
              documentId: "doc_1",
              title: "剪藏文章",
            }),
            { status: 201, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response("{}", { status: 404 });
      },
    });

    const captures = await client.listPendingCaptures();
    expect(captures).toHaveLength(1);
    expect(captures[0]?.id).toBe("cap_1");

    await client.submitCaptureResult("cap_1", {
      status: "succeeded",
      result: {
        url: "https://mp.weixin.qq.com/s/demo",
        title: "Demo",
        content: "Body",
      },
    });

    const clip = await client.clipPage({
      url: "https://example.com/post",
      title: "剪藏文章",
      content: "正文",
    });
    expect(clip.knowledgeBaseName).toBe("浏览器剪藏");
    expect(requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual([
      "GET /api/executors/captures",
      "POST /api/executors/captures/cap_1/result",
      "POST /api/executors/clips",
    ]);
  });

  test("juejin driver uploads cover and creates markdown draft via web API", async () => {
    const fetcher: typeof fetch = async (input) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/user_api/v1/user/get")) {
        return new Response(
          JSON.stringify({ err_no: 0, data: { user_id: "u1", user_name: "Yaowen" } }),
          { status: 200 },
        );
      }
      if (url.includes("/image_api/v1/image/upload")) {
        return new Response(
          JSON.stringify({ err_no: 0, data: { main_url: "https://p1.juejin.cn/cover.png" } }),
          { status: 200 },
        );
      }
      if (url.includes("/article_draft/create")) {
        return new Response(JSON.stringify({ err_no: 0, data: { id: "739001" } }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const result = await juejinDriver.publish({
      deliveryId: "del_1",
      draftOnly: true,
      payload: {
        title: "AI Trend Report",
        digest: "Summary",
        format: "markdown",
        content: "# Hello\n\n![cover](asset://cover-1)",
        markdown: "# Hello\n\n![cover](asset://cover-1)",
        draftOnly: true,
        assets: [
          {
            id: "cover-1",
            role: "cover",
            mimeType: "image/png",
            filename: "cover-1.png",
            checksum: "abc",
          },
        ],
      },
      async loadAsset() {
        return {
          id: "cover-1",
          role: "cover",
          mimeType: "image/png",
          filename: "cover-1.png",
          checksum: "abc",
          bytes: new Uint8Array([1, 2, 3]),
        };
      },
      reportProgress() {},
      fetcher,
    });

    expect(result.externalId).toBe("739001");
    expect(result.url).toBe("https://juejin.cn/editor/drafts/739001");
    expect(result.stage).toBe("draft");
  });

  test("zhihu driver returns NOT_LOGGED_IN when browser session is missing", async () => {
    const fetcher: typeof fetch = async () => new Response("{}", { status: 401 });
    await expect(
      zhihuDriver.publish({
        deliveryId: "del_2",
        draftOnly: true,
        payload: {
          title: "Test",
          digest: "Digest",
          format: "html",
          content: "<p>Hello</p>",
          draftOnly: true,
          assets: [],
        },
        async loadAsset() {
          throw new Error("unused");
        },
        reportProgress() {},
        fetcher,
      }),
    ).rejects.toMatchObject({ code: "NOT_LOGGED_IN" } satisfies Partial<PlatformDriverError>);
  });
});
