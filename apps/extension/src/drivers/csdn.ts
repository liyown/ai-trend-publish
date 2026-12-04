import { ExtensionPlatformId, type ExtensionPlatformSession } from "@trendpublish/contracts";
import { executeInTab, openAndWaitForTab } from "../lib/tab-injector.ts";
import { PlatformDriverError, type DriverExecutionContext, type PlatformDriver } from "./types.ts";

export const csdnDriver: PlatformDriver = {
  meta: {
    id: ExtensionPlatformId.Csdn,
    name: "CSDN",
    shortName: "CSDN",
    category: "tech",
    engine: "editor-inject",
    engineLabel: "Markdown 编辑器注入",
    loginUrl: "https://passport.csdn.net/login",
    draftBoxUrl: "https://mp.csdn.net/mp_blog/manage/article?spm=1001.2014.3001.5448",
    editorUrl: "https://editor.csdn.net/md/",
    cookieDomains: ["csdn.net"],
    description: "复用本机 CSDN 登录态，将标准 Markdown 注入 CSDN 编辑器并保存草稿。",
    accentColor: "#FC5531",
  },

  async checkSession(fetcher = fetch): Promise<ExtensionPlatformSession> {
    const checkedAt = new Date().toISOString();
    try {
      const response = await fetcher("https://me.csdn.net/api/user/show", {
        method: "GET",
        credentials: "include",
      });
      if (!response.ok) {
        return { platform: ExtensionPlatformId.Csdn, loggedIn: false, checkedAt };
      }
      const json = (await response.json()) as {
        code?: number;
        data?: { username?: string; nickname?: string; avatarurl?: string };
      };
      if (json.code === 200 && json.data?.username) {
        return {
          platform: ExtensionPlatformId.Csdn,
          loggedIn: true,
          platformUserId: json.data.username,
          username: json.data.nickname || json.data.username,
          ...(json.data.avatarurl ? { avatarUrl: json.data.avatarurl } : {}),
          profileUrl: `https://blog.csdn.net/${json.data.username}`,
          checkedAt,
        };
      }
      return { platform: ExtensionPlatformId.Csdn, loggedIn: false, checkedAt };
    } catch (error) {
      return {
        platform: ExtensionPlatformId.Csdn,
        loggedIn: false,
        checkedAt,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },

  async publish(context: DriverExecutionContext) {
    const fetcher = context.fetcher ?? fetch;
    context.reportProgress("校验 CSDN 登录态…", 15);
    const session = await this.checkSession(fetcher);
    if (!session.loggedIn) {
      throw new PlatformDriverError("NOT_LOGGED_IN", "未检测到 CSDN 登录态，请先登录 CSDN");
    }

    context.reportProgress("打开 CSDN Markdown 编辑器…", 45);
    const tab = await openAndWaitForTab(this.meta.editorUrl, { active: false });
    const tabId = tab.id!;

    let markdown = context.payload.markdown ?? context.payload.content;
    for (const asset of context.payload.assets) {
      if (asset.sourceUrl) {
        markdown = markdown.split(`asset://${encodeURIComponent(asset.id)}`).join(asset.sourceUrl);
      }
    }

    context.reportProgress("注入 Markdown 正文并保存草稿…", 75);
    const injected = await executeInTab(
      tabId,
      async (input: { title: string; markdown: string }) => {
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

        if (window.location.href.includes("passport.csdn.net")) {
          return { ok: false, code: "NOT_LOGGED_IN", message: "CSDN 跳转到了登录页" };
        }

        const titleInput = await waitFor<HTMLInputElement>(
          ["input.article-bar__title", 'input[placeholder*="请输入文章标题"]'],
          15_000,
        );
        if (!titleInput) {
          return { ok: false, code: "EDITOR_NOT_FOUND", message: "未找到 CSDN 标题输入框" };
        }

        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
          titleInput,
          input.title.slice(0, 100),
        );
        titleInput.dispatchEvent(new Event("input", { bubbles: true }));
        titleInput.dispatchEvent(new Event("change", { bubbles: true }));

        const editor = await waitFor<HTMLElement>(
          [".editor__inner[contenteditable='true']", ".cledit-section", "[contenteditable='true']"],
          10_000,
        );
        if (editor) {
          editor.focus();
          editor.textContent = input.markdown;
          editor.dispatchEvent(new InputEvent("input", { bubbles: true, data: input.markdown }));
        }

        await sleep(800);
        const buttons = [...document.querySelectorAll<HTMLButtonElement>("button")];
        const saveBtn = buttons.find((btn) => /保存草稿/.test(btn.textContent?.trim() ?? ""));
        if (saveBtn) {
          saveBtn.click();
          await sleep(1200);
        }

        return { ok: true, url: window.location.href };
      },
      [{ title: context.payload.title, markdown }],
    );

    if (!injected.ok) {
      throw new PlatformDriverError(
        (injected.code as "NOT_LOGGED_IN" | "EDITOR_NOT_FOUND") ?? "API_ERROR",
        injected.message ?? "CSDN 编辑器注入失败",
      );
    }

    context.reportProgress("已保存 CSDN Markdown 草稿", 100);
    return {
      externalId: `csdn-${context.deliveryId.slice(-10)}`,
      url: injected.url || this.meta.draftBoxUrl,
      stage: "draft",
      message: "已将 Markdown 填入 CSDN 编辑器并触发保存草稿",
    };
  },
};
