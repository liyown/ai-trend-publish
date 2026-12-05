import { ExtensionPlatformId, type ExtensionPlatformSession } from "@trendpublish/contracts";
import { t } from "../i18n/index.ts";
import { PlatformDriverError, type DriverExecutionContext, type PlatformDriver } from "./types.ts";

export const jianshuDriver: PlatformDriver = {
  meta: {
    id: ExtensionPlatformId.Jianshu,
    get name() {
      return t("drv.jianshu.name");
    },
    get shortName() {
      return t("drv.jianshu.shortName");
    },
    category: "tech",
    engine: "web-api",
    get engineLabel() {
      return t("drv.engine.webApi");
    },
    loginUrl: "https://www.jianshu.com/sign_in",
    draftBoxUrl: "https://www.jianshu.com/writer",
    editorUrl: "https://www.jianshu.com/writer",
    cookieDomains: ["jianshu.com"],
    get description() {
      return t("drv.jianshu.description");
    },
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
    context.reportProgress(t("drv.jianshu.verify"), 15);
    const session = await this.checkSession(fetcher);
    if (!session.loggedIn) {
      throw new PlatformDriverError("NOT_LOGGED_IN", t("drv.jianshu.notLoggedIn"));
    }

    context.reportProgress(t("drv.jianshu.readNotebooks"), 35);
    const notebooksRes = await fetcher("https://www.jianshu.com/author/notebooks", {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!notebooksRes.ok) {
      throw new PlatformDriverError(
        "API_ERROR",
        t("drv.jianshu.notebooksHttp", { status: notebooksRes.status }),
      );
    }
    const notebooks = (await notebooksRes.json()) as Array<{ id?: number | string; name?: string }>;
    const notebookId = notebooks[0]?.id;
    if (!notebookId) {
      throw new PlatformDriverError("API_ERROR", t("drv.jianshu.noNotebook"));
    }

    let markdown = context.payload.markdown ?? context.payload.content;
    for (const asset of context.payload.assets) {
      if (asset.sourceUrl) {
        markdown = markdown.split(`asset://${encodeURIComponent(asset.id)}`).join(asset.sourceUrl);
      }
    }

    context.reportProgress(t("drv.jianshu.createDraft"), 65);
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
      throw new PlatformDriverError(
        "API_ERROR",
        t("drv.jianshu.createHttp", { status: createRes.status }),
      );
    }
    const created = (await createRes.json()) as { id?: number | string; slug?: string };
    if (!created.id) {
      throw new PlatformDriverError("API_ERROR", t("drv.jianshu.noDraftId"));
    }

    context.reportProgress(t("drv.jianshu.writeBody"), 85);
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
      throw new PlatformDriverError(
        "API_ERROR",
        t("drv.jianshu.updateHttp", { status: updateRes.status }),
      );
    }

    context.reportProgress(t("drv.jianshu.done"), 100);
    return {
      externalId: String(created.id),
      url: `https://www.jianshu.com/writer#/notebooks/${notebookId}/notes/${created.id}`,
      stage: "draft",
      message: t("drv.jianshu.result"),
    };
  },
};
