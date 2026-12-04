import { ExtensionPlatformId, type ExtensionPlatformSession } from "@trendpublish/contracts";
import { executeInTab, openAndWaitForTab } from "../lib/tab-injector.ts";
import { PlatformDriverError, type DriverExecutionContext, type PlatformDriver } from "./types.ts";

export const toutiaoDriver: PlatformDriver = {
  meta: {
    id: ExtensionPlatformId.Toutiao,
    name: "今日头条",
    shortName: "头条号",
    category: "content",
    engine: "editor-inject",
    engineLabel: "创作者编辑器注入",
    loginUrl: "https://mp.toutiao.com/auth/page/login",
    draftBoxUrl: "https://mp.toutiao.com/profile_v4/graphic/articles",
    editorUrl: "https://mp.toutiao.com/profile_v4/graphic/publish",
    cookieDomains: ["toutiao.com"],
    highRiskMultiAccount: true,
    description: "复用本机头条号登录态，将图文填充至头条号发布编辑器并保存草稿。",
    accentColor: "#F85959",
  },

  async checkSession(fetcher = fetch): Promise<ExtensionPlatformSession> {
    const checkedAt = new Date().toISOString();
    try {
      const response = await fetcher("https://mp.toutiao.com/mp/agw/media/get_media_info", {
        method: "GET",
        credentials: "include",
      });
      if (!response.ok) {
        return { platform: ExtensionPlatformId.Toutiao, loggedIn: false, checkedAt };
      }
      const json = (await response.json()) as {
        code?: number;
        data?: {
          media?: {
            id?: string | number;
            media_id?: string | number;
            name?: string;
            avatar_url?: string;
          };
        };
      };
      if (json.code === 0 && json.data?.media?.name) {
        const uid = json.data.media.media_id ?? json.data.media.id ?? json.data.media.name;
        return {
          platform: ExtensionPlatformId.Toutiao,
          loggedIn: true,
          platformUserId: String(uid),
          username: json.data.media.name,
          ...(json.data.media.avatar_url ? { avatarUrl: json.data.media.avatar_url } : {}),
          profileUrl: "https://mp.toutiao.com/profile_v4/index",
          checkedAt,
        };
      }
      return { platform: ExtensionPlatformId.Toutiao, loggedIn: false, checkedAt };
    } catch (error) {
      return {
        platform: ExtensionPlatformId.Toutiao,
        loggedIn: false,
        checkedAt,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },

  async publish(context: DriverExecutionContext) {
    const fetcher = context.fetcher ?? fetch;
    context.reportProgress("校验头条号登录态…", 15);
    const session = await this.checkSession(fetcher);
    if (!session.loggedIn) {
      throw new PlatformDriverError(
        "NOT_LOGGED_IN",
        "未检测到头条号登录态，请先登录 mp.toutiao.com",
      );
    }

    context.reportProgress("打开头条号图文编辑器…", 45);
    const tab = await openAndWaitForTab(this.meta.editorUrl, { active: false });
    const tabId = tab.id!;

    let html = context.payload.html ?? context.payload.content;
    for (const asset of context.payload.assets) {
      if (asset.sourceUrl) {
        html = html.split(`asset://${encodeURIComponent(asset.id)}`).join(asset.sourceUrl);
      }
    }

    context.reportProgress("填充标题与图文正文并保存草稿…", 75);
    const injected = await executeInTab(
      tabId,
      async (input: { title: string; html: string }) => {
        const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
        const waitFor = async <T extends Element>(
          selectors: string[],
          timeoutMs = 15_000,
        ): Promise<T | null> => {
          const deadline = Date.now() + timeoutMs;
          while (Date.now() < deadline) {
            for (const selector of selectors) {
              const found = document.querySelector<T>(selector);
              if (found) return found;
            }
            await sleep(300);
          }
          return null;
        };

        if (window.location.href.includes("/login")) {
          return { ok: false, code: "NOT_LOGGED_IN", message: "头条号页面跳转至登录页" };
        }

        const titleInput = await waitFor<HTMLTextAreaElement | HTMLInputElement>(
          ['textarea[placeholder*="请输入文章标题"]', 'input[placeholder*="请输入文章标题"]'],
          15_000,
        );
        if (!titleInput) {
          return { ok: false, code: "EDITOR_NOT_FOUND", message: "未找到头条号标题输入框" };
        }

        const proto =
          titleInput instanceof HTMLTextAreaElement
            ? HTMLTextAreaElement.prototype
            : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(
          titleInput,
          input.title.slice(0, 30),
        );
        titleInput.dispatchEvent(new Event("input", { bubbles: true }));
        titleInput.dispatchEvent(new Event("change", { bubbles: true }));

        const editor = await waitFor<HTMLElement>(
          [".ProseMirror[contenteditable='true']", "[contenteditable='true']"],
          10_000,
        );
        if (editor) {
          editor.focus();
          const dt = new DataTransfer();
          dt.setData("text/html", input.html);
          dt.setData("text/plain", input.html.replace(/<[^>]+>/g, " "));
          const pasteEvent = new ClipboardEvent("paste", {
            clipboardData: dt,
            bubbles: true,
            cancelable: true,
          });
          editor.dispatchEvent(pasteEvent);
          await sleep(400);
          if (!editor.textContent?.trim()) {
            editor.innerHTML = input.html;
            editor.dispatchEvent(new InputEvent("input", { bubbles: true }));
          }
        }

        await sleep(1500);
        return { ok: true, url: window.location.href };
      },
      [{ title: context.payload.title, html }],
    );

    if (!injected.ok) {
      throw new PlatformDriverError(
        (injected.code as "NOT_LOGGED_IN" | "EDITOR_NOT_FOUND") ?? "API_ERROR",
        injected.message ?? "头条号编辑器注入失败",
      );
    }

    context.reportProgress("已填充头条号图文草稿", 100);
    return {
      externalId: `toutiao-${context.deliveryId.slice(-10)}`,
      url: injected.url || this.meta.draftBoxUrl,
      stage: "draft",
      message: "已将图文填入头条号编辑器并触发自动保存草稿",
    };
  },
};
