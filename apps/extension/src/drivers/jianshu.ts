import { ExtensionPlatformId, type ExtensionPlatformSession } from "@trendpublish/contracts";
import { PlatformDriverError, type DriverExecutionContext, type PlatformDriver } from "./types.ts";

export const jianshuDriver: PlatformDriver = {
  meta: {
    id: ExtensionPlatformId.Jianshu,
    name: "简书",
    shortName: "简书",
    category: "tech",
    engine: "web-api",
    engineLabel: "Web API 直写",
    loginUrl: "https://www.jianshu.com/sign_in",
    draftBoxUrl: "https://www.jianshu.com/writer",
    editorUrl: "https://www.jianshu.com/writer",
    cookieDomains: ["jianshu.com"],
    description: "复用本机简书登录态，直写 Markdown 文章至默认文集草稿箱。",
    accentColor: "#EA6F5A",
  },

  async checkSession(fetcher = fetch): Promise<ExtensionPlatformSession> {
    const checkedAt = new Date().toISOString();
    try {
      const response = await fetcher("https://www.jianshu.com/author/current_user", {
        method: "GET",
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) {
        return { platform: ExtensionPlatformId.Jianshu, loggedIn: false, checkedAt };
      }
      const data = (await response.json()) as {
        id?: number | string;
        slug?: string;
        nickname?: string;
        avatar?: string;
      };
      if (data.id || data.slug) {
        return {
          platform: ExtensionPlatformId.Jianshu,
          loggedIn: true,
          platformUserId: String(data.id ?? data.slug),
          username: data.nickname || String(data.slug || data.id),
          ...(data.avatar ? { avatarUrl: data.avatar } : {}),
          ...(data.slug ? { profileUrl: `https://www.jianshu.com/u/${data.slug}` } : {}),
          checkedAt,
        };
      }
      return { platform: ExtensionPlatformId.Jianshu, loggedIn: false, checkedAt };
    } catch (error) {
      return {
        platform: ExtensionPlatformId.Jianshu,
        loggedIn: false,
        checkedAt,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },

  async publish(context: DriverExecutionContext) {
    const fetcher = context.fetcher ?? fetch;
    context.reportProgress("校验简书登录态…", 15);
    const session = await this.checkSession(fetcher);
    if (!session.loggedIn) {
      throw new PlatformDriverError("NOT_LOGGED_IN", "未检测到简书登录态，请先登录 jianshu.com");
    }

    context.reportProgress("读取简书文集列表…", 35);
    const notebooksRes = await fetcher("https://www.jianshu.com/author/notebooks", {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!notebooksRes.ok) {
      throw new PlatformDriverError("API_ERROR", `获取简书文集失败（HTTP ${notebooksRes.status}）`);
    }
    const notebooks = (await notebooksRes.json()) as Array<{ id?: number | string; name?: string }>;
    const notebookId = notebooks[0]?.id;
    if (!notebookId) {
      throw new PlatformDriverError(
        "API_ERROR",
        "简书账号下未找到可用文集，请先在简书新建一个文集",
      );
    }

    let markdown = context.payload.markdown ?? context.payload.content;
    for (const asset of context.payload.assets) {
      if (asset.sourceUrl) {
        markdown = markdown.split(`asset://${encodeURIComponent(asset.id)}`).join(asset.sourceUrl);
      }
    }

    context.reportProgress("创建简书草稿文章…", 65);
    const createRes = await fetcher("https://www.jianshu.com/author/notes", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        notebook_id: notebookId,
        title: context.payload.title.slice(0, 100),
        at_bottom: false,
      }),
    });
    if (!createRes.ok) {
      throw new PlatformDriverError("API_ERROR", `简书新建草稿失败（HTTP ${createRes.status}）`);
    }
    const created = (await createRes.json()) as { id?: number | string; slug?: string };
    if (!created.id) {
      throw new PlatformDriverError("API_ERROR", "简书未返回有效草稿 ID");
    }

    context.reportProgress("写入简书 Markdown 正文…", 85);
    const updateRes = await fetcher(`https://www.jianshu.com/author/notes/${created.id}`, {
      method: "PUT",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        id: created.id,
        autosave_control: 1,
        title: context.payload.title.slice(0, 100),
        content: markdown,
      }),
    });
    if (!updateRes.ok) {
      throw new PlatformDriverError("API_ERROR", `简书保存正文失败（HTTP ${updateRes.status}）`);
    }

    context.reportProgress("已写入简书草稿箱", 100);
    return {
      externalId: String(created.id),
      url: `https://www.jianshu.com/writer#/notebooks/${notebookId}/notes/${created.id}`,
      stage: "draft",
      message: "已写入简书默认文集草稿箱",
    };
  },
};
