import { ExtensionPlatformId, type ExtensionPlatformSession } from "@trendpublish/contracts";
import { t } from "../i18n/index.ts";
import { stripUnresolvedAssetHtml } from "./asset-resolver.ts";
import { PlatformDriverError, type DriverExecutionContext, type PlatformDriver } from "./types.ts";

async function readBiliCsrf(): Promise<string> {
  if (!chrome.cookies?.get) return "";
  const cookie = await chrome.cookies.get({
    url: "https://www.bilibili.com",
    name: "bili_jct",
  });
  return cookie?.value ?? "";
}

export const bilibiliDriver: PlatformDriver = {
  meta: {
    id: ExtensionPlatformId.Bilibili,
    get name() {
      return t("drv.bilibili.name");
    },
    get shortName() {
      return t("drv.bilibili.shortName");
    },
    category: "content",
    engine: "web-api",
    get engineLabel() {
      return t("drv.engine.webApi");
    },
    loginUrl: "https://passport.bilibili.com/login",
    draftBoxUrl: "https://member.bilibili.com/platform/upload-manager/article",
    editorUrl: "https://member.bilibili.com/platform/upload/text/edit",
    cookieDomains: ["bilibili.com"],
    get description() {
      return t("drv.bilibili.description");
    },
    accentColor: "#FB7299",
  },

  async checkSession(fetcher = fetch): Promise<ExtensionPlatformSession> {
    const checkedAt = new Date().toISOString();
    try {
      const response = await fetcher("https://api.bilibili.com/x/web-interface/nav", {
        method: "GET",
        credentials: "include",
      });
      if (!response.ok) {
        return { platform: ExtensionPlatformId.Bilibili, loggedIn: false, checkedAt };
      }
      const json = (await response.json()) as {
        code?: number;
        data?: { isLogin?: boolean; mid?: number; uname?: string; face?: string };
      };
      if (json.code === 0 && json.data?.isLogin && json.data.mid) {
        return {
          platform: ExtensionPlatformId.Bilibili,
          loggedIn: true,
          platformUserId: String(json.data.mid),
          username: json.data.uname || String(json.data.mid),
          ...(json.data.face ? { avatarUrl: json.data.face } : {}),
          profileUrl: `https://space.bilibili.com/${json.data.mid}`,
          checkedAt,
        };
      }
      return { platform: ExtensionPlatformId.Bilibili, loggedIn: false, checkedAt };
    } catch (error) {
      return {
        platform: ExtensionPlatformId.Bilibili,
        loggedIn: false,
        checkedAt,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },

  async publish(context: DriverExecutionContext) {
    const fetcher = context.fetcher ?? fetch;
    context.reportProgress(t("drv.bilibili.verify"), 15);
    const session = await this.checkSession(fetcher);
    if (!session.loggedIn) {
      throw new PlatformDriverError("NOT_LOGGED_IN", t("drv.bilibili.notLoggedIn"));
    }

    const csrf = await readBiliCsrf();
    if (!csrf) {
      throw new PlatformDriverError("NOT_LOGGED_IN", t("drv.bilibili.noCsrf"));
    }

    let html = context.payload.html ?? context.payload.content;
    let bannerUrl = "";

    for (const [index, asset] of context.payload.assets.entries()) {
      context.reportProgress(
        t("drv.bilibili.upload", { current: index + 1, total: context.payload.assets.length }),
        25 + Math.round(((index + 1) / Math.max(1, context.payload.assets.length)) * 35),
      );
      let uploadedUrl = asset.sourceUrl ?? "";
      try {
        const loaded = await context.loadAsset(asset.id);
        const form = new FormData();
        form.append(
          "binary",
          new Blob([new Uint8Array(loaded.bytes)], { type: loaded.mimeType }),
          loaded.filename,
        );
        form.append("csrf", csrf);
        const uploadRes = await fetcher(
          "https://api.bilibili.com/x/article/creative/article/upcover",
          {
            method: "POST",
            credentials: "include",
            body: form,
          },
        );
        if (uploadRes.ok) {
          const uploadJson = (await uploadRes.json()) as {
            code?: number;
            data?: { url?: string };
          };
          if (uploadJson.code === 0 && uploadJson.data?.url) {
            uploadedUrl = uploadJson.data.url;
          }
        }
      } catch {
        // Keep external URL fallback if upload fails.
      }
      if (uploadedUrl) {
        html = html.split(`asset://${encodeURIComponent(asset.id)}`).join(uploadedUrl);
        if (asset.role === "cover" && !bannerUrl) {
          bannerUrl = uploadedUrl;
        }
      }
    }
    html = stripUnresolvedAssetHtml(html);

    context.reportProgress(t("drv.bilibili.createDraft"), 75);
    const body = new URLSearchParams({
      title: context.payload.title.slice(0, 40),
      content: html,
      summary: context.payload.digest.slice(0, 120),
      category: "0",
      reprint: "0",
      original: "1",
      ...(bannerUrl ? { banner_url: bannerUrl } : {}),
      csrf,
    });
    const draftRes = await fetcher("https://api.bilibili.com/x/article/creative/draft/addupdate", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body,
    });
    if (!draftRes.ok) {
      throw new PlatformDriverError(
        "API_ERROR",
        t("drv.bilibili.draftHttp", { status: draftRes.status }),
      );
    }
    const draftJson = (await draftRes.json()) as {
      code?: number;
      message?: string;
      data?: { aid?: number | string };
    };
    if (draftJson.code !== 0 || !draftJson.data?.aid) {
      throw new PlatformDriverError(
        draftJson.code === -101 ? "NOT_LOGGED_IN" : "API_ERROR",
        draftJson.message || t("drv.bilibili.noDraftId"),
      );
    }

    const aid = String(draftJson.data.aid);
    context.reportProgress(t("drv.bilibili.done"), 100);
    return {
      externalId: aid,
      url: `https://member.bilibili.com/platform/upload/text/edit?aid=${aid}`,
      stage: "draft",
      message: t("drv.bilibili.result"),
    };
  },
};
