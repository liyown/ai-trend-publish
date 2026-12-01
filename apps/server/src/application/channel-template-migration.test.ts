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
  ChannelRegistry,
  WEIXIN_ARTICLE_PROFILE,
  WEIXIN_CHANNEL_DEFINITION,
  type ChannelAdapter,
} from "@trendpublish/publishing";
import { migrateChannelTemplates } from "./channel-template-migration.ts";

test("migration adds adaptive account defaults and is idempotent", async () => {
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
  await migrateChannelTemplates({ workspace, channels: testRegistry() });
  const migrated = await workspace.get(WorkspaceKind.ChannelAccount, "account");
  expect(migrated?.publisher?.layouts?.article).toEqual({ mode: PublicationLayoutMode.Adaptive });
  const revision = migrated?.revision;
  await migrateChannelTemplates({ workspace, channels: testRegistry() });
  expect((await workspace.get(WorkspaceKind.ChannelAccount, "account"))?.revision).toBe(revision);
  expect(
    await workspace.get(LegacyWorkspaceKind.Migration, "weixin-template-protocol-v3"),
  ).not.toBeNull();
});

test("legacy DSL versions become prompt-only v3 and pinned references are rewritten", async () => {
  const workspace = new MemoryWorkspaceRepository();
  const legacyTemplate = createWorkspaceEntity({
    id: "legacy-template",
    name: "旧固定模板",
    enabled: true,
    channel: ChannelId.WeixinOfficialAccount,
    publicationType: "article",
    templateKind: "weixin-html-layout",
    activeVersionId: "legacy-version",
    versions: [
      {
        id: "legacy-version",
        version: 1,
        schemaVersion: "weixin-html-layout.v1",
        checksum: "legacy-checksum",
        compilerVersion: "1",
        dsl: {
          tokens: { colors: { text: "#111111", accent: "#336699" } },
          components: { heading: { kind: "heading", variant: "numbered" } },
          rules: [{ role: "heading", componentId: "heading" }],
        },
        source: { kind: "prompt" },
        createdAt: "2026-08-01T00:00:00.000Z",
      },
    ],
  }) as unknown as ChannelPublicationTemplate;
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
          article: {
            mode: PublicationLayoutMode.Template,
            templateId: legacyTemplate.id,
            templateVersionId: "legacy-version",
          },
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
                mode: PublicationLayoutMode.Template,
                templateId: legacyTemplate.id,
                templateVersionId: "legacy-version",
              } as unknown as JsonValue,
            },
          },
        ],
      },
    }),
  );

  await migrateChannelTemplates({ workspace, channels: testRegistry() });
  const template = await workspace.get(WorkspaceKind.ChannelTemplate, legacyTemplate.id);
  expect(template?.versions).toHaveLength(1);
  expect(template?.versions[0]?.schemaVersion).toBe("weixin-html-layout.v2");
  expect(template?.versions[0]?.compilerVersion).toBe("2");
  expect(template?.versions[0]?.artifact).toMatchObject({
    outputMode: "prompt_only",
    compilerVersion: "2",
  });
  expect((template!.versions[0]!.artifact as { prompt?: string }).prompt).toContain(
    "旧模板设计特征",
  );
  expect((template!.versions[0]! as unknown as { dsl?: unknown }).dsl).toBeUndefined();

  const newVersionId = template?.versions[0]?.id;
  expect(newVersionId).not.toBe("legacy-version");
  expect(template?.activeVersionId).toBe(newVersionId);
  expect(
    (await workspace.get(WorkspaceKind.ChannelAccount, "legacy-account"))?.publisher?.layouts
      ?.article?.templateVersionId,
  ).toBe(newVersionId);
  const plan = await workspace.get(WorkspaceKind.ContentPlan, "legacy-plan");
  expect(
    (plan!.publishing.destinations[0]!.options!.layout as { templateVersionId: string })
      .templateVersionId,
  ).toBe(newVersionId);
});

test("migration fails explicitly when neither prompt nor readable DSL exists", async () => {
  const workspace = new MemoryWorkspaceRepository();
  await workspace.save(
    WorkspaceKind.ChannelTemplate,
    createWorkspaceEntity({
      id: "invalid-template",
      name: "损坏模板",
      enabled: true,
      channel: ChannelId.WeixinOfficialAccount,
      publicationType: "article",
      templateKind: "weixin-html-layout",
      versions: [
        {
          id: "invalid-version",
          version: 1,
          schemaVersion: "weixin-html-layout.v1",
          checksum: "invalid",
          compilerVersion: "1",
          source: { kind: "prompt" },
          createdAt: "2026-08-01T00:00:00.000Z",
        },
      ],
    }) as ChannelPublicationTemplate,
  );
  await expect(migrateChannelTemplates({ workspace, channels: testRegistry() })).rejects.toThrow(
    /无法生成非空排版 Prompt/,
  );
  expect(
    await workspace.get(LegacyWorkspaceKind.Migration, "weixin-template-protocol-v3"),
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
