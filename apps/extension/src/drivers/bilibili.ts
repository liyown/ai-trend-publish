import { ExtensionPlatformId, type ExtensionPlatformSession } from "@trendpublish/contracts";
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
    name: "哔哩哔哩专栏",
    shortName: "B站专栏",
    category: "content",
    engine: "web-api",
    engineLabel: "Web API 直写",
    loginUrl: "https://passport.bilibili.com/login",
    draftBoxUrl: "https://member.bilibili.com/platform/upload-manager/article",
    editorUrl: "https://member.bilibili.com/platform/upload/text/edit",
    cookieDomains: ["bilibili.com"],
    description: "复用本机 B 站登录态，自动上传配图并直写哔哩哔哩专栏草稿箱。",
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
    context.reportProgress("校验 B 站登录态…", 15);
    const session = await this.checkSession(fetcher);
    if (!session.loggedIn) {
      throw new PlatformDriverError("NOT_LOGGED_IN", "未检测到 B 站登录态，请先登录 bilibili.com");
    }

    const csrf = await readBiliCsrf();
    if (!csrf) {
      throw new PlatformDriverError(
        "NOT_LOGGED_IN",
        "未读取到 B 站 CSRF 凭证（bili_jct），请刷新 B 站页面或重新登录",
      );
    }

    let html = context.payload.html ?? context.payload.content;
    let bannerUrl = "";

    for (const [index, asset] of context.payload.assets.entries()) {
      context.reportProgress(
        `上传配图到 B 站专栏 (${index + 1}/${context.payload.assets.length})…`,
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

    context.reportProgress("写入 B 站专栏草稿…", 75);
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
      throw new PlatformDriverError("API_ERROR", `B 站专栏草稿接口返回 HTTP ${draftRes.status}`);
    }
    const draftJson = (await draftRes.json()) as {
      code?: number;
      message?: string;
      data?: { aid?: number | string };
    };
    if (draftJson.code !== 0 || !draftJson.data?.aid) {
      throw new PlatformDriverError(
        draftJson.code === -101 ? "NOT_LOGGED_IN" : "API_ERROR",
        draftJson.message || "B 站专栏未返回草稿 ID",
      );
    }

    const aid = String(draftJson.data.aid);
    context.reportProgress("已写入 B 站专栏草稿箱", 100);
    return {
      externalId: aid,
      url: `https://member.bilibili.com/platform/upload/text/edit?aid=${aid}`,
      stage: "draft",
      message: "已写入哔哩哔哩专栏草稿箱，可在创作中心选择分类并提交审核",
    };
  },
};
