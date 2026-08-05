import { expect, test } from "vite-plus/test";
import {
  ChannelId,
  ContentPlanTemplateId,
  PublicationLayoutMode,
  WorkspaceKind,
  type ChannelPublicationTemplate,
  type JsonValue,
} from "@trendpublish/contracts";
import {
  createWorkspaceEntity,
  LegacyWorkspaceKind,
  MemoryWorkspaceRepository,
} from "@trendpublish/core/workspace";
import {
  BUILT_IN_WEIXIN_LAYOUT,
  ChannelRegistry,
  WEIXIN_LAYOUT_COMPILER_VERSION,
  WEIXIN_LAYOUT_SCHEMA_VERSION,
  WEIXIN_LAYOUT_TEMPLATE_KIND,
  WEIXIN_ARTICLE_PROFILE,
  WEIXIN_CHANNEL_DEFINITION,
  type ChannelAdapter,
} from "@trendpublish/publishing";
import { migrateChannelTemplates } from "./channel-template-migration.ts";

test("channel template migration adds adaptive account defaults and is idempotent", async () => {
  const workspace = new MemoryWorkspaceRepository();
  await workspace.save(
    WorkspaceKind.ChannelAccount,
    createWorkspaceEntity({
      id: "account",
      name: "公众号",
      enabled: true,
      channel: ChannelId.WeixinOfficialAccount,
      connectionId: "connection",
      settings: {},
      publisher: { toolConnectionIds: ["image"] },
    }),
  );
  const channels = new ChannelRegistry([
    {
      definition: WEIXIN_CHANNEL_DEFINITION,
      profiles: [WEIXIN_ARTICLE_PROFILE],
      adapters: [
        {
          id: "test-weixin",
          version: "1",
          channel: ChannelId.WeixinOfficialAccount,
          publicationType: "article",
        } as ChannelAdapter,
      ],
    },
  ]);
  await migrateChannelTemplates({ workspace, channels });
  const migrated = await workspace.get(WorkspaceKind.ChannelAccount, "account");
  expect(migrated?.publisher?.toolConnectionIds).toEqual(["image"]);
  expect(migrated?.publisher?.layouts?.article).toEqual({
    mode: PublicationLayoutMode.Adaptive,
  });
  const revision = migrated?.revision;
  await migrateChannelTemplates({ workspace, channels });
  expect((await workspace.get(WorkspaceKind.ChannelAccount, "account"))?.revision).toBe(revision);
  expect(
    await workspace.get(LegacyWorkspaceKind.Migration, "channel-layout-templates-v1"),
  ).not.toBeNull();
});

test("channel template migration derives immutable v2 templates from legacy prompt modes", async () => {
  const workspace = new MemoryWorkspaceRepository();
  const legacyTemplate = createWorkspaceEntity({
    id: "legacy-template",
    name: "旧固定模板",
    enabled: true,
    channel: ChannelId.WeixinOfficialAccount,
    publicationType: "article",
    templateKind: WEIXIN_LAYOUT_TEMPLATE_KIND,
    versions: [
      {
        id: "legacy-template-version",
        version: 1,
        schemaVersion: WEIXIN_LAYOUT_SCHEMA_VERSION,
        checksum: "legacy-checksum",
        compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
        dsl: BUILT_IN_WEIXIN_LAYOUT as unknown as JsonValue,
        source: { kind: "prompt" },
        createdAt: "2026-08-01T00:00:00.000Z",
      },
    ],
  }) as ChannelPublicationTemplate;
  await workspace.save(WorkspaceKind.ChannelTemplate, legacyTemplate);
  await workspace.save(
    WorkspaceKind.ChannelAccount,
    createWorkspaceEntity({
      id: "legacy-account",
      name: "公众号",
      enabled: true,
      channel: ChannelId.WeixinOfficialAccount,
      connectionId: "connection",
      settings: {},
      publisher: {
        toolConnectionIds: [],
        layouts: {
          article: { mode: PublicationLayoutMode.Prompt, prompt: "标题克制，图片间距更大" },
        },
      },
    }),
  );
  await workspace.save(
    WorkspaceKind.ContentPlan,
    createWorkspaceEntity({
      id: "legacy-plan",
      name: "旧方案",
      enabled: true,
      templateId: ContentPlanTemplateId.DailyBrief,
      identityId: "identity",
      knowledgeBaseIds: [],
      sourceCollectionIds: [],
      connections: { chat: "chat" },
      publishing: {
        destinations: [
          {
            accountId: "legacy-account",
            publicationType: "article",
            options: {
              layout: {
                mode: PublicationLayoutMode.TemplatePrompt,
                prompt: "沿用旧模板，正文更疏朗",
                templateId: legacyTemplate.id,
                templateVersionId: "legacy-template-version",
              } as unknown as JsonValue,
            },
          },
        ],
      },
    }),
  );

  const channels = testRegistry();
  await migrateChannelTemplates({ workspace, channels });

  const account = await workspace.get(WorkspaceKind.ChannelAccount, "legacy-account");
  const accountLayout = account?.publisher?.layouts?.article;
  expect(accountLayout?.mode).toBe(PublicationLayoutMode.Template);
  expect(accountLayout?.templateId).toMatch(/^channel-template-migrated-/);
  const promptTemplate = await workspace.get(
    WorkspaceKind.ChannelTemplate,
    accountLayout!.templateId!,
  );
  expect(promptTemplate?.versions[0]?.artifact).toMatchObject({
    prompt: "标题克制，图片间距更大",
    provenance: { method: "legacy-prompt" },
  });
  expect(promptTemplate?.versions[0]?.dsl).toBeUndefined();

  const plan = await workspace.get(WorkspaceKind.ContentPlan, "legacy-plan");
  const planLayout = plan?.publishing.destinations[0]?.options?.layout as {
    mode: string;
    templateId: string;
    templateVersionId: string;
  };
  expect(planLayout.mode).toBe(PublicationLayoutMode.Template);
  expect(planLayout.templateId).toBe(legacyTemplate.id);
  const upgradedTemplate = await workspace.get(WorkspaceKind.ChannelTemplate, legacyTemplate.id);
  expect(upgradedTemplate?.versions).toHaveLength(2);
  expect(upgradedTemplate?.versions[1]?.artifact).toMatchObject({
    prompt: "沿用旧模板，正文更疏朗",
    provenance: { method: "legacy-template-prompt" },
  });
  expect(upgradedTemplate?.versions[1]?.dsl).toEqual(BUILT_IN_WEIXIN_LAYOUT);

  const revisions = {
    account: account?.revision,
    plan: plan?.revision,
    template: upgradedTemplate?.revision,
  };
  const templateCount = (await workspace.list(WorkspaceKind.ChannelTemplate)).length;
  await migrateChannelTemplates({ workspace, channels });
  expect((await workspace.get(WorkspaceKind.ChannelAccount, "legacy-account"))?.revision).toBe(
    revisions.account,
  );
  expect((await workspace.get(WorkspaceKind.ContentPlan, "legacy-plan"))?.revision).toBe(
    revisions.plan,
  );
  expect((await workspace.get(WorkspaceKind.ChannelTemplate, legacyTemplate.id))?.revision).toBe(
    revisions.template,
  );
  expect((await workspace.list(WorkspaceKind.ChannelTemplate)).length).toBe(templateCount);
  expect(
    await workspace.get(LegacyWorkspaceKind.Migration, "channel-layout-templates-v2"),
  ).not.toBeNull();
});

test("channel template migration fails explicitly for an empty legacy prompt", async () => {
  const workspace = new MemoryWorkspaceRepository();
  await workspace.save(
    WorkspaceKind.ChannelAccount,
    createWorkspaceEntity({
      id: "invalid-account",
      name: "公众号",
      enabled: true,
      channel: ChannelId.WeixinOfficialAccount,
      connectionId: "connection",
      settings: {},
      publisher: {
        toolConnectionIds: [],
        layouts: { article: { mode: PublicationLayoutMode.Prompt, prompt: " " } },
      },
    }),
  );

  await expect(migrateChannelTemplates({ workspace, channels: testRegistry() })).rejects.toThrow(
    "旧排版提示词不能为空",
  );
  expect(
    await workspace.get(LegacyWorkspaceKind.Migration, "channel-layout-templates-v2"),
  ).toBeNull();
});

function testRegistry(): ChannelRegistry {
  return new ChannelRegistry([
    {
      definition: WEIXIN_CHANNEL_DEFINITION,
      profiles: [WEIXIN_ARTICLE_PROFILE],
      adapters: [
        {
          id: "test-weixin",
          version: "1",
          channel: ChannelId.WeixinOfficialAccount,
          publicationType: "article",
        } as ChannelAdapter,
      ],
    },
  ]);
}
