import { ExtensionPlatformId, type ExtensionPlatformSession } from "@trendpublish/contracts";
import { t } from "../i18n/index.ts";
import { stripUnresolvedAssetHtml } from "./asset-resolver.ts";
import { PlatformDriverError, type DriverExecutionContext, type PlatformDriver } from "./types.ts";

export const zhihuDriver: PlatformDriver = {
  meta: {
    id: ExtensionPlatformId.Zhihu,
    get name() {
      return t("drv.zhihu.name");
    },
    get shortName() {
      return t("drv.zhihu.shortName");
    },
    category: "content",
    engine: "web-api",
    get engineLabel() {
      return t("drv.engine.webApi");
    },
    loginUrl: "https://www.zhihu.com/signin",
    draftBoxUrl: "https://www.zhihu.com/creator/manage/creation/draft",
    editorUrl: "https://zhuanlan.zhihu.com/write",
    cookieDomains: ["zhihu.com"],
    get description() {
      return t("drv.zhihu.description");
    },
    accentColor: "#0066FF",
  },

  async checkSession(fetcher = fetch): Promise<ExtensionPlatformSession> {
    const checkedAt = new Date().toISOString();
    try {
      const response = await fetcher("https://www.zhihu.com/api/v4/me", {
        method: "GET",
        credentials: "include",
      });
      if (!response.ok) {
        return { platform: ExtensionPlatformId.Zhihu, loggedIn: false, checkedAt };
      }
      const data = (await response.json()) as {
        id?: string;
        name?: string;
        avatar_url?: string;
        url_token?: string;
      };
      if (data.id) {
        return {
          platform: ExtensionPlatformId.Zhihu,
          loggedIn: true,
          platformUserId: String(data.id),
          username: data.name || data.url_token || data.id,
          ...(data.avatar_url ? { avatarUrl: data.avatar_url } : {}),
          ...(data.url_token
            ? { profileUrl: `https://www.zhihu.com/people/${data.url_token}` }
            : {}),
          checkedAt,
        };
      }
      return { platform: ExtensionPlatformId.Zhihu, loggedIn: false, checkedAt };
    } catch (error) {
      return {
        platform: ExtensionPlatformId.Zhihu,
        loggedIn: false,
        checkedAt,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },

  async publish(context: DriverExecutionContext) {
    const fetcher = context.fetcher ?? fetch;
    context.reportProgress(t("drv.zhihu.verify"), 15);
    const session = await this.checkSession(fetcher);
    if (!session.loggedIn) {
      throw new PlatformDriverError("NOT_LOGGED_IN", t("drv.zhihu.notLoggedIn"));
    }

    let html = context.payload.html ?? context.payload.content;
    let coverUrl: string | undefined;

    const imageAssets = context.payload.assets;
    for (const [index, asset] of imageAssets.entries()) {
      context.reportProgress(
        t("drv.zhihu.upload", { current: index + 1, total: imageAssets.length }),
        25 + Math.round(((index + 1) / Math.max(1, imageAssets.length)) * 35),
      );
      let uploadedUrl = asset.sourceUrl ?? "";
      try {
        const loaded = await context.loadAsset(asset.id);
        const form = new FormData();
        form.append(
          "picture",
          new Blob([new Uint8Array(loaded.bytes)], { type: loaded.mimeType }),
          loaded.filename,
        );
        form.append("source", "article");
        const uploadRes = await fetcher("https://zhuanlan.zhihu.com/api/uploaded_images", {
          method: "POST",
          credentials: "include",
          headers: { "X-Requested-With": "fetch" },
          body: form,
        });
        if (uploadRes.ok) {
          const uploadJson = (await uploadRes.json()) as { src?: string; original_src?: string };
          const url = uploadJson.src ?? uploadJson.original_src;
          if (url) uploadedUrl = url;
        }
      } catch {
        // Keep external URL fallback if upload fails.
      }
      if (uploadedUrl) {
        html = html.split(`asset://${encodeURIComponent(asset.id)}`).join(uploadedUrl);
        if (asset.role === "cover" && !coverUrl) {
          coverUrl = uploadedUrl;
        }
      }
    }
    html = stripUnresolvedAssetHtml(html);

    context.reportProgress(t("drv.zhihu.createDraft"), 75);
    const draftRes = await fetcher("https://zhuanlan.zhihu.com/api/articles/drafts", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "fetch",
      },
      body: JSON.stringify({
        title: context.payload.title.slice(0, 100),
        content: html,
        delta_time: 0,
        can_comment: true,
        ...(coverUrl ? { titleImage: coverUrl } : {}),
      }),
    });

    if (draftRes.status === 401 || draftRes.status === 403) {
      throw new PlatformDriverError("NOT_LOGGED_IN", t("drv.zhihu.sessionExpired"));
    }
    if (!draftRes.ok) {
      throw new PlatformDriverError(
        "API_ERROR",
        t("drv.zhihu.draftHttp", { status: draftRes.status }),
      );
    }

    const draftJson = (await draftRes.json()) as { id?: string | number };
    if (!draftJson.id) {
      throw new PlatformDriverError("API_ERROR", t("drv.zhihu.noDraftId"));
    }

    const draftId = String(draftJson.id);
    context.reportProgress(t("drv.zhihu.done"), 100);
    return {
      externalId: draftId,
      url: `https://zhuanlan.zhihu.com/p/${draftId}/edit`,
      stage: "draft",
      message: t("drv.zhihu.result"),
    };
  },
};
