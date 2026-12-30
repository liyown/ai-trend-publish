import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { resolveHtmlAssets, resolveMarkdownAssets } from "./asset-resolver.ts";
import { weiboDriver, weixinChannelsDriver, weixinWebDriver } from "./editor-platforms.ts";
import { runEditorPage, type EditorPageOptions } from "./editor-page.ts";
import type { DriverExecutionContext } from "./types.ts";

const weixin = "https://mp.weixin.qq.com";
const home = `${weixin}/cgi-bin/home?t=home/index&token=42`;
const login = `${weixin}/cgi-bin/loginpage?action=page`;

function htmlResponse(url: string, html = ""): Response {
  return { ok: true, url, text: async () => html } as Response;
}

function delivery(fetcher: typeof fetch, id = "delivery-weixin"): DriverExecutionContext {
  return {
    deliveryId: id,
    draftOnly: true,
    fetcher,
    payload: {
      title: "回归测试草稿",
      digest: "regression-draft",
      format: "html",
      content: "这是一篇草稿",
      html: "<p>这是一篇草稿</p>",
      assets: [],
      draftOnly: true,
    },
    loadAsset: vi.fn(),
    reportProgress: vi.fn(),
  };
}

type Command = Parameters<typeof runEditorPage>[1];
type Result = Awaited<ReturnType<typeof runEditorPage>>;
type Script = {
  target: chrome.scripting.InjectionTarget;
  args: [Parameters<typeof runEditorPage>[0], Command];
};

function browserFixture() {
  const state = {
    url: "about:blank",
    documentId: "first-document",
    stored: {} as Record<string, unknown>,
  };
  const navigate = (url: string) => ({ id: 42, url: (state.url = url), status: "complete" });
  const execute = vi.fn<(request: Script) => Promise<chrome.scripting.InjectionResult[]>>();
  const reply = (result: Result) => [{ frameId: 0, documentId: state.documentId, result }];
  const phases = () => execute.mock.calls.map(([request]) => request.args[1].phase);
  const checkpoints = () =>
    (state.stored["tp_editor_drafts_v1:weixin-web"] ?? {}) as Record<string, unknown>;
  const chrome = {
    tabs: {
      create: vi.fn(async ({ url }: { url: string }) => navigate(url)),
      update: vi.fn(async (_tabId: number, patch: { url?: string; active?: boolean }) =>
        patch.url ? navigate(patch.url) : { id: 42, url: state.url, status: "complete" },
      ),
      get: vi.fn(async () => ({ id: 42, url: state.url, status: "complete" })),
      remove: vi.fn(async () => {}),
      onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
      onRemoved: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    scripting: { executeScript: execute },
    storage: {
      local: {
        get: vi.fn(async (key: string) => ({ [key]: state.stored[key] })),
        set: vi.fn(async (next: Record<string, unknown>) => Object.assign(state.stored, next)),
        remove: vi.fn(async (key: string) => delete state.stored[key]),
      },
    },
  };
  vi.stubGlobal("chrome", chrome);
  return { state, execute, reply, phases, checkpoints, chrome };
}

describe("editor-inject browser delivery", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Keep WebCrypto's native worker queue from racing the virtual browser timers.
    vi.spyOn(crypto.subtle, "digest").mockImplementation(async (_algorithm, bytes) => {
      const data =
        bytes instanceof ArrayBuffer
          ? new Uint8Array(bytes)
          : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return Uint8Array.from(createHash("sha256").update(data).digest()).buffer;
    });
    vi.spyOn(console, "info").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  test("recovers a removed frame and an authenticated redirect, then waits for the new editor and images", async () => {
    const { state, execute, reply, chrome, phases, checkpoints } = browserFixture();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(htmlResponse(home, "user_name: 'account-a'"));
    let probes = 0;
    let checks = 0;
    execute.mockImplementation(async ({ target, args: [, command] }) => {
      switch (command.phase) {
        case "probe":
          probes += 1;
          if (probes === 1) {
            state.url = home;
            state.documentId = "redirected-document";
            throw new Error("Frame with ID 0 was removed.");
          }
          expect(target.frameIds).toEqual([0]);
          return reply({ status: probes === 2 ? "waiting" : "ready" });
        case "fill":
          expect(target.documentIds).toEqual(["redirected-document"]);
          expect(command.content.title).toBe("回归测试草稿");
          return reply({ status: "filled", imageCount: 1 });
        case "check":
          return reply({ status: ++checks === 1 ? "images" : "ready" });
        case "save":
          state.url += "&appmsgid=812";
          state.documentId = "saved-document";
          throw new Error("The document was unloaded.");
        case "verify":
          expect(target.frameIds).toEqual([0]);
          return reply({ status: "ready" });
        default:
          throw new Error("Unexpected legacy injection");
      }
    });

    const context = delivery(fetcher);
    const publish = weixinWebDriver.publish(context);
    const result = expect(publish).resolves.toMatchObject({
      externalId: "812",
      stage: "draft",
      url: `${weixin}/`,
    });
    await vi.runAllTimersAsync();
    await result;
    expect(chrome.tabs.create.mock.calls[0]?.[0].url).toContain("&token=42");
    expect(chrome.tabs.update).toHaveBeenCalledOnce();
    expect(chrome.tabs.remove).toHaveBeenCalledWith(42);
    expect(phases()).toEqual([
      "probe",
      "probe",
      "probe",
      "fill",
      "check",
      "check",
      "save",
      "verify",
    ]);
    expect(Object.values(checkpoints())).toEqual([
      expect.objectContaining({ state: "saved", draftId: "812" }),
    ]);

    const duplicate = await weixinWebDriver.publish(context);
    expect(duplicate).toMatchObject({ externalId: "812" });
    expect(chrome.tabs.create).toHaveBeenCalledOnce();
  });

  test("uses a fresh document after reload between probe and write, without skipping login/account checks", async () => {
    const { state, execute, reply, phases, chrome } = browserFixture();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(htmlResponse(home, "user_name: 'account-a'"));
    execute.mockImplementation(async ({ target, args: [, command] }) => {
      if (command.phase === "probe") return reply({ status: "ready" });
      if (command.phase === "fill" && target.documentIds?.[0] === "first-document") {
        state.documentId = "reloaded-document";
        throw new Error("Execution context was destroyed.");
      }
      if (command.phase === "fill") {
        expect(target.documentIds).toEqual(["reloaded-document"]);
        return reply({ status: "filled", imageCount: 0 });
      }
      if (command.phase === "save") {
        state.url += "&appmsgid=999";
        return reply({ status: "dispatched" });
      }
      return reply({ status: "ready" });
    });
    const result = expect(weixinWebDriver.publish(delivery(fetcher))).resolves.toMatchObject({
      externalId: "999",
    });
    await vi.runAllTimersAsync();
    await result;
    expect(phases()).toEqual(["probe", "fill", "probe", "fill", "check", "save", "verify"]);
    expect(chrome.tabs.update).not.toHaveBeenCalled();
    expect(fetcher.mock.calls.length).toBeGreaterThan(3);
  });

  test("bounds context retries and never writes when the editor keeps disappearing", async () => {
    const { execute, phases } = browserFixture();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(htmlResponse(home, "user_name: 'account-a'"));
    execute.mockRejectedValue(new Error("Extension context invalidated."));
    const result = expect(weixinWebDriver.publish(delivery(fetcher))).rejects.toMatchObject({
      code: "EDITOR_NOT_FOUND",
    });
    await vi.runAllTimersAsync();
    await result;
    expect(phases()).toEqual(["probe", "probe", "probe"]);
  });

  test("pauses when a navigation lands on the sign-in page", async () => {
    const { state, execute, phases } = browserFixture();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(htmlResponse(home, "user_name: 'account-a'"));
    execute.mockImplementationOnce(async () => {
      state.url = login;
      throw new Error("Frame with ID 0 was removed.");
    });
    const result = expect(weixinWebDriver.publish(delivery(fetcher))).rejects.toMatchObject({
      code: "NOT_LOGGED_IN",
    });
    await vi.runAllTimersAsync();
    await result;
    expect(phases()).toEqual(["probe"]);
  });

  test("rejects a changed account before injecting content", async () => {
    const { execute, reply, phases } = browserFixture();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(htmlResponse(home, "user_name: 'account-a'"))
      .mockResolvedValue(htmlResponse(home, "user_name: 'account-b'"));
    execute.mockResolvedValue(reply({ status: "ready" }));
    await expect(weixinWebDriver.publish(delivery(fetcher))).rejects.toMatchObject({
      code: "ACCOUNT_MISMATCH",
    });
    expect(phases()).toEqual(["probe"]);
  });

  test("keeps an unconfirmed save checkpoint and never clicks twice, even across publish calls", async () => {
    const { execute, reply, chrome, phases, checkpoints } = browserFixture();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(htmlResponse(home, "user_name: 'account-a'"));
    execute.mockImplementation(async ({ args: [, command] }) => {
      if (command.phase === "fill") return reply({ status: "filled", imageCount: 0 });
      if (command.phase === "save") {
        expect(Object.values(checkpoints())).toEqual([
          expect.objectContaining({ state: "pending" }),
        ]);
        throw new Error("Frame with ID 0 was removed.");
      }
      return reply({ status: "ready" });
    });

    const context = delivery(fetcher);
    const result = expect(weixinWebDriver.publish(context)).rejects.toMatchObject({
      code: "API_ERROR",
    });
    await vi.runAllTimersAsync();
    await result;
    await expect(weixinWebDriver.publish(context)).rejects.toMatchObject({ code: "API_ERROR" });
    expect(chrome.tabs.create).toHaveBeenCalledOnce();
    expect(phases()).toEqual(["probe", "fill", "check", "save"]);
  });

  test("does not dispatch a draft when embedded images have not finished uploading", async () => {
    const { execute, reply, chrome, phases } = browserFixture();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(htmlResponse(home, "user_name: 'account-a'"));
    execute.mockImplementation(async ({ args: [, command] }) => {
      if (command.phase === "fill") return reply({ status: "filled", imageCount: 1 });
      if (command.phase === "check") return reply({ status: "images" });
      return reply({ status: "ready" });
    });
    const result = expect(weixinWebDriver.publish(delivery(fetcher))).rejects.toMatchObject({
      code: "ASSET_ERROR",
    });
    await vi.runAllTimersAsync();
    await result;
    expect(phases()).not.toContain("save");
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  test("keeps a token recovered from WeChat HTML out of public session metadata", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(htmlResponse(`${weixin}/`, "user_name: 'account-a', token: '42'"));
    const session = await weixinWebDriver.checkSession(fetcher);
    expect(session).toMatchObject({
      loggedIn: true,
      platformUserId: "account-a",
      profileUrl: `${weixin}/`,
    });
    expect(JSON.stringify(session)).not.toContain("token");
  });

  test("never leaks a redirected URL token into platformUserId when user_name and uin are absent", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(htmlResponse(home, "nick_name: 'Writer'"));
    const session = await weixinWebDriver.checkSession(fetcher);
    expect(session).toMatchObject({
      loggedIn: true,
      platformUserId: "Writer",
      username: "Writer",
      profileUrl: `${weixin}/cgi-bin/home?t=home%2Findex`,
    });
    // Compare stable metadata only: checkedAt contains millisecond digits and may randomly
    // include "42" without any token leaking into session fields.
    const { checkedAt: _checkedAt, ...stableSession } = session;
    expect(JSON.stringify(stableSession)).not.toContain("42");

    const anonymousFetcher = vi.fn<typeof fetch>().mockResolvedValue(htmlResponse(home, ""));
    const anonymous = await weixinWebDriver.checkSession(anonymousFetcher);
    expect(anonymous.loggedIn).toBe(true);
    expect(anonymous.platformUserId).toBeUndefined();
    const { checkedAt: _anonymousCheckedAt, ...stableAnonymous } = anonymous;
    expect(JSON.stringify(stableAnonymous)).not.toContain("42");
  });

  test("classifies transient session probe errors as API_ERROR rather than NOT_LOGGED_IN", async () => {
    const { execute, reply } = browserFixture();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(htmlResponse(home, "user_name: 'account-a'"))
      .mockRejectedValueOnce(new Error("The operation was aborted due to timeout"));
    execute.mockResolvedValue(reply({ status: "ready" }));

    await expect(weixinWebDriver.publish(delivery(fetcher))).rejects.toMatchObject({
      code: "API_ERROR",
    });
  });

  test("preserves a verified draft receipt if the post-save session check times out", async () => {
    const { state, execute, reply, checkpoints } = browserFixture();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(htmlResponse(home, "user_name: 'account-a'"))
      .mockResolvedValueOnce(htmlResponse(home, "user_name: 'account-a'"))
      .mockResolvedValueOnce(htmlResponse(home, "user_name: 'account-a'"))
      .mockRejectedValueOnce(new Error("The operation was aborted due to timeout"));
    execute.mockImplementation(async ({ args: [, command] }) => {
      if (command.phase === "fill") return reply({ status: "filled", imageCount: 0 });
      if (command.phase === "save") {
        state.url += "&appmsgid=777";
        return reply({ status: "dispatched" });
      }
      return reply({ status: "ready" });
    });

    const result = expect(weixinWebDriver.publish(delivery(fetcher))).resolves.toMatchObject({
      externalId: "777",
      stage: "draft",
    });
    await vi.runAllTimersAsync();
    await result;
    expect(checkpoints()["delivery-weixin"]).toMatchObject({ state: "saved", draftId: "777" });
  });

  test("saves and closes the editor tab when draftOnly is false on an isolated vault slot", async () => {
    const { state, execute, reply, chrome, phases } = browserFixture();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(htmlResponse(home, "user_name: 'account-a'"));
    execute.mockImplementation(async ({ args: [, command] }) => {
      if (command.phase === "fill") return reply({ status: "filled", imageCount: 0 });
      if (command.phase === "save") {
        state.url += "&appmsgid=515";
        return reply({ status: "dispatched" });
      }
      return reply({ status: "ready" });
    });

    const context = delivery(fetcher, "delivery-slot");
    context.draftOnly = false;
    context.payload.draftOnly = false;
    context.payload.targetAccount = { slotId: "slot_weixin_1", platformUserId: "account-a" };

    const result = expect(weixinWebDriver.publish(context)).resolves.toMatchObject({
      externalId: "515",
      stage: "draft",
    });
    await vi.runAllTimersAsync();
    await result;
    expect(phases()).toContain("save");
    expect(chrome.tabs.remove).toHaveBeenCalledWith(42);
  });

  test("activates and keeps the editor tab when draftOnly is false without an isolated slot", async () => {
    const { execute, reply, chrome, phases } = browserFixture();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(htmlResponse(home, "user_name: 'account-a'"));
    execute.mockImplementation(async ({ args: [, command] }) => {
      if (command.phase === "fill") return reply({ status: "filled", imageCount: 0 });
      return reply({ status: "ready" });
    });

    const context = delivery(fetcher, "delivery-open");
    context.draftOnly = false;
    context.payload.draftOnly = false;

    const result = expect(weixinWebDriver.publish(context)).resolves.toMatchObject({
      stage: "draft",
      url: `${weixin}/`,
    });
    await vi.runAllTimersAsync();
    await result;
    expect(phases()).toEqual(["probe", "fill"]);
    expect(chrome.tabs.update).toHaveBeenCalledWith(42, { active: true });
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
  });

  test("fails fast with NOT_LOGGED_IN when save redirects to the WeChat root sign-in page", async () => {
    const { state, execute, reply } = browserFixture();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(htmlResponse(home, "user_name: 'account-a'"))
      .mockResolvedValueOnce(htmlResponse(home, "user_name: 'account-a'"))
      .mockResolvedValueOnce(htmlResponse(home, "user_name: 'account-a'"))
      .mockResolvedValue(htmlResponse(`${weixin}/`, ""));
    execute.mockImplementation(async ({ args: [, command] }) => {
      if (command.phase === "fill") return reply({ status: "filled", imageCount: 0 });
      if (command.phase === "save") {
        state.url = `${weixin}/`;
        throw new Error("The document was unloaded.");
      }
      return reply({ status: "ready" });
    });

    const result = expect(weixinWebDriver.publish(delivery(fetcher))).rejects.toMatchObject({
      code: "NOT_LOGGED_IN",
    });
    await vi.runAllTimersAsync();
    await result;
  });

  test("prunes oldest draft checkpoints to keep local storage bounded", async () => {
    const { state, execute, reply, checkpoints } = browserFixture();
    const seeded: Record<
      string,
      { accountKey: string; state: "saved"; draftId: string; updatedAt: number }
    > = {};
    for (let i = 0; i < 205; i += 1) {
      seeded[`old-${i}`] = {
        accountKey: "other",
        state: "saved",
        draftId: String(i + 1),
        updatedAt: i + 1,
      };
    }
    state.stored["tp_editor_drafts_v1:weixin-web"] = seeded;

    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(htmlResponse(home, "user_name: 'account-a'"));
    execute.mockImplementation(async ({ args: [, command] }) => {
      if (command.phase === "fill") return reply({ status: "filled", imageCount: 0 });
      if (command.phase === "save") {
        state.url += "&appmsgid=901";
        return reply({ status: "dispatched" });
      }
      return reply({ status: "ready" });
    });

    const result = expect(
      weixinWebDriver.publish(delivery(fetcher, "fresh-delivery")),
    ).resolves.toMatchObject({
      externalId: "901",
    });
    await vi.runAllTimersAsync();
    await result;
    const saved = checkpoints();
    expect(Object.keys(saved)).toHaveLength(200);
    expect(saved["fresh-delivery"]).toMatchObject({ state: "saved", draftId: "901" });
    expect(saved["old-0"]).toBeUndefined();
  });

  test("retains the one-pass editor workflow for Weibo", async () => {
    const { execute, reply, phases, chrome } = browserFixture();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ ok: 1, data: { user: { idstr: "12345", screen_name: "Writer" } } }),
      );
    execute.mockImplementation(async ({ args: [, command] }) => {
      expect(command).toMatchObject({
        phase: "legacy",
        draftOnly: true,
        content: { html: "<p>这是一篇草稿</p>" },
      });
      return reply({ status: "complete", url: "https://weibo.com/article" });
    });
    const result = expect(weiboDriver.publish(delivery(fetcher))).resolves.toMatchObject({
      stage: "draft",
      url: "https://weibo.com/article",
    });
    await vi.runAllTimersAsync();
    await result;
    expect(phases()).toEqual(["legacy"]);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  test("keeps WeChat Channels file uploads in its existing editor workflow", async () => {
    const { execute, reply, phases, chrome } = browserFixture();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ errCode: 0, data: { finderUser: { finderUsername: "channels-a" } } }),
      );
    const context = delivery(fetcher);
    const asset = {
      id: "cover",
      filename: "cover.png",
      mimeType: "image/png",
      checksum: "fixture",
    };
    context.payload.assets = [asset];
    context.loadAsset = vi.fn(async () => ({ ...asset, bytes: new Uint8Array([1, 2, 3]) }));
    execute.mockImplementation(async ({ args: [options, command] }) => {
      expect(options).toMatchObject({ mode: "short-note", tabSwitchText: "发表图文" });
      expect(command).toMatchObject({
        phase: "legacy",
        draftOnly: true,
        content: { files: [{ filename: "cover.png", mimeType: "image/png", base64: "AQID" }] },
      });
      return reply({
        status: "complete",
        url: "https://channels.weixin.qq.com/platform/post/create",
      });
    });
    const result = expect(weixinChannelsDriver.publish(context)).resolves.toMatchObject({
      stage: "draft",
    });
    await vi.runAllTimersAsync();
    await result;
    expect(phases()).toEqual(["legacy"]);
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  test("closes background editor tab for isolated legacy account deliveries even without draft button", async () => {
    const { execute, reply, chrome } = browserFixture();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ errCode: 0, data: { finderUser: { finderUsername: "channels-a" } } }),
      );
    const context = delivery(fetcher, "delivery-channels-isolated");
    context.payload.targetAccount = { slotId: "slot_channels_1", platformUserId: "uid-1" };
    execute.mockImplementation(async () =>
      reply({
        status: "complete",
        url: "https://channels.weixin.qq.com/platform/post/create",
        draftSaved: false,
      }),
    );

    const result = expect(weixinChannelsDriver.publish(context)).resolves.toMatchObject({
      stage: "draft",
    });
    await vi.runAllTimersAsync();
    await result;
    expect(chrome.tabs.remove).toHaveBeenCalledWith(42);
    expect(chrome.tabs.update).not.toHaveBeenCalledWith(42, { active: true });
  });

  test("inlines object-storage asset:// images as data URIs for HTML editors and strips failed/unresolved asset:// links", async () => {
    const context = delivery(vi.fn<typeof fetch>(), "delivery-assets");
    context.payload.assets = [
      {
        id: "img-local",
        role: "content",
        mimeType: "image/png",
        filename: "local.png",
        checksum: "a",
      },
      {
        id: "img-external",
        role: "content",
        mimeType: "image/jpeg",
        filename: "ext.jpg",
        checksum: "b",
        sourceUrl: "https://cdn.example.com/ext.jpg",
      },
      {
        id: "img-broken",
        role: "content",
        mimeType: "image/png",
        filename: "broken.png",
        checksum: "c",
      },
    ];
    context.loadAsset = vi.fn(async (id: string) => {
      if (id === "img-local") {
        return {
          id,
          role: "content" as const,
          mimeType: "image/png",
          filename: "local.png",
          checksum: "a",
          bytes: new Uint8Array([1, 2, 3]),
        };
      }
      throw new Error("missing");
    });

    const resolvedHtml = await resolveHtmlAssets(
      '<p>Hi</p><img src="asset://img-local" alt="a" /><img src="asset://img-external" /><figure><img src="asset://img-broken" /></figure>',
      context,
    );
    expect(resolvedHtml).toContain('src="data:image/png;base64,AQID"');
    expect(resolvedHtml).toContain('src="https://cdn.example.com/ext.jpg"');
    expect(resolvedHtml).not.toContain("asset://");
    expect(resolvedHtml).not.toContain("<figure>");

    const resolvedMd = resolveMarkdownAssets(
      "![local](asset://img-local)\n\n![ext](asset://img-external)\n\nText",
      context,
    );
    expect(resolvedMd).toContain("![ext](https://cdn.example.com/ext.jpg)");
    expect(resolvedMd).not.toContain("asset://");
    expect(resolvedMd).toContain("Text");
  });
});

describe("runEditorPage DOM verification", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function createDomFixture(input: {
    url: string;
    titleText?: string;
    bodyText?: string;
    bodyImages?: Array<{ src?: string; dataSrc?: string }>;
    wrapperDisabled?: boolean;
    buttonDisabled?: boolean;
  }) {
    let clicked = false;
    const fakeWin: Record<string, unknown> = {};
    interface FakeElement {
      id: string;
      tagName: string;
      textContent: string;
      innerHTML: string;
      isConnected: boolean;
      disabled: boolean;
      parent?: FakeElement;
      children: FakeElement[];
      getClientRects: () => Array<{ width: number; height: number }>;
      contains: (other: unknown) => boolean;
      focus: ReturnType<typeof vi.fn>;
      click: ReturnType<typeof vi.fn>;
      dispatchEvent: ReturnType<typeof vi.fn>;
      matches: (selector: string) => boolean;
      closest: (selector: string) => FakeElement | null;
      querySelector: (selector: string) => FakeElement | null;
      querySelectorAll: (selector: string) => unknown[];
      ownerDocument: {
        createRange: () => { selectNodeContents: ReturnType<typeof vi.fn> };
        getSelection: () => {
          removeAllRanges: ReturnType<typeof vi.fn>;
          addRange: ReturnType<typeof vi.fn>;
        };
      };
    }
    const makeElement = (opts: {
      id?: string;
      tagName: string;
      textContent?: string;
      classes?: string[];
      disabled?: boolean;
      parent?: FakeElement;
      children?: FakeElement[];
      imgs?: Array<{ src?: string; dataSrc?: string }>;
    }): FakeElement => {
      const classes = new Set(opts.classes ?? []);
      const el: FakeElement = {
        id: opts.id ?? "",
        tagName: opts.tagName,
        textContent: opts.textContent ?? "",
        innerHTML: "",
        isConnected: true,
        disabled: opts.disabled ?? false,
        parent: opts.parent,
        children: opts.children ?? [],
        getClientRects: () => [{ width: 100, height: 30 }],
        contains: (other: unknown) => other === el || el.children.includes(other as FakeElement),
        focus: vi.fn(),
        click: vi.fn(() => {
          clicked = true;
        }),
        dispatchEvent: vi.fn(() => true),
        matches(selector: string): boolean {
          return selector.split(",").some((part) => {
            const s = part.trim();
            if (s === "button") return el.tagName === "BUTTON";
            if (s === "#js_submit") return el.id === "js_submit";
            if (s === ":disabled") return el.disabled;
            if (s === ".weui-desktop-btn_disabled") return classes.has("weui-desktop-btn_disabled");
            if (s === "[aria-disabled='true']") return classes.has("aria-disabled");
            return false;
          });
        },
        closest(selector: string): FakeElement | null {
          let cur: FakeElement | undefined = el;
          while (cur) {
            if (cur.matches(selector)) return cur;
            cur = cur.parent;
          }
          return null;
        },
        querySelector(selector: string): FakeElement | null {
          for (const child of el.children) {
            if (child.matches(selector)) return child;
          }
          return null;
        },
        querySelectorAll(selector: string): unknown[] {
          if (selector === "img") {
            return (opts.imgs ?? []).map((img) => ({
              getAttribute: (name: string) =>
                name === "data-src"
                  ? (img.dataSrc ?? null)
                  : name === "src"
                    ? (img.src ?? null)
                    : null,
            }));
          }
          return [];
        },
        ownerDocument: {
          createRange: () => ({ selectNodeContents: vi.fn() }),
          getSelection: () => ({ removeAllRanges: vi.fn(), addRange: vi.fn() }),
        },
      };
      for (const child of el.children) child.parent = el;
      return el;
    };

    const titleEl = makeElement({ tagName: "DIV", textContent: input.titleText ?? "" });
    const bodyEl = makeElement({
      tagName: "DIV",
      textContent: input.bodyText ?? "",
      imgs: input.bodyImages ?? [],
    });
    const innerButton = makeElement({
      tagName: "BUTTON",
      textContent: "保存为草稿",
      disabled: input.buttonDisabled,
    });
    const wrapper = makeElement({
      id: "js_submit",
      tagName: "SPAN",
      textContent: "保存为草稿",
      classes: input.wrapperDisabled ? ["weui-desktop-btn_disabled"] : [],
      children: [innerButton],
    });

    const parseFragment = (html: string) => {
      const imgs = [...html.matchAll(/<img\b[^>]*>/gi)];
      const childNodes: Array<{
        nodeType: number;
        tagName?: string;
        nodeValue?: string;
        childNodes: Array<{ nodeType: number; nodeValue?: string; childNodes: never[] }>;
      }> = [];
      const tokenRegex = /<(style|script|noscript)\b[^>]*>([\s\S]*?)<\/\1>|<[^>]+>|([^<]+)/gi;
      for (const match of html.matchAll(tokenRegex)) {
        if (match[1]) {
          childNodes.push({
            nodeType: 1,
            tagName: match[1].toUpperCase(),
            childNodes: [{ nodeType: 3, nodeValue: match[2] ?? "", childNodes: [] }],
          });
        } else if (match[3]?.trim()) {
          childNodes.push({ nodeType: 3, nodeValue: match[3].trim(), childNodes: [] });
        }
      }
      return {
        nodeType: 11,
        childNodes,
        querySelectorAll: (sel: string) => (sel === "img" ? imgs : []),
      };
    };

    vi.stubGlobal("window", fakeWin);
    vi.stubGlobal("location", { href: input.url });
    vi.stubGlobal("Node", { ELEMENT_NODE: 1, TEXT_NODE: 3 });
    vi.stubGlobal("HTMLInputElement", class {});
    vi.stubGlobal("HTMLTextAreaElement", class {});
    vi.stubGlobal(
      "InputEvent",
      class {
        constructor(
          readonly type: string,
          readonly init?: unknown,
        ) {}
      },
    );
    vi.stubGlobal(
      "ClipboardEvent",
      class {
        constructor(
          readonly type: string,
          readonly init?: unknown,
        ) {}
      },
    );
    vi.stubGlobal(
      "DataTransfer",
      class {
        data = new Map<string, string>();
        setData(type: string, value: string) {
          this.data.set(type, value);
        }
      },
    );
    vi.stubGlobal("document", {
      querySelector(selector: string) {
        if (selector === "#title") return titleEl;
        if (selector === ".ProseMirror") return bodyEl;
        return null;
      },
      querySelectorAll(selector: string) {
        if (!selector) throw new SyntaxError("Empty selector");
        if (selector.includes("#js_submit")) return [wrapper, innerButton];
        return [];
      },
      createElement(tag: string) {
        if (tag === "template") {
          let html = "";
          return {
            get innerHTML() {
              return html;
            },
            set innerHTML(value: string) {
              html = value;
            },
            get content() {
              return parseFragment(html);
            },
          };
        }
        return {};
      },
    });

    const options: EditorPageOptions = {
      mode: "html",
      titleSelectors: ["#title"],
      bodySelectors: [".ProseMirror"],
      draftButtonPattern: "^(保存为草稿|保存草稿)$",
      messages: { loginRedirect: "login", titleNotFound: "no-title", bodyNotFound: "no-body" },
    };
    const guard = {
      url: input.url,
      documentKey: "doc-key-1",
      loginSelectors: [".login__qrcode"],
      bodyFrameSelectors: [] as string[],
      imageHostPattern: "^(?:mmbiz\\.(?:qpic|qlogo)|wx\\.qlogo)\\.cn$",
    };

    return {
      options,
      guard,
      titleEl,
      bodyEl,
      wrapper,
      innerButton,
      wasClicked: () => clicked,
    };
  }

  test("refuses to click inner button when WeUI wrapper #js_submit carries disabled class", async () => {
    const url = `${weixin}/cgi-bin/appmsg?t=media/appmsg_edit_v2&action=edit&isNew=1&type=77&token=42`;
    const dom = createDomFixture({
      url,
      titleText: "标题",
      bodyText: "正文内容",
      wrapperDisabled: true,
    });

    expect(await runEditorPage(dom.options, { phase: "probe", guard: dom.guard })).toEqual({
      status: "ready",
    });
    expect(
      await runEditorPage(dom.options, {
        phase: "fill",
        guard: dom.guard,
        content: {
          title: "标题",
          html: "<p>正文内容</p>",
          markdown: "",
          plain: "正文内容",
          files: [],
        },
      }),
    ).toEqual({ status: "filled", imageCount: 0 });

    // Wrapper is disabled -> check must report waiting and save must not click.
    expect(
      await runEditorPage(dom.options, { phase: "check", guard: dom.guard, title: "标题" }),
    ).toEqual({ status: "waiting" });
    expect(
      await runEditorPage(dom.options, { phase: "save", guard: dom.guard, title: "标题" }),
    ).toEqual({ status: "waiting" });
    expect(dom.wasClicked()).toBe(false);
  });

  test("verifies body chunks in order even with ProseMirror code chrome and ignores <style> tags", async () => {
    const url = `${weixin}/cgi-bin/appmsg?t=media/appmsg_edit_v2&action=edit&appmsgid=88&token=42`;
    const html =
      "<style>.x{color:red}</style><h1>导语</h1><pre><code>const a = 1;</code></pre><p>结语</p>";
    const dom = createDomFixture({
      url,
      titleText: "测试标题",
      // Simulated WeChat ProseMirror rendering extra language/copy/line-number chrome around code block.
      bodyText: "导语 TypeScript 复制代码 1 const a = 1; 结语",
      bodyImages: [],
    });

    expect(
      await runEditorPage(dom.options, {
        phase: "verify",
        guard: dom.guard,
        title: "测试标题",
        html,
      }),
    ).toEqual({ status: "ready" });

    // Truncated body must still fail verification.
    dom.bodyEl.textContent = "导语 TypeScript 复制代码 1 const a = 1;";
    expect(
      await runEditorPage(dom.options, {
        phase: "verify",
        guard: dom.guard,
        title: "测试标题",
        html,
      }),
    ).toEqual({ status: "waiting" });
  });

  test("waits for images to re-host onto WeChat CDN before enabling save", async () => {
    const url = `${weixin}/cgi-bin/appmsg?t=media/appmsg_edit_v2&action=edit&isNew=1&type=77&token=42`;
    const imgList = [{ src: "https://example.com/a.png" }];
    const dom = createDomFixture({
      url,
      titleText: "带图文章",
      bodyText: "段落",
      bodyImages: imgList,
    });

    await runEditorPage(dom.options, { phase: "probe", guard: dom.guard });
    await runEditorPage(dom.options, {
      phase: "fill",
      guard: dom.guard,
      content: {
        title: "带图文章",
        html: '<p>段落</p><img src="https://example.com/a.png">',
        markdown: "",
        plain: "段落",
        files: [],
      },
    });

    expect(
      await runEditorPage(dom.options, { phase: "check", guard: dom.guard, title: "带图文章" }),
    ).toEqual({ status: "images" });

    imgList[0] = { src: "https://mmbiz.qpic.cn/mmbiz_png/abc/0" };
    expect(
      await runEditorPage(dom.options, { phase: "check", guard: dom.guard, title: "带图文章" }),
    ).toEqual({ status: "ready" });
    expect(
      await runEditorPage(dom.options, { phase: "save", guard: dom.guard, title: "带图文章" }),
    ).toEqual({ status: "dispatched" });
    expect(dom.wasClicked()).toBe(true);
    expect(dom.innerButton.click).toHaveBeenCalledOnce();
  });

  test("does not throw when bodyFrameSelectors is empty and body is not yet mounted", async () => {
    const url = `${weixin}/cgi-bin/appmsg?t=media/appmsg_edit_v2&action=edit&isNew=1&type=77&token=42`;
    const dom = createDomFixture({ url, titleText: "标题" });
    dom.options.bodySelectors = [".missing-body"];
    expect(await runEditorPage(dom.options, { phase: "probe", guard: dom.guard })).toEqual({
      status: "waiting",
    });
  });
});
