import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { weiboDriver, weixinChannelsDriver, weixinWebDriver } from "./editor-platforms.ts";
import type { runEditorPage } from "./editor-page.ts";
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
  const chrome = {
    tabs: {
      create: vi.fn(async ({ url }: { url: string }) => navigate(url)),
      update: vi.fn(async (_tabId: number, { url }: { url: string }) => navigate(url)),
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
  return { state, execute, reply, phases, chrome };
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
    const { state, execute, reply, chrome, phases } = browserFixture();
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
    expect(Object.values(state.stored)).toEqual([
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
    const { execute, reply, chrome, phases, state } = browserFixture();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(htmlResponse(home, "user_name: 'account-a'"));
    execute.mockImplementation(async ({ args: [, command] }) => {
      if (command.phase === "fill") return reply({ status: "filled", imageCount: 0 });
      if (command.phase === "save") {
        expect(Object.values(state.stored)).toEqual([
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
});
