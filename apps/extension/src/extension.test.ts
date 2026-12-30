import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { EXTENSION_PLATFORM_IDS, ExtensionPlatformId } from "@trendpublish/contracts";
import extensionPkg from "../package.json" with { type: "json" };
import wxtConfig from "../wxt.config.ts";
import {
  getPlatformDriver,
  juejinDriver,
  PLATFORM_DRIVERS,
  PlatformDriverError,
  zhihuDriver,
  type PlatformDriver,
} from "./drivers/index.ts";
import { buildPlatformDnrRules, PLATFORM_DNR_SPECS } from "./lib/dnr.ts";
import { checkPlatformsWithCookiePreScreen } from "./lib/login-manager.ts";
import {
  ensureActiveTabOriginPermission,
  ensureOriginPermissionForUrl,
  getExtensionVersion,
  toOriginPattern,
} from "./lib/permissions.ts";
import {
  exchangePairingTicket,
  parsePairingExchangeResponse,
  ServerClientError,
  TrendPublishServerClient,
} from "./lib/server-client.ts";
import { parseQuickPairCode } from "./components/settings-panel.tsx";
import {
  buildCookieUrl,
  decryptJson,
  encryptJson,
  generateMasterKeyBase64,
  getVaultSlot,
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

  test("Session Vault encrypts with a non-extractable CryptoKey", async () => {
    const key = (await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ])) as CryptoKey;
    expect(key.extractable).toBe(false);
    const payload = await encryptJson([{ name: "sid", value: "secret" }], key);
    expect(payload.ct).not.toContain("secret");
    await expect(decryptJson<typeof payload>(payload, key)).resolves.toEqual([
      { name: "sid", value: "secret" },
    ]);
  });

  test("buildCookieUrl uses https:// for non-Secure cookies and aliases WeChat parent domains to match host_permissions", () => {
    expect(buildCookieUrl({ domain: ".baidu.com", path: "/", secure: false })).toBe(
      "https://baidu.com/",
    );
    expect(buildCookieUrl({ domain: ".zhihu.com", path: "/api", secure: false })).toBe(
      "https://zhihu.com/api",
    );
    expect(buildCookieUrl({ domain: ".weixin.qq.com", path: "/", secure: true })).toBe(
      "https://mp.weixin.qq.com/",
    );
    expect(buildCookieUrl({ domain: ".qq.com", path: "/", secure: false })).toBe(
      "https://mp.weixin.qq.com/",
    );
    expect(
      buildCookieUrl({ domain: "weixin.qq.com", path: "/", secure: true, hostOnly: true }),
    ).toBe("https://weixin.qq.com/");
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

    // An editor login failure after the slot switch must not replace the encrypted slot.
    const slotBeforeExpiry = await getVaultSlot(savedSlot.slotId, storage);
    await expect(
      withIsolatedAccountSlot({
        driver: mockDriver,
        targetAccount: { slotId: savedSlot.slotId },
        cookieAdapter,
        vaultStorage: storage,
        async run() {
          await cookieAdapter.set({ ...slotCookie, value: "unexpected-account-cookie" });
          throw new PlatformDriverError("NOT_LOGGED_IN", "Please sign in again");
        },
      }),
    ).rejects.toMatchObject({ code: "NOT_LOGGED_IN" });
    expect(cookieAdapter.snapshot().map((c) => c.value)).toEqual(["main-user-cookie"]);
    expect(await getVaultSlot(savedSlot.slotId, storage)).toMatchObject({
      status: "expired",
      encryptedCookies: slotBeforeExpiry?.encryptedCookies,
    });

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

  test("manifest declares activeTab, deduplicated host_permissions, and synced package version", async () => {
    const manifest = await (typeof wxtConfig.manifest === "function"
      ? wxtConfig.manifest({
          browser: "chrome",
          manifestVersion: 3,
          mode: "production",
          command: "build",
        })
      : wxtConfig.manifest);
    expect(extensionPkg.version).toBe("1.2.1");
    expect(manifest?.default_locale).toBe("en");
    expect(manifest?.name).toBe("__MSG_extName__");
    expect(manifest?.description).toBe("__MSG_extDescription__");
    expect(wxtConfig.publicDir).toBe("src/public");
    const publicDirAbs = path.resolve(import.meta.dirname, "..", wxtConfig.publicDir ?? "public");
    for (const iconPath of Object.values(manifest?.icons ?? {})) {
      expect(existsSync(path.join(publicDirAbs, String(iconPath)))).toBe(true);
    }
    expect(manifest?.permissions).toContain("activeTab");
    const hostPermissions = manifest?.host_permissions ?? [];
    expect(new Set(hostPermissions).size).toBe(hostPermissions.length);
    // Redundant apex/subdomain duplicates covered by *.domain patterns must stay removed.
    expect(hostPermissions).not.toContain("https://baijiahao.baidu.com/*");
    expect(hostPermissions).not.toContain("https://mp.sohu.com/*");
    expect(hostPermissions).not.toContain("https://segmentfault.com/*");
    expect(hostPermissions).not.toContain("https://xueqiu.com/*");
    expect(hostPermissions).not.toContain("https://medium.com/*");
    expect(hostPermissions).toContain("https://*.baidu.com/*");
    expect(hostPermissions).toContain("https://*.x.com/*");
    expect(hostPermissions).toContain("https://*.twitter.com/*");
    expect(hostPermissions).toContain("https://*.zsxq.com/*");
    expect(hostPermissions).toContain("https://*.xhslink.com/*");
    expect(manifest?.optional_host_permissions).toEqual(["https://*/*", "http://*/*"]);
  });

  test("permission helpers format origin patterns and request dynamic clip permissions cleanly", async () => {
    expect(toOriginPattern("https://example.com/posts/1?a=2")).toBe("https://example.com/*");
    // Chromium match patterns forbid port numbers; ports must be stripped.
    expect(toOriginPattern("https://my-server.example.com:53683/dashboard")).toBe(
      "https://my-server.example.com/*",
    );
    expect(toOriginPattern("http://127.0.0.1:53698/article.html")).toBe("http://127.0.0.1/*");
    expect(toOriginPattern("chrome://extensions")).toBeNull();
    expect(getExtensionVersion("1.2.1")).toBe("1.2.1");

    // Falls back to lastFocusedWindow when currentWindow only contains a chrome-extension:// tab.
    const fallbackResult = await ensureActiveTabOriginPermission(
      {
        async query(queryInfo) {
          if (queryInfo.currentWindow) {
            return [{ url: "chrome-extension://abc/sidepanel.html" } as chrome.tabs.Tab];
          }
          return [{ url: "https://docs.example.com:8443/guide" } as chrome.tabs.Tab];
        },
      },
      {
        async contains() {
          return true;
        },
        async request() {
          return true;
        },
      },
    );
    expect(fallbackResult).toEqual({
      ok: true,
      originPattern: "https://docs.example.com/*",
    });

    let requestedOrigins: string[] = [];
    const grantedResult = await ensureOriginPermissionForUrl("https://news.ycombinator.com/item", {
      async contains() {
        return false;
      },
      async request(perms) {
        requestedOrigins = perms.origins ?? [];
        return true;
      },
    });
    expect(grantedResult).toEqual({
      ok: true,
      originPattern: "https://news.ycombinator.com/*",
    });
    expect(requestedOrigins).toEqual(["https://news.ycombinator.com/*"]);

    const deniedResult = await ensureActiveTabOriginPermission(
      {
        async query() {
          return [{ url: "https://sub.example.org/article" } as chrome.tabs.Tab];
        },
      },
      {
        async contains() {
          return false;
        },
        async request() {
          return false;
        },
      },
    );
    expect(deniedResult.ok).toBe(false);
    expect(deniedResult.error).toContain("未授予当前网页访问权限");

    const invalidTabResult = await ensureActiveTabOriginPermission(
      {
        async query() {
          return [{ url: "chrome://settings" } as chrome.tabs.Tab];
        },
      },
      {
        async contains() {
          return true;
        },
        async request() {
          return true;
        },
      },
    );
    expect(invalidTabResult.ok).toBe(false);
  });

  test("Cookie pre-screen skips network session probes for platforms with zero local cookies", async () => {
    const probed: string[] = [];
    const fakeDrivers: PlatformDriver[] = [
      {
        meta: zhihuDriver.meta,
        async checkSession() {
          probed.push("zhihu");
          return {
            platform: ExtensionPlatformId.Zhihu,
            loggedIn: true,
            platformUserId: "u1",
            username: "知乎作者",
            checkedAt: new Date().toISOString(),
          };
        },
        async publish() {
          throw new Error("unused");
        },
      },
      {
        meta: juejinDriver.meta,
        async checkSession() {
          probed.push("juejin");
          return {
            platform: ExtensionPlatformId.Juejin,
            loggedIn: false,
            checkedAt: new Date().toISOString(),
          };
        },
        async publish() {
          throw new Error("unused");
        },
      },
    ];

    const sessions = await checkPlatformsWithCookiePreScreen(fakeDrivers, {
      cookiesApi: {
        async getAll({ domain }) {
          if (domain?.includes("zhihu")) {
            return [{ name: "z_c0", value: "token" } as chrome.cookies.Cookie];
          }
          return [];
        },
      },
    });

    expect(probed).toEqual(["zhihu"]);
    expect(sessions[0]?.loggedIn).toBe(true);
    expect(sessions[1]?.loggedIn).toBe(false);
  });

  test("exchangePairingTicket, autoBindAccounts, and parseQuickPairCode handle 1-click pairing", async () => {
    expect(parseQuickPairCode("https://tp.example.com/|tp_pair_12345678")).toEqual({
      serverUrl: "https://tp.example.com",
      ticket: "tp_pair_12345678",
    });
    expect(parseQuickPairCode("invalid-code")).toBeNull();

    const exchanged = await exchangePairingTicket(
      "http://127.0.0.1:53683",
      "tp_pair_abcdef12",
      async (input, init) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        expect(url).toBe("http://127.0.0.1:53683/api/executors/pair/exchange");
        expect(init?.method).toBe("POST");
        return new Response(
          JSON.stringify({
            ok: true,
            connectionId: "conn-1",
            nodeName: "Ego Browser",
            pairingToken: "tp_ext_secret_token",
            serverVersion: "4.0.0",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    );
    expect(exchanged.pairingToken).toBe("tp_ext_secret_token");

    expect(() => parsePairingExchangeResponse(null)).toThrow(ServerClientError);
    expect(() =>
      parsePairingExchangeResponse({
        ok: true,
        connectionId: "conn-1",
        nodeName: "Node",
        pairingToken: "",
        serverVersion: "4.0.0",
      }),
    ).toThrow(ServerClientError);
    expect(() =>
      parsePairingExchangeResponse({
        ok: true,
        connectionId: "conn-1",
        nodeName: "Node",
        pairingToken: "tp_ext_token",
      }),
    ).toThrow(ServerClientError);
    expect(() =>
      parsePairingExchangeResponse({
        ok: false,
        connectionId: "conn-1",
        nodeName: "Node",
        pairingToken: "tp_ext_token",
        serverVersion: "4.0.0",
      }),
    ).toThrow(ServerClientError);

    const client = new TrendPublishServerClient({
      serverUrl: "http://127.0.0.1:53683",
      pairingToken: exchanged.pairingToken,
      fetcher: async (input) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        expect(url).toBe("http://127.0.0.1:53683/api/executors/auto-bind");
        return new Response(
          JSON.stringify({
            ok: true,
            created: [
              {
                id: "account-1",
                name: "知乎 · 作者",
                channel: ExtensionPlatformId.Zhihu,
                slotId: "slot-1",
              },
            ],
            skipped: 0,
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      },
    });
    const bound = await client.autoBindAccounts([
      {
        slotId: "slot-1",
        platform: ExtensionPlatformId.Zhihu,
        platformUserId: "u-1",
        username: "作者",
      },
    ]);
    expect(bound.created).toHaveLength(1);
  });

  test("TrendPublishServerClient never binds default globalThis.fetch to the client instance (MV3 SW safe)", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = function (this: unknown) {
      if (this !== globalThis) {
        throw new TypeError("Failed to execute 'fetch' on 'WorkerGlobalScope': Illegal invocation");
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            ok: true,
            connectionId: "c1",
            nodeName: "SW Node",
            serverVersion: "4.0.0",
            pendingCount: 0,
            draftOnlyDefault: true,
            autoDispatchDefault: true,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    } as typeof fetch;
    try {
      const client = new TrendPublishServerClient({
        serverUrl: "http://127.0.0.1:53683",
        pairingToken: "tp_ext_token",
      });
      const ping = await client.ping();
      expect(ping.nodeName).toBe("SW Node");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
