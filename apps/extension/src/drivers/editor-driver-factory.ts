import type { ExtensionPlatformSession } from "@trendpublish/contracts";
import { resolveHtmlAssets, resolveMarkdownAssets } from "./asset-resolver.ts";
import {
  publishInNavigatingEditor,
  type EditorSession,
  type NavigatingEditorSpec,
} from "./editor-navigation.ts";
import { runEditorPage, type EditorContent, type EditorPageOptions } from "./editor-page.ts";
import { t } from "../i18n/index.ts";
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
    editorUrl?: URL;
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
    navigation?: NavigatingEditorSpec;
  };
}

export function createEditorInjectDriver(spec: EditorPlatformSpec): PlatformDriver {
  async function probe(fetcher: typeof fetch): Promise<EditorSession> {
    const checkedAt = new Date().toISOString();
    try {
      const { editorUrl, ...account } = await spec.probeSession(fetcher);
      return {
        session: { platform: spec.meta.id, checkedAt, ...account },
        editorUrl,
      };
    } catch (error) {
      return {
        session: {
          platform: spec.meta.id,
          loggedIn: false,
          checkedAt,
          error: error instanceof Error ? error.message : String(error),
        },
      };
    }
  }

  if (!spec.meta.tier) {
    Object.defineProperty(spec.meta, "tier", {
      value: "experimental",
      enumerable: true,
      configurable: true,
    });
  }

  return {
    meta: spec.meta,

    async checkSession(fetcher = fetch): Promise<ExtensionPlatformSession> {
      return (await probe(fetcher)).session;
    },

    async publish(context: DriverExecutionContext) {
      const fetcher = context.fetcher ?? fetch;
      context.reportProgress(t("drv.editor.verify", { platform: spec.meta.shortName }), 15);
      const initialSession = await probe(fetcher);
      if (!initialSession.session.loggedIn && !spec.editor.navigation) {
        throw new PlatformDriverError(
          "NOT_LOGGED_IN",
          t("drv.editor.notLoggedIn", { platform: spec.meta.name }),
        );
      }

      const files: SerializedFileAsset[] = [];
      if (spec.editor.uploadFiles) {
        context.reportProgress(t("drv.editor.assets", { platform: spec.meta.shortName }), 30);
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

      const htmlBody =
        spec.editor.mode === "html"
          ? await resolveHtmlAssets(context.payload.html ?? context.payload.content, context)
          : resolveMarkdownAssets(context.payload.html ?? context.payload.content, context);
      const markdownBody = resolveMarkdownAssets(
        context.payload.markdown ?? context.payload.content,
        context,
      );
      const tagsSuffix = (context.payload.tags ?? [])
        .slice(0, 6)
        .map((tag) => (tag.startsWith("#") ? tag : `#${tag}`))
        .join(" ");
      const plainBody = [context.payload.content.trim(), tagsSuffix].filter(Boolean).join("\n\n");

      const options: EditorPageOptions = {
        mode: spec.editor.mode,
        loginUrlPattern: spec.editor.loginUrlPattern,
        tabSwitchText: spec.editor.tabSwitchText,
        fileInputSelectors: spec.editor.fileInputSelectors,
        titleSelectors: spec.editor.titleSelectors,
        bodySelectors: spec.editor.bodySelectors,
        draftButtonPattern: spec.editor.draftButtonPattern,
        notFoundHint: spec.editor.notFoundHint,
        messages: {
          loginRedirect: t("drv.editor.loginRedirect"),
          titleNotFound: t("drv.editor.titleNotFound"),
          bodyNotFound: t("drv.editor.bodyNotFound"),
        },
      };
      const content: EditorContent = {
        title: context.payload.title.slice(0, spec.editor.maxTitleLength ?? 100),
        html: htmlBody,
        markdown: markdownBody,
        plain: plainBody,
        files,
      };

      if (spec.editor.navigation) {
        return await publishInNavigatingEditor({
          context,
          meta: spec.meta,
          options,
          content,
          navigation: spec.editor.navigation,
          initialSession,
          checkSession: () => probe(fetcher),
        });
      }

      context.reportProgress(t("drv.editor.openEditor", { platform: spec.meta.shortName }), 50);
      const tab = await openAndWaitForTab(spec.meta.editorUrl, { active: false });
      const tabId = tab.id!;
      const isolatedAccount = Boolean(context.payload.targetAccount);
      let keepTab = false;
      try {
        context.reportProgress(t("drv.editor.inject", { platform: spec.meta.shortName }), 75);
        const injected = await executeInTab(tabId, runEditorPage, [
          options,
          { phase: "legacy", content, draftOnly: context.draftOnly },
        ]);

        if (injected.status !== "complete") {
          throw new PlatformDriverError(
            injected.status === "login" ? "NOT_LOGGED_IN" : "EDITOR_NOT_FOUND",
            "message" in injected
              ? injected.message
              : t("drv.editor.injectFailed", { platform: spec.meta.name }),
          );
        }

        if (!isolatedAccount && !injected.draftSaved) {
          keepTab = true;
          await chrome.tabs.update(tabId, { active: true }).catch(() => undefined);
        }

        context.reportProgress(t("drv.editor.done", { platform: spec.meta.shortName }), 100);
        return {
          externalId: `${spec.meta.id}-${context.deliveryId.slice(-10)}`,
          url: injected.url || spec.meta.draftBoxUrl,
          stage: "draft",
          message: t("drv.editor.result", { platform: spec.meta.name }),
        };
      } finally {
        if (!keepTab) {
          await chrome.tabs.remove(tabId).catch(() => undefined);
        }
      }
    },
  };
}
