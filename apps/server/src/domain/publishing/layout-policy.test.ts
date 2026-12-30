import { expect, test } from "vitest";
import {
  ChannelTemplateSourceKind,
  PublicationLayoutMode,
  type ChannelPublicationTemplate,
  type JsonObject,
} from "@trendpublish/contracts";
import { fingerprint } from "#runtime";
import {
  WEIXIN_LAYOUT_COMPILER_VERSION,
  WEIXIN_LAYOUT_SPEC_EXAMPLE,
} from "./channels/weixin-layout/index.ts";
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

test("omitting templateVersionId tracks template activeVersionId dynamically", async () => {
  const dslArtifact: JsonObject = {
    outputMode: "prompt_with_dsl",
    prompt: "v1 固定布局",
    dsl: WEIXIN_LAYOUT_SPEC_EXAMPLE as unknown as JsonObject,
    designSummary: "技术简报 v1",
    provenance: { method: "consultation" },
    compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
  };
  const dynamicArtifact: JsonObject = {
    outputMode: "prompt_only",
    prompt: "v2 动态布局",
    designSummary: "技术简报 v2",
    provenance: { method: "consultation" },
    compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
  };
  const v1Checksum = await fingerprint({
    profileId: "channel-template-authoring/weixin/article",
    profileVersion: "3",
    kind: "weixin-html-layout",
    schemaVersion: "channel-template-artifact.v3",
    payload: dslArtifact,
  });
  const v2Checksum = await fingerprint({
    profileId: "channel-template-authoring/weixin/article",
    profileVersion: "3",
    kind: "weixin-html-layout",
    schemaVersion: "channel-template-artifact.v3",
    payload: dynamicArtifact,
  });
  const template: ChannelPublicationTemplate = {
    id: "template",
    revision: 2,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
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
        schemaVersion: "weixin-html-layout.v2",
        checksum: v1Checksum,
        compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
        artifact: dslArtifact,
        artifactSchemaVersion: "channel-template-artifact.v3",
        profileId: "channel-template-authoring/weixin/article",
        profileVersion: "3",
        artifactChecksum: v1Checksum,
        source: { kind: ChannelTemplateSourceKind.Chatbot },
        createdAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "v2",
        version: 2,
        schemaVersion: "weixin-html-layout.v2",
        checksum: v2Checksum,
        compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
        artifact: dynamicArtifact,
        artifactSchemaVersion: "channel-template-artifact.v3",
        profileId: "channel-template-authoring/weixin/article",
        profileVersion: "3",
        artifactChecksum: v2Checksum,
        source: { kind: ChannelTemplateSourceKind.Chatbot },
        createdAt: "2026-01-02T00:00:00.000Z",
      },
    ],
  };
  const resolved = await resolvePublicationLayout({
    destination: {
      id: "dest-active",
      channel: "weixin-official-account",
      accountId: "account",
      publicationType: "article",
      layout: {
        mode: PublicationLayoutMode.Template,
        templateId: "template",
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
  expect(resolved.templateVersion).toBe(2);
  expect(resolved.templateVersionId).toBe("v2");
  expect(resolved.selection.templateVersionId).toBe("v2");
  expect(resolved.outputMode).toBe("prompt_only");
});

test("legacy chatbot template checksum with basedOnArtifactId still resolves", async () => {
  const artifact: JsonObject = {
    outputMode: "prompt_only",
    prompt: "固定技术简报布局",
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
    basedOnArtifactId: null,
  };
  const checksum = await fingerprint(wrapper);
  const template: ChannelPublicationTemplate = {
    id: "template-legacy",
    revision: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    name: "旧版模板",
    enabled: true,
    channel: "weixin-official-account",
    publicationType: "article",
    templateKind: "weixin-html-layout",
    activeVersionId: "v1",
    versions: [
      {
        id: "v1",
        version: 1,
        schemaVersion: "weixin-html-layout.v2",
        checksum,
        compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
        artifact,
        artifactSchemaVersion: "channel-template-artifact.v3",
        profileId: "channel-template-authoring/weixin/article",
        profileVersion: "3",
        artifactChecksum: checksum,
        source: { kind: ChannelTemplateSourceKind.Chatbot },
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  };
  const resolved = await resolvePublicationLayout({
    destination: {
      id: "destination",
      channel: "weixin-official-account",
      accountId: "account",
      publicationType: "article",
      options: { layout: { mode: PublicationLayoutMode.Template, templateId: "template-legacy" } },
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
  expect(resolved.templateChecksum).toBe(checksum);
});

test("tampered template artifacts still fail integrity validation", async () => {
  const artifact: JsonObject = {
    outputMode: "prompt_only",
    prompt: "固定技术简报布局",
    designSummary: "技术简报",
    provenance: { method: "consultation" },
    compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
  };
  const checksum = await fingerprint({
    profileId: "channel-template-authoring/weixin/article",
    profileVersion: "3",
    kind: "weixin-html-layout",
    schemaVersion: "channel-template-artifact.v3",
    payload: artifact,
  });
  const template: ChannelPublicationTemplate = {
    id: "template-tampered",
    revision: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    name: "被篡改模板",
    enabled: true,
    channel: "weixin-official-account",
    publicationType: "article",
    templateKind: "weixin-html-layout",
    activeVersionId: "v1",
    versions: [
      {
        id: "v1",
        version: 1,
        schemaVersion: "weixin-html-layout.v2",
        checksum,
        compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
        artifact: { ...artifact, prompt: "被改过的 Prompt" },
        artifactSchemaVersion: "channel-template-artifact.v3",
        profileId: "channel-template-authoring/weixin/article",
        profileVersion: "3",
        artifactChecksum: checksum,
        source: { kind: ChannelTemplateSourceKind.Chatbot },
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  };
  await expect(
    resolvePublicationLayout({
      destination: {
        id: "destination",
        channel: "weixin-official-account",
        accountId: "account",
        publicationType: "article",
        options: {
          layout: { mode: PublicationLayoutMode.Template, templateId: "template-tampered" },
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
    }),
  ).rejects.toThrow("固定模板版本完整性校验失败");
});
