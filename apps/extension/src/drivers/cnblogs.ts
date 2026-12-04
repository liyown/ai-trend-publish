import { ExtensionPlatformId, type ExtensionPlatformSession } from "@trendpublish/contracts";
import { PlatformDriverError, type DriverExecutionContext, type PlatformDriver } from "./types.ts";

export const cnblogsDriver: PlatformDriver = {
  meta: {
    id: ExtensionPlatformId.Cnblogs,
    name: "博客园",
    shortName: "博客园",
    category: "tech",
    engine: "web-api",
    engineLabel: "Web API 直写",
    loginUrl: "https://account.cnblogs.com/signin",
    draftBoxUrl: "https://i.cnblogs.com/posts",
    editorUrl: "https://i.cnblogs.com/posts/edit",
    cookieDomains: ["cnblogs.com"],
    description: "复用本机博客园登录态，原生写入 Markdown 随笔草稿至博客园后台。",
    accentColor: "#2B7DE9",
  },

  async checkSession(fetcher = fetch): Promise<ExtensionPlatformSession> {
    const checkedAt = new Date().toISOString();
    try {
      const response = await fetcher("https://i.cnblogs.com/api/user", {
        method: "GET",
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        return { platform: ExtensionPlatformId.Cnblogs, loggedIn: false, checkedAt };
      }
      const data = (await response.json()) as {
        spaceUserId?: number | string;
        blogId?: number | string;
        blogApp?: string;
        displayName?: string;
        avatarName?: string;
      };
      if (data.spaceUserId || data.blogApp) {
        return {
          platform: ExtensionPlatformId.Cnblogs,
          loggedIn: true,
          platformUserId: String(data.spaceUserId ?? data.blogApp),
          username: data.displayName || data.blogApp || String(data.spaceUserId),
          ...(data.avatarName ? { avatarUrl: data.avatarName } : {}),
          ...(data.blogApp ? { profileUrl: `https://www.cnblogs.com/${data.blogApp}` } : {}),
          checkedAt,
        };
      }
      return { platform: ExtensionPlatformId.Cnblogs, loggedIn: false, checkedAt };
    } catch (error) {
      return {
        platform: ExtensionPlatformId.Cnblogs,
        loggedIn: false,
        checkedAt,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },

  async publish(context: DriverExecutionContext) {
    const fetcher = context.fetcher ?? fetch;
    context.reportProgress("校验博客园登录态…", 15);
    const session = await this.checkSession(fetcher);
    if (!session.loggedIn) {
      throw new PlatformDriverError("NOT_LOGGED_IN", "未检测到博客园登录态，请先登录 cnblogs.com");
    }

    let markdown = context.payload.markdown ?? context.payload.content;
    for (const asset of context.payload.assets) {
      if (asset.sourceUrl) {
        markdown = markdown.split(`asset://${encodeURIComponent(asset.id)}`).join(asset.sourceUrl);
      }
    }

    context.reportProgress("保存博客园 Markdown 草稿…", 75);
    const response = await fetcher("https://i.cnblogs.com/api/posts", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        id: null,
        postType: 1,
        accessPermission: 0,
        title: context.payload.title.slice(0, 120),
        postBody: markdown,
        description: context.payload.digest.slice(0, 200),
        tags: context.payload.tags?.slice(0, 5) ?? [],
        isPublished: false,
        isMarkdown: true,
        isAllowComments: true,
        includeInMainSyndication: true,
        isPinned: false,
        displayOnHomePage: false,
        inSiteCandidate: false,
      }),
    });

    if (response.status === 401 || response.status === 403) {
      throw new PlatformDriverError("NOT_LOGGED_IN", "博客园登录态已失效，请重新登录");
    }
    if (!response.ok) {
      throw new PlatformDriverError("API_ERROR", `博客园保存草稿失败（HTTP ${response.status}）`);
    }

    const result = (await response.json()) as { id?: number | string; url?: string };
    const postId = result.id ? String(result.id) : `cnblogs-${context.deliveryId.slice(-8)}`;
    context.reportProgress("已写入博客园草稿箱", 100);
    return {
      externalId: postId,
      url: result.id
        ? `https://i.cnblogs.com/posts/edit;postId=${result.id}`
        : this.meta.draftBoxUrl,
      stage: "draft",
      message: "已写入博客园随笔草稿箱",
    };
  },
};
