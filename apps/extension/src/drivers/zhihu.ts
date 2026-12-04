import { ExtensionPlatformId, type ExtensionPlatformSession } from "@trendpublish/contracts";
import { PlatformDriverError, type DriverExecutionContext, type PlatformDriver } from "./types.ts";

export const zhihuDriver: PlatformDriver = {
  meta: {
    id: ExtensionPlatformId.Zhihu,
    name: "知乎专栏",
    shortName: "知乎",
    category: "content",
    engine: "web-api",
    engineLabel: "Web API 直写",
    loginUrl: "https://www.zhihu.com/signin",
    draftBoxUrl: "https://www.zhihu.com/creator/manage/creation/draft",
    editorUrl: "https://zhuanlan.zhihu.com/write",
    cookieDomains: ["zhihu.com"],
    description: "复用本机知乎登录态，自动转存图片并写入知乎专栏草稿箱。",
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
    context.reportProgress("校验知乎登录态…", 15);
    const session = await this.checkSession(fetcher);
    if (!session.loggedIn) {
      throw new PlatformDriverError("NOT_LOGGED_IN", "未检测到知乎登录状态，请先在浏览器登录知乎");
    }

    let html = context.payload.html ?? context.payload.content;
    let coverUrl: string | undefined;

    const imageAssets = context.payload.assets;
    for (const [index, asset] of imageAssets.entries()) {
      context.reportProgress(
        `上传图片到知乎图床 (${index + 1}/${imageAssets.length})…`,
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

    context.reportProgress("创建知乎专栏草稿…", 75);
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
      throw new PlatformDriverError(
        "NOT_LOGGED_IN",
        "知乎登录态已失效或触发安全验证，请刷新知乎页面",
      );
    }
    if (!draftRes.ok) {
      throw new PlatformDriverError("API_ERROR", `知乎草稿接口返回 HTTP ${draftRes.status}`);
    }

    const draftJson = (await draftRes.json()) as { id?: string | number };
    if (!draftJson.id) {
      throw new PlatformDriverError("API_ERROR", "知乎未返回有效的草稿 ID");
    }

    const draftId = String(draftJson.id);
    context.reportProgress("已写入知乎专栏草稿箱", 100);
    return {
      externalId: draftId,
      url: `https://zhuanlan.zhihu.com/p/${draftId}/edit`,
      stage: "draft",
      message: "已写入知乎专栏草稿箱，可在知乎编辑器核对排版后发布",
    };
  },
};
