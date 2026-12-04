import { ExtensionPlatformId, type ExtensionPlatformSession } from "@trendpublish/contracts";
import { PlatformDriverError, type DriverExecutionContext, type PlatformDriver } from "./types.ts";

export const juejinDriver: PlatformDriver = {
  meta: {
    id: ExtensionPlatformId.Juejin,
    name: "稀土掘金",
    shortName: "掘金",
    category: "tech",
    engine: "web-api",
    engineLabel: "Web API 直写",
    loginUrl: "https://juejin.cn/login",
    draftBoxUrl: "https://juejin.cn/creator/content/article/drafts",
    editorUrl: "https://juejin.cn/editor/drafts/new",
    cookieDomains: ["juejin.cn"],
    description: "复用本机掘金登录态，原生写入 Markdown 与配图至掘金草稿箱。",
    accentColor: "#1E80FF",
  },

  async checkSession(fetcher = fetch): Promise<ExtensionPlatformSession> {
    const checkedAt = new Date().toISOString();
    try {
      const response = await fetcher("https://api.juejin.cn/user_api/v1/user/get", {
        method: "GET",
        credentials: "include",
      });
      const json = (await response.json()) as {
        err_no?: number;
        data?: { user_id?: string; user_name?: string; avatar_large?: string };
      };
      if (json.err_no === 0 && json.data?.user_id) {
        return {
          platform: ExtensionPlatformId.Juejin,
          loggedIn: true,
          platformUserId: String(json.data.user_id),
          username: json.data.user_name || json.data.user_id,
          ...(json.data.avatar_large ? { avatarUrl: json.data.avatar_large } : {}),
          profileUrl: `https://juejin.cn/user/${json.data.user_id}`,
          checkedAt,
        };
      }
      return {
        platform: ExtensionPlatformId.Juejin,
        loggedIn: false,
        checkedAt,
      };
    } catch (error) {
      return {
        platform: ExtensionPlatformId.Juejin,
        loggedIn: false,
        checkedAt,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },

  async publish(context: DriverExecutionContext) {
    const fetcher = context.fetcher ?? fetch;
    context.reportProgress("校验掘金登录态…", 15);
    const session = await this.checkSession(fetcher);
    if (!session.loggedIn) {
      throw new PlatformDriverError("NOT_LOGGED_IN", "未检测到掘金登录状态，请先在浏览器登录掘金");
    }

    let markdown = context.payload.markdown ?? context.payload.content;
    let coverImageUrl = "";

    const imageAssets = context.payload.assets;
    for (const [index, asset] of imageAssets.entries()) {
      context.reportProgress(
        `上传图片 (${index + 1}/${imageAssets.length})…`,
        25 + Math.round(((index + 1) / Math.max(1, imageAssets.length)) * 35),
      );
      let uploadedUrl = asset.sourceUrl ?? "";
      try {
        const loaded = await context.loadAsset(asset.id);
        const form = new FormData();
        form.append(
          "file",
          new Blob([new Uint8Array(loaded.bytes)], { type: loaded.mimeType }),
          loaded.filename,
        );
        const uploadRes = await fetcher("https://api.juejin.cn/image_api/v1/image/upload", {
          method: "POST",
          credentials: "include",
          body: form,
        });
        if (uploadRes.ok) {
          const uploadJson = (await uploadRes.json()) as {
            err_no?: number;
            data?: { main_url?: string; url?: string };
          };
          const url = uploadJson.data?.main_url ?? uploadJson.data?.url;
          if (url) uploadedUrl = url;
        }
      } catch {
        // Fall back to external sourceUrl if upload endpoint rejects this asset.
      }
      if (uploadedUrl) {
        markdown = markdown.split(`asset://${encodeURIComponent(asset.id)}`).join(uploadedUrl);
        if (asset.role === "cover" && !coverImageUrl) {
          coverImageUrl = uploadedUrl;
        }
      }
    }

    context.reportProgress("创建掘金草稿…", 75);
    const createRes = await fetcher("https://api.juejin.cn/content_api/v1/article_draft/create", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        category_id: "0",
        tag_ids: [],
        link_url: "",
        cover_image: coverImageUrl,
        is_gfw: 0,
        title: context.payload.title.slice(0, 80),
        brief_content: context.payload.digest.slice(0, 100),
        is_english: 0,
        is_original: 1,
        edit_type: 10,
        html_content: "deprecated",
        mark_content: markdown,
        theme_ids: [],
      }),
    });

    if (!createRes.ok) {
      throw new PlatformDriverError("API_ERROR", `掘金草稿接口返回 HTTP ${createRes.status}`);
    }

    const createJson = (await createRes.json()) as {
      err_no?: number;
      err_msg?: string;
      data?: { id?: string };
    };
    if (createJson.err_no !== 0 || !createJson.data?.id) {
      throw new PlatformDriverError(
        createJson.err_no === 403 ? "NOT_LOGGED_IN" : "API_ERROR",
        createJson.err_msg || "掘金未返回草稿 ID",
      );
    }

    const draftId = createJson.data.id;
    context.reportProgress("已写入掘金草稿箱", 100);
    return {
      externalId: draftId,
      url: `https://juejin.cn/editor/drafts/${draftId}`,
      stage: "draft",
      message: "已写入掘金草稿箱，可在编辑器中核对分类与标签后发布",
    };
  },
};
