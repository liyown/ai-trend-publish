import type { ExtensionPlatformSession } from "@trendpublish/contracts";
import {
  bytesToBase64,
  executeInTab,
  openAndWaitForTab,
  type SerializedFileAsset,
} from "../lib/tab-injector.ts";
import {
  PlatformDriverError,
  type DriverExecutionContext,
  type PlatformDriver,
  type PlatformMeta,
} from "./types.ts";

export interface EditorPlatformSpec {
  meta: PlatformMeta;
  /** Checks whether the user is logged into the platform and extracts platformUserId + display info. */
  probeSession(fetcher: typeof fetch): Promise<{
    loggedIn: boolean;
    platformUserId?: string;
    username?: string;
    avatarUrl?: string;
    profileUrl?: string;
  }>;
  editor: {
    mode: "html" | "markdown" | "short-note";
    maxTitleLength?: number;
    loginUrlPattern?: string;
    tabSwitchText?: string;
    uploadFiles?: boolean;
    maxImages?: number;
    fileInputSelectors?: string[];
    titleSelectors: string[];
    bodySelectors: string[];
    draftButtonPattern?: string;
    notFoundHint?: string;
  };
}

export function createEditorInjectDriver(spec: EditorPlatformSpec): PlatformDriver {
  return {
    meta: spec.meta,

    async checkSession(fetcher = fetch): Promise<ExtensionPlatformSession> {
      const checkedAt = new Date().toISOString();
      try {
        const result = await spec.probeSession(fetcher);
        if (!result.loggedIn) {
          return { platform: spec.meta.id, loggedIn: false, checkedAt };
        }
        return {
          platform: spec.meta.id,
          loggedIn: true,
          ...(result.platformUserId ? { platformUserId: result.platformUserId } : {}),
          ...(result.username ? { username: result.username } : {}),
          ...(result.avatarUrl ? { avatarUrl: result.avatarUrl } : {}),
          ...(result.profileUrl ? { profileUrl: result.profileUrl } : {}),
          checkedAt,
        };
      } catch (error) {
        return {
          platform: spec.meta.id,
          loggedIn: false,
          checkedAt,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },

    async publish(context: DriverExecutionContext) {
      const fetcher = context.fetcher ?? fetch;
      context.reportProgress(`校验${spec.meta.shortName}登录态…`, 15);
      const session = await this.checkSession(fetcher);
      if (!session.loggedIn) {
        throw new PlatformDriverError(
          "NOT_LOGGED_IN",
          `未检测到${spec.meta.name}登录态，请先在扩展中引导登录或打开平台完成登录`,
        );
      }

      const files: SerializedFileAsset[] = [];
      if (spec.editor.uploadFiles) {
        context.reportProgress(`准备${spec.meta.shortName}配图资产…`, 30);
        const maxImages = spec.editor.maxImages ?? 9;
        for (const asset of context.payload.assets.slice(0, maxImages)) {
          try {
            const loaded = await context.loadAsset(asset.id);
            files.push({
              filename: loaded.filename,
              mimeType: loaded.mimeType,
              base64: bytesToBase64(loaded.bytes),
            });
          } catch {
            // Continue with remaining assets.
          }
        }
      }

      const resolveAssetUrls = (text: string): string => {
        let out = text;
        for (const asset of context.payload.assets) {
          if (asset.sourceUrl) {
            out = out.split(`asset://${encodeURIComponent(asset.id)}`).join(asset.sourceUrl);
          }
        }
        return out;
      };

      const htmlBody = resolveAssetUrls(context.payload.html ?? context.payload.content);
      const markdownBody = resolveAssetUrls(context.payload.markdown ?? context.payload.content);
      const tagsSuffix = (context.payload.tags ?? [])
        .slice(0, 6)
        .map((tag) => (tag.startsWith("#") ? tag : `#${tag}`))
        .join(" ");
      const plainBody = [context.payload.content.trim(), tagsSuffix].filter(Boolean).join("\n\n");

      context.reportProgress(`打开${spec.meta.shortName}创作者编辑器…`, 50);
      const tab = await openAndWaitForTab(spec.meta.editorUrl, { active: false });
      const tabId = tab.id!;

      context.reportProgress(`注入标题与正文至${spec.meta.shortName}…`, 75);
      const injected = await executeInTab(
        tabId,
        async (input: {
          mode: "html" | "markdown" | "short-note";
          title: string;
          html: string;
          markdown: string;
          plain: string;
          files: SerializedFileAsset[];
          loginUrlPattern?: string;
          tabSwitchText?: string;
          fileInputSelectors?: string[];
          titleSelectors: string[];
          bodySelectors: string[];
          draftButtonPattern?: string;
          notFoundHint?: string;
          draftOnly: boolean;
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

          if (
            input.loginUrlPattern &&
            new RegExp(input.loginUrlPattern, "i").test(window.location.href)
          ) {
            return { ok: false, code: "NOT_LOGGED_IN", message: "目标平台跳转到了登录页" };
          }

          if (input.tabSwitchText) {
            const candidates = [
              ...document.querySelectorAll<HTMLElement>("[role='tab'], button, a, span, div"),
            ];
            const match = candidates.find((el) => el.textContent?.trim() === input.tabSwitchText);
            if (match) {
              match.click();
              await sleep(600);
            }
          }

          if (input.files.length > 0 && input.fileInputSelectors?.length) {
            const fileInput = await waitFor<HTMLInputElement>(input.fileInputSelectors, 12_000);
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
              await sleep(2000);
            }
          }

          if (input.titleSelectors.length > 0) {
            const titleEl = await waitFor<HTMLElement>(input.titleSelectors, 15_000);
            if (!titleEl) {
              return {
                ok: false,
                code: "EDITOR_NOT_FOUND",
                message:
                  input.notFoundHint || "未找到目标平台标题输入框（请确认已登录或页面未改版）",
              };
            }
            if (titleEl instanceof HTMLInputElement || titleEl instanceof HTMLTextAreaElement) {
              const proto =
                titleEl instanceof HTMLTextAreaElement
                  ? HTMLTextAreaElement.prototype
                  : HTMLInputElement.prototype;
              Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(titleEl, input.title);
              titleEl.dispatchEvent(new Event("input", { bubbles: true }));
              titleEl.dispatchEvent(new Event("change", { bubbles: true }));
            } else {
              titleEl.focus();
              titleEl.textContent = input.title;
              titleEl.dispatchEvent(new InputEvent("input", { bubbles: true, data: input.title }));
            }
          }

          const bodyEl = await waitFor<HTMLElement>(input.bodySelectors, 12_000);
          if (!bodyEl) {
            return {
              ok: false,
              code: "EDITOR_NOT_FOUND",
              message: input.notFoundHint || "未找到目标平台正文编辑器",
            };
          }

          if (bodyEl instanceof HTMLTextAreaElement || bodyEl instanceof HTMLInputElement) {
            const value = input.mode === "markdown" ? input.markdown : input.plain;
            const proto =
              bodyEl instanceof HTMLTextAreaElement
                ? HTMLTextAreaElement.prototype
                : HTMLInputElement.prototype;
            Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(bodyEl, value);
            bodyEl.dispatchEvent(new Event("input", { bubbles: true }));
            bodyEl.dispatchEvent(new Event("change", { bubbles: true }));
          } else {
            bodyEl.focus();
            if (input.mode === "html") {
              const dt = new DataTransfer();
              dt.setData("text/html", input.html);
              dt.setData("text/plain", input.plain);
              bodyEl.dispatchEvent(
                new ClipboardEvent("paste", {
                  clipboardData: dt,
                  bubbles: true,
                  cancelable: true,
                }),
              );
              await sleep(400);
              if (!bodyEl.textContent?.trim()) {
                bodyEl.innerHTML = input.html;
                bodyEl.dispatchEvent(new InputEvent("input", { bubbles: true }));
              }
            } else if (input.mode === "markdown") {
              bodyEl.textContent = input.markdown;
              bodyEl.dispatchEvent(
                new InputEvent("input", { bubbles: true, data: input.markdown }),
              );
            } else {
              bodyEl.innerHTML = "";
              for (const paragraph of input.plain.split(/\n{2,}/)) {
                const p = document.createElement("p");
                p.textContent = paragraph;
                bodyEl.appendChild(p);
              }
              bodyEl.dispatchEvent(new InputEvent("input", { bubbles: true, data: input.plain }));
            }
          }

          await sleep(900);
          if (input.draftOnly && input.draftButtonPattern) {
            const regex = new RegExp(input.draftButtonPattern, "i");
            const buttons = [...document.querySelectorAll<HTMLElement>("button, a[role='button']")];
            const draftBtn = buttons.find((btn) => regex.test(btn.textContent?.trim() ?? ""));
            if (draftBtn) {
              draftBtn.click();
              await sleep(1200);
            }
          }

          return { ok: true, url: window.location.href };
        },
        [
          {
            mode: spec.editor.mode,
            title: context.payload.title.slice(0, spec.editor.maxTitleLength ?? 100),
            html: htmlBody,
            markdown: markdownBody,
            plain: plainBody,
            files,
            loginUrlPattern: spec.editor.loginUrlPattern,
            tabSwitchText: spec.editor.tabSwitchText,
            fileInputSelectors: spec.editor.fileInputSelectors,
            titleSelectors: spec.editor.titleSelectors,
            bodySelectors: spec.editor.bodySelectors,
            draftButtonPattern: spec.editor.draftButtonPattern,
            notFoundHint: spec.editor.notFoundHint,
            draftOnly: context.draftOnly,
          },
        ],
      );

      if (!injected.ok) {
        throw new PlatformDriverError(
          (injected.code as "NOT_LOGGED_IN" | "EDITOR_NOT_FOUND") ?? "API_ERROR",
          injected.message ?? `${spec.meta.name}编辑器注入失败`,
        );
      }

      context.reportProgress(`已注入${spec.meta.shortName}草稿`, 100);
      return {
        externalId: `${spec.meta.id}-${context.deliveryId.slice(-10)}`,
        url: injected.url || spec.meta.draftBoxUrl,
        stage: "draft",
        message: `已将内容注入${spec.meta.name}编辑器并触发草稿保存`,
      };
    },
  };
}
