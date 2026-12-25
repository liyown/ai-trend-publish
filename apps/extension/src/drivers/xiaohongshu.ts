import { ExtensionPlatformId, type ExtensionPlatformSession } from "@trendpublish/contracts";
import { t } from "../i18n/index.ts";
import {
  bytesToBase64,
  executeInTab,
  openAndWaitForTab,
  type SerializedFileAsset,
} from "../lib/tab-injector.ts";
import { PlatformDriverError, type DriverExecutionContext, type PlatformDriver } from "./types.ts";

export const xiaohongshuDriver: PlatformDriver = {
  meta: {
    id: ExtensionPlatformId.Xiaohongshu,
    get name() {
      return t("drv.xiaohongshu.name");
    },
    get shortName() {
      return t("drv.xiaohongshu.shortName");
    },
    category: "content",
    engine: "editor-inject",
    get engineLabel() {
      return t("drv.engine.creatorEditor");
    },
    loginUrl: "https://creator.xiaohongshu.com/login",
    draftBoxUrl: "https://creator.xiaohongshu.com/new/note-manager",
    editorUrl: "https://creator.xiaohongshu.com/publish/publish?from=menu&target=image",
    cookieDomains: ["xiaohongshu.com"],
    highRiskMultiAccount: true,
    get description() {
      return t("drv.xiaohongshu.description");
    },
    accentColor: "#FF2442",
  },

  async checkSession(fetcher = fetch): Promise<ExtensionPlatformSession> {
    const checkedAt = new Date().toISOString();
    try {
      const response = await fetcher("https://creator.xiaohongshu.com/api/galaxy/user/info", {
        method: "GET",
        credentials: "include",
      });
      if (!response.ok) {
        return { platform: ExtensionPlatformId.Xiaohongshu, loggedIn: false, checkedAt };
      }
      const json = (await response.json()) as {
        success?: boolean;
        code?: number;
        data?: { userId?: string; userName?: string; userAvatar?: string; redId?: string };
      };
      if ((json.success || json.code === 0) && json.data?.userName) {
        const uid = json.data.userId || json.data.redId || json.data.userName;
        return {
          platform: ExtensionPlatformId.Xiaohongshu,
          loggedIn: true,
          platformUserId: String(uid),
          username: json.data.userName,
          ...(json.data.userAvatar ? { avatarUrl: json.data.userAvatar } : {}),
          profileUrl: "https://creator.xiaohongshu.com/new/home",
          checkedAt,
        };
      }
      return { platform: ExtensionPlatformId.Xiaohongshu, loggedIn: false, checkedAt };
    } catch (error) {
      return {
        platform: ExtensionPlatformId.Xiaohongshu,
        loggedIn: false,
        checkedAt,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },

  async publish(context: DriverExecutionContext) {
    const fetcher = context.fetcher ?? fetch;
    context.reportProgress(t("drv.xiaohongshu.verify"), 15);
    const session = await this.checkSession(fetcher);
    if (!session.loggedIn) {
      throw new PlatformDriverError("NOT_LOGGED_IN", t("drv.xiaohongshu.notLoggedIn"));
    }

    context.reportProgress(t("drv.xiaohongshu.assets"), 30);
    const files: SerializedFileAsset[] = [];
    for (const asset of context.payload.assets.slice(0, 9)) {
      const loaded = await context.loadAsset(asset.id);
      files.push({
        filename: loaded.filename,
        mimeType: loaded.mimeType,
        base64: bytesToBase64(loaded.bytes),
      });
    }

    context.reportProgress(t("drv.xiaohongshu.openEditor"), 50);
    const tab = await openAndWaitForTab(this.meta.editorUrl, { active: false });
    const tabId = tab.id!;
    const isolatedAccount = Boolean(context.payload.targetAccount);
    let keepTab = false;
    try {
      context.reportProgress(t("drv.xiaohongshu.inject"), 75);
      const tagsSuffix = (context.payload.tags ?? [])
        .slice(0, 6)
        .map((tag) => (tag.startsWith("#") ? tag : `#${tag}`))
        .join(" ");
      const fullBody = [context.payload.content.trim(), tagsSuffix].filter(Boolean).join("\n\n");

      const injected = await executeInTab(
        tabId,
        async (input: {
          title: string;
          body: string;
          files: SerializedFileAsset[];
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

          // Switch to "上传图文" tab if currently on video tab.
          const tabs = [
            ...document.querySelectorAll<HTMLElement>(".creator-tab, [role='tab'], span"),
          ];
          const imageTab = tabs.find((el) => el.textContent?.trim() === "上传图文");
          if (imageTab) {
            imageTab.click();
            await sleep(600);
          }

          if (input.files.length > 0) {
            const fileInput = await waitFor<HTMLInputElement>(
              [
                'input[type="file"][accept*="image"]',
                'input.upload-input[type="file"]',
                'input[type="file"]',
              ],
              12_000,
            );
            if (fileInput) {
              const dt = new DataTransfer();
              for (const item of input.files) {
                const bin = atob(item.base64);
                const bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
                dt.items.add(new File([bytes], item.filename, { type: item.mimeType }));
              }
              fileInput.files = dt.files;
              fileInput.dispatchEvent(new Event("change", { bubbles: true }));
              await sleep(2200);
            }
          }

          const titleInput = await waitFor<HTMLInputElement>(
            [
              'input[placeholder*="填写标题"]',
              'input.d-text[placeholder*="标题"]',
              'input[maxlength="20"]',
            ],
            15_000,
          );
          if (!titleInput) {
            return {
              ok: false,
              code: "EDITOR_NOT_FOUND",
              message: input.messages.titleNotFound,
            };
          }

          const nativeSetter = Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            "value",
          )?.set;
          nativeSetter?.call(titleInput, input.title.slice(0, 20));
          titleInput.dispatchEvent(new Event("input", { bubbles: true }));
          titleInput.dispatchEvent(new Event("change", { bubbles: true }));

          const editor = await waitFor<HTMLElement>(
            [
              ".tiptap.ProseMirror[contenteditable='true']",
              "#post-textarea",
              "[contenteditable='true'][data-placeholder]",
              "[contenteditable='true']",
            ],
            8_000,
          );
          if (editor) {
            editor.focus();
            editor.innerHTML = "";
            const paragraphs = input.body.split(/\n{2,}/);
            for (const para of paragraphs) {
              const p = document.createElement("p");
              p.textContent = para;
              editor.appendChild(p);
            }
            editor.dispatchEvent(new InputEvent("input", { bubbles: true, data: input.body }));
          }

          await sleep(800);
          let draftSaved = false;
          if (input.draftOnly) {
            const buttons = [...document.querySelectorAll<HTMLButtonElement>("button")];
            const draftBtn = buttons.find((btn) =>
              /暂存离开|存草稿|保存草稿/.test(btn.textContent?.trim() ?? ""),
            );
            if (draftBtn) {
              draftBtn.click();
              draftSaved = true;
              await sleep(1500);
            } else {
              await sleep(2000);
            }
          }

          return { ok: true, url: window.location.href, draftSaved };
        },
        [
          {
            title: context.payload.title.slice(0, 20),
            body: fullBody,
            files,
            draftOnly: context.draftOnly,
            messages: {
              loginRedirect: t("drv.xiaohongshu.loginRedirect"),
              titleNotFound: t("drv.xiaohongshu.titleNotFound"),
            },
          },
        ],
      );

      if (!injected.ok) {
        throw new PlatformDriverError(
          (injected.code as "NOT_LOGGED_IN" | "EDITOR_NOT_FOUND") ?? "API_ERROR",
          injected.message ?? t("drv.xiaohongshu.injectFailed"),
        );
      }

      if (!isolatedAccount && !injected.draftSaved) {
        keepTab = true;
        await chrome.tabs.update(tabId, { active: true }).catch(() => undefined);
      }

      context.reportProgress(t("drv.xiaohongshu.done"), 100);
      return {
        externalId: `xhs-${context.deliveryId.slice(-10)}`,
        url: injected.url || this.meta.draftBoxUrl,
        stage: "draft",
        message: t("drv.xiaohongshu.result"),
      };
    } finally {
      if (!keepTab) {
        await chrome.tabs.remove(tabId).catch(() => undefined);
      }
    }
  },
};
