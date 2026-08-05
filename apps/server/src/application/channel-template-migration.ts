import {
  PublicationLayoutMode,
  WorkspaceKind,
  type ChannelPublicationTemplate,
  type ChannelTemplateVersion,
  type JsonObject,
  type JsonValue,
  type PublicationLayoutSelection,
} from "@trendpublish/contracts";
import {
  createWorkspaceEntity,
  LegacyWorkspaceKind,
  reviseWorkspaceEntity,
  type WorkspaceRepository,
} from "@trendpublish/core/workspace";
import {
  WEIXIN_LAYOUT_COMPILER_VERSION,
  WEIXIN_LAYOUT_SCHEMA_VERSION,
  WEIXIN_LAYOUT_TEMPLATE_KIND,
  type ChannelRegistry,
} from "@trendpublish/publishing";
import { fingerprint } from "@trendpublish/runtime";
import {
  WEIXIN_TEMPLATE_ARTIFACT_SCHEMA_VERSION,
  WEIXIN_TEMPLATE_CHATBOT_PROFILE_ID,
  WEIXIN_TEMPLATE_CHATBOT_PROFILE_VERSION,
} from "./weixin-template-chatbot-profile.ts";

const MIGRATION_ID = "channel-layout-templates-v1";
const MIGRATION_VERSION = "1";
const V2_MIGRATION_ID = "channel-layout-templates-v2";
const V2_MIGRATION_VERSION = "2";

/** Adds explicit account defaults without touching historical HTML or content packages. */
export async function migrateChannelTemplates(input: {
  workspace: WorkspaceRepository;
  channels: ChannelRegistry;
}): Promise<void> {
  if (!(await input.workspace.get(LegacyWorkspaceKind.Migration, MIGRATION_ID))) {
    const accounts = await input.workspace.list(WorkspaceKind.ChannelAccount);
    for (const account of accounts) {
      const layouts = { ...account.publisher?.layouts };
      let changed = false;
      for (const profile of input.channels
        .profileDefinitions()
        .filter((profile) => profile.channel === account.channel && profile.layout)) {
        if (layouts[profile.type]) continue;
        layouts[profile.type] = {
          mode: PublicationLayoutMode.Adaptive,
        } satisfies PublicationLayoutSelection;
        changed = true;
      }
      if (!changed) continue;
      await input.workspace.save(
        WorkspaceKind.ChannelAccount,
        reviseWorkspaceEntity(account, {
          name: account.name,
          enabled: account.enabled,
          channel: account.channel,
          connectionId: account.connectionId,
          settings: account.settings,
          connectorId: account.connectorId,
          credentialState: account.credentialState,
          publisher: {
            toolConnectionIds: account.publisher?.toolConnectionIds ?? [],
            layouts,
          },
        }),
      );
    }
    await input.workspace.save(
      LegacyWorkspaceKind.Migration,
      createWorkspaceEntity({
        id: MIGRATION_ID,
        version: MIGRATION_VERSION,
        completedAt: new Date().toISOString(),
      }),
    );
  }
  if (await input.workspace.get(LegacyWorkspaceKind.Migration, V2_MIGRATION_ID)) return;
  await migrateLegacyPromptSelections(input.workspace);
  await input.workspace.save(
    LegacyWorkspaceKind.Migration,
    createWorkspaceEntity({
      id: V2_MIGRATION_ID,
      version: V2_MIGRATION_VERSION,
      completedAt: new Date().toISOString(),
    }),
  );
}

async function migrateLegacyPromptSelections(workspace: WorkspaceRepository): Promise<void> {
  for (const account of await workspace.list(WorkspaceKind.ChannelAccount)) {
    const layouts = { ...account.publisher?.layouts };
    let changed = false;
    for (const [publicationType, selection] of Object.entries(layouts)) {
      const migrated = await migrateSelection(workspace, selection);
      if (!migrated) continue;
      layouts[publicationType] = migrated;
      changed = true;
    }
    if (!changed) continue;
    await workspace.save(
      WorkspaceKind.ChannelAccount,
      reviseWorkspaceEntity(account, {
        name: account.name,
        enabled: account.enabled,
        channel: account.channel,
        connectionId: account.connectionId,
        settings: account.settings,
        connectorId: account.connectorId,
        credentialState: account.credentialState,
        publisher: { toolConnectionIds: account.publisher?.toolConnectionIds ?? [], layouts },
      }),
    );
  }
  for (const plan of await workspace.list(WorkspaceKind.ContentPlan)) {
    let changed = false;
    const destinations = [];
    for (const destination of plan.publishing.destinations) {
      const options = { ...destination.options };
      const migrated = await migrateSelection(workspace, options.layout);
      if (migrated) {
        options.layout = migrated as unknown as JsonValue;
        changed = true;
      }
      destinations.push({ ...destination, options });
    }
    if (!changed) continue;
    await workspace.save(
      WorkspaceKind.ContentPlan,
      reviseWorkspaceEntity(plan, {
        name: plan.name,
        enabled: plan.enabled,
        templateId: plan.templateId,
        identityId: plan.identityId,
        knowledgeBaseIds: plan.knowledgeBaseIds,
        sourceCollectionIds: plan.sourceCollectionIds,
        connections: plan.connections,
        agent: plan.agent,
        publishing: { destinations },
      }),
    );
  }
}

async function migrateSelection(
  workspace: WorkspaceRepository,
  value: unknown,
): Promise<PublicationLayoutSelection | null> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const selection = value as unknown as PublicationLayoutSelection;
  if (
    selection.mode !== PublicationLayoutMode.Prompt &&
    selection.mode !== PublicationLayoutMode.TemplatePrompt
  ) {
    return null;
  }
  if (!selection.prompt?.trim()) throw new Error("旧排版提示词不能为空，无法迁移");
  const payload: JsonObject = {
    prompt: selection.prompt.trim(),
    designSummary: "由旧版运行时排版提示词迁移",
    provenance: {
      method:
        selection.mode === PublicationLayoutMode.TemplatePrompt
          ? "legacy-template-prompt"
          : "legacy-prompt",
    },
    compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
  };
  let template: ChannelPublicationTemplate | null = null;
  if (selection.mode === PublicationLayoutMode.TemplatePrompt) {
    if (!selection.templateId || !selection.templateVersionId) {
      throw new Error("旧固定模板加提示词缺少模板版本，无法迁移");
    }
    template = await workspace.get(WorkspaceKind.ChannelTemplate, selection.templateId);
    const source = template?.versions.find((item) => item.id === selection.templateVersionId);
    if (!template || !source?.dsl) throw new Error("旧固定模板版本不存在或缺少 DSL，无法迁移");
    payload.dsl = structuredClone(source.dsl);
  }
  const checksum = await fingerprint({
    profileId: WEIXIN_TEMPLATE_CHATBOT_PROFILE_ID,
    profileVersion: WEIXIN_TEMPLATE_CHATBOT_PROFILE_VERSION,
    kind: WEIXIN_LAYOUT_TEMPLATE_KIND,
    schemaVersion: WEIXIN_TEMPLATE_ARTIFACT_SCHEMA_VERSION,
    payload,
  });
  if (!template) {
    const id = `channel-template-migrated-${checksum.slice(0, 20)}`;
    template = await workspace.get(WorkspaceKind.ChannelTemplate, id);
    if (!template) {
      const version = migratedVersion(payload, checksum, 1);
      template = createWorkspaceEntity({
        id,
        name: "迁移的排版提示词",
        description: "由旧版内容方案或发布账号自动迁移",
        enabled: true,
        channel: "weixin-official-account",
        publicationType: "article",
        templateKind: WEIXIN_LAYOUT_TEMPLATE_KIND,
        versions: [version],
      });
      await workspace.save(WorkspaceKind.ChannelTemplate, template);
    }
  } else if (!template.versions.some((item) => item.artifactChecksum === checksum)) {
    const version = migratedVersion(
      payload,
      checksum,
      (template.versions.at(-1)?.version ?? 0) + 1,
    );
    template = reviseWorkspaceEntity(template, {
      name: template.name,
      description: template.description,
      enabled: template.enabled,
      channel: template.channel,
      publicationType: template.publicationType,
      templateKind: template.templateKind,
      activeVersionId: template.activeVersionId,
      versions: [...template.versions, version],
    });
    await workspace.save(WorkspaceKind.ChannelTemplate, template);
  }
  const version = template.versions.find((item) => item.artifactChecksum === checksum)!;
  return {
    mode: PublicationLayoutMode.Template,
    templateId: template.id,
    templateVersionId: version.id,
  };
}

function migratedVersion(
  payload: JsonObject,
  checksum: string,
  version: number,
): ChannelTemplateVersion {
  const method = (payload.provenance as JsonObject).method;
  return {
    id: `template-version-migrated-${checksum.slice(0, 20)}`,
    version,
    schemaVersion: WEIXIN_LAYOUT_SCHEMA_VERSION,
    checksum,
    compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
    ...(payload.dsl ? { dsl: payload.dsl } : {}),
    artifact: payload,
    artifactSchemaVersion: WEIXIN_TEMPLATE_ARTIFACT_SCHEMA_VERSION,
    profileId: WEIXIN_TEMPLATE_CHATBOT_PROFILE_ID,
    profileVersion: WEIXIN_TEMPLATE_CHATBOT_PROFILE_VERSION,
    artifactChecksum: checksum,
    source: {
      kind: "chatbot",
      method: typeof method === "string" ? method : "legacy",
    },
    createdAt: new Date().toISOString(),
  };
}
