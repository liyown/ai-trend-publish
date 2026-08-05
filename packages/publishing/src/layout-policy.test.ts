import { expect, test } from "vite-plus/test";
import {
  ChannelTemplateSourceKind,
  PublicationLayoutMode,
  type ChannelPublicationTemplate,
} from "@trendpublish/contracts";
import { fingerprint } from "@trendpublish/runtime";
import {
  BUILT_IN_WEIXIN_LAYOUT,
  WEIXIN_LAYOUT_COMPILER_VERSION,
} from "./channels/weixin-layout.ts";
import { resolvePublicationLayout } from "./layout-policy.ts";

test("layout priority is destination, account, then channel adaptive", async () => {
  const account = {
    id: "account",
    channel: "weixin-official-account",
    name: "公众号",
    connectionId: "connection",
    revision: 1,
    publisher: {
      toolConnectionIds: [],
      layouts: { article: { mode: PublicationLayoutMode.Prompt, prompt: "账号节奏" } },
    },
  };
  const base = {
    id: "destination",
    channel: "weixin-official-account",
    accountId: "account",
    publicationType: "article",
  };
  const options = { getTemplate: async () => null };
  const accountResolved = await resolvePublicationLayout({ destination: base, account, options });
  expect(accountResolved.selection).toEqual({ mode: "prompt", prompt: "账号节奏" });
  expect(accountResolved.source).toBe("account");

  const planResolved = await resolvePublicationLayout({
    destination: {
      ...base,
      options: { layout: { mode: PublicationLayoutMode.Adaptive } },
    },
    account,
    options,
  });
  expect(planResolved.selection.mode).toBe("adaptive");
  expect(planResolved.source).toBe("content-plan");

  const manualResolved = await resolvePublicationLayout({
    destination: {
      ...base,
      options: { layout: { mode: PublicationLayoutMode.Adaptive }, layoutSource: "manual" },
    },
    account,
    options,
  });
  expect(manualResolved.source).toBe("manual");
});

test("fixed template resolves only the pinned immutable version", async () => {
  const checksum = await fingerprint(BUILT_IN_WEIXIN_LAYOUT);
  const template: ChannelPublicationTemplate = {
    id: "template",
    revision: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    name: "技术简报",
    enabled: true,
    channel: "weixin-official-account",
    publicationType: "article",
    templateKind: "weixin-html-layout",
    activeVersionId: "v2",
    versions: [
      {
        id: "v1",
        version: 1,
        schemaVersion: "weixin-html-layout.v1",
        checksum,
        compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
        dsl: BUILT_IN_WEIXIN_LAYOUT as never,
        source: { kind: ChannelTemplateSourceKind.BuiltIn },
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "v2",
        version: 2,
        schemaVersion: "weixin-html-layout.v1",
        checksum,
        compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
        dsl: BUILT_IN_WEIXIN_LAYOUT as never,
        source: { kind: ChannelTemplateSourceKind.BuiltIn },
        createdAt: "2026-01-02T00:00:00.000Z",
      },
    ],
  };
  const resolved = await resolvePublicationLayout({
    destination: {
      id: "destination",
      channel: "weixin-official-account",
      accountId: "account",
      publicationType: "article",
      options: {
        layout: {
          mode: PublicationLayoutMode.Template,
          templateId: "template",
          templateVersionId: "v1",
        },
      },
    },
    account: {
      id: "account",
      channel: "weixin-official-account",
      name: "公众号",
      connectionId: "connection",
      revision: 1,
    },
    options: { getTemplate: async () => template },
  });
  expect(resolved.templateVersion).toBe(1);
  expect(resolved.selection.templateVersionId).toBe("v1");
});
