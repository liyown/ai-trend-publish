import { expect, test } from "vite-plus/test";
import {
  ChannelTemplateSourceKind,
  PublicationLayoutMode,
  type ChannelPublicationTemplate,
  type JsonObject,
} from "@trendpublish/contracts";
import { fingerprint } from "@trendpublish/runtime";
import {
  WEIXIN_LAYOUT_COMPILER_VERSION,
  WEIXIN_LAYOUT_SPEC_EXAMPLE,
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
      layouts: { article: { mode: PublicationLayoutMode.Adaptive } },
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
  expect(accountResolved.outputMode).toBe("prompt_only");
  expect(accountResolved.source).toBe("account");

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

test("fixed template resolves only the pinned immutable v3 artifact", async () => {
  const artifact: JsonObject = {
    outputMode: "prompt_with_dsl",
    prompt: "固定技术简报布局",
    dsl: WEIXIN_LAYOUT_SPEC_EXAMPLE as unknown as JsonObject,
    designSummary: "技术简报",
    provenance: { method: "consultation" },
    compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
  };
  const wrapper = {
    profileId: "channel-template-authoring/weixin/article",
    profileVersion: "3",
    kind: "weixin-html-layout",
    schemaVersion: "channel-template-artifact.v3",
    payload: artifact,
  };
  const checksum = await fingerprint(wrapper);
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
    versions: ["v1", "v2"].map((id, index) => ({
      id,
      version: index + 1,
      schemaVersion: "weixin-html-layout.v2",
      checksum,
      compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
      artifact,
      artifactSchemaVersion: "channel-template-artifact.v3",
      profileId: "channel-template-authoring/weixin/article",
      profileVersion: "3",
      artifactChecksum: checksum,
      source: { kind: ChannelTemplateSourceKind.Chatbot },
      createdAt: `2026-01-0${index + 1}T00:00:00.000Z`,
    })),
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
  expect(resolved.outputMode).toBe("prompt_with_dsl");
  expect(resolved.dsl?.schemaVersion).toBe("weixin-html-layout.v2");
});
