import { ExtensionPlatformId, type ExtensionPlatformSession } from "@trendpublish/contracts";
import { t } from "../i18n/index.ts";
import { PlatformDriverError, type DriverExecutionContext, type PlatformDriver } from "./types.ts";

export const cnblogsDriver: PlatformDriver = {
  meta: {
    id: ExtensionPlatformId.Cnblogs,
    get name() {
      return t("drv.cnblogs.name");
    },
    get shortName() {
      return t("drv.cnblogs.shortName");
    },
    category: "tech",
    engine: "web-api",
    get engineLabel() {
      return t("drv.engine.webApi");
    },
    loginUrl: "https://account.cnblogs.com/signin",
    draftBoxUrl: "https://i.cnblogs.com/posts",
    editorUrl: "https://i.cnblogs.com/posts/edit",
    cookieDomains: ["cnblogs.com"],
    get description() {
      return t("drv.cnblogs.description");
    },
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
    context.reportProgress(t("drv.cnblogs.verify"), 15);
    const session = await this.checkSession(fetcher);
    if (!session.loggedIn) {
      throw new PlatformDriverError("NOT_LOGGED_IN", t("drv.cnblogs.notLoggedIn"));
    }

    let markdown = context.payload.markdown ?? context.payload.content;
    for (const asset of context.payload.assets) {
      if (asset.sourceUrl) {
        markdown = markdown.split(`asset://${encodeURIComponent(asset.id)}`).join(asset.sourceUrl);
      }
    }

    context.reportProgress(t("drv.cnblogs.saveDraft"), 75);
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
      throw new PlatformDriverError("NOT_LOGGED_IN", t("drv.cnblogs.sessionExpired"));
    }
    if (!response.ok) {
      throw new PlatformDriverError(
        "API_ERROR",
        t("drv.cnblogs.saveHttp", { status: response.status }),
      );
    }

    const result = (await response.json()) as { id?: number | string; url?: string };
    const postId = result.id ? String(result.id) : `cnblogs-${context.deliveryId.slice(-8)}`;
    context.reportProgress(t("drv.cnblogs.done"), 100);
    return {
      externalId: postId,
      url: result.id
        ? `https://i.cnblogs.com/posts/edit;postId=${result.id}`
        : this.meta.draftBoxUrl,
      stage: "draft",
      message: t("drv.cnblogs.result"),
    };
  },
};
