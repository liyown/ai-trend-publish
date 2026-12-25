import { ExtensionPlatformId, type ExtensionPlatformSession } from "@trendpublish/contracts";
import { t } from "../i18n/index.ts";
import { executeInTab, openAndWaitForTab } from "../lib/tab-injector.ts";
import { resolveHtmlAssets } from "./asset-resolver.ts";
import { PlatformDriverError, type DriverExecutionContext, type PlatformDriver } from "./types.ts";

export const toutiaoDriver: PlatformDriver = {
  meta: {
    id: ExtensionPlatformId.Toutiao,
    get name() {
      return t("drv.toutiao.name");
    },
    get shortName() {
      return t("drv.toutiao.shortName");
    },
    category: "content",
    engine: "editor-inject",
    get engineLabel() {
      return t("drv.engine.creatorEditor");
    },
    loginUrl: "https://mp.toutiao.com/auth/page/login",
    draftBoxUrl: "https://mp.toutiao.com/profile_v4/graphic/articles",
    editorUrl: "https://mp.toutiao.com/profile_v4/graphic/publish",
    cookieDomains: ["toutiao.com"],
    highRiskMultiAccount: true,
    get description() {
      return t("drv.toutiao.description");
    },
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
    context.reportProgress(t("drv.toutiao.verify"), 15);
    const session = await this.checkSession(fetcher);
    if (!session.loggedIn) {
      throw new PlatformDriverError("NOT_LOGGED_IN", t("drv.toutiao.notLoggedIn"));
    }

    const html = await resolveHtmlAssets(context.payload.html ?? context.payload.content, context);

    context.reportProgress(t("drv.toutiao.openEditor"), 45);
    const tab = await openAndWaitForTab(this.meta.editorUrl, { active: false });
    const tabId = tab.id!;
    const isolatedAccount = Boolean(context.payload.targetAccount);
    let keepTab = false;
    try {
      context.reportProgress(t("drv.toutiao.inject"), 75);
      const injected = await executeInTab(
        tabId,
        async (input: {
          title: string;
          html: string;
          draftOnly: boolean;
          messages: { loginRedirect: string; titleNotFound: string };
        }) => {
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
            return { ok: false, code: "NOT_LOGGED_IN", message: input.messages.loginRedirect };
          }

          const titleInput = await waitFor<HTMLTextAreaElement | HTMLInputElement>(
            ['textarea[placeholder*="请输入文章标题"]', 'input[placeholder*="请输入文章标题"]'],
            15_000,
          );
          if (!titleInput) {
            return { ok: false, code: "EDITOR_NOT_FOUND", message: input.messages.titleNotFound };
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

          let draftSaved = false;
          if (input.draftOnly) {
            await sleep(800);
            const buttons = [...document.querySelectorAll<HTMLButtonElement>("button")];
            const saveBtn = buttons.find((btn) =>
              /存草稿|保存草稿/.test(btn.textContent?.trim() ?? ""),
            );
            if (saveBtn) {
              saveBtn.click();
              draftSaved = true;
              await sleep(1500);
            } else {
              await sleep(2500);
            }
          } else {
            await sleep(1500);
          }
          return { ok: true, url: window.location.href, draftSaved };
        },
        [
          {
            title: context.payload.title,
            html,
            draftOnly: context.draftOnly,
            messages: {
              loginRedirect: t("drv.toutiao.loginRedirect"),
              titleNotFound: t("drv.toutiao.titleNotFound"),
            },
          },
        ],
      );

      if (!injected.ok) {
        throw new PlatformDriverError(
          (injected.code as "NOT_LOGGED_IN" | "EDITOR_NOT_FOUND") ?? "API_ERROR",
          injected.message ?? t("drv.toutiao.injectFailed"),
        );
      }

      if (!isolatedAccount && !injected.draftSaved) {
        keepTab = true;
        await chrome.tabs.update(tabId, { active: true }).catch(() => undefined);
      }

      context.reportProgress(t("drv.toutiao.done"), 100);
      return {
        externalId: `toutiao-${context.deliveryId.slice(-10)}`,
        url: injected.url || this.meta.draftBoxUrl,
        stage: "draft",
        message: t("drv.toutiao.result"),
      };
    } finally {
      if (!keepTab) {
        await chrome.tabs.remove(tabId).catch(() => undefined);
      }
    }
  },
};
