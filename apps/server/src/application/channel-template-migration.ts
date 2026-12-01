import {
  ChannelId,
  ChannelTemplateSourceKind,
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

const MIGRATION_ID = "weixin-template-protocol-v3";
const MIGRATION_VERSION = "3";
const VERSION_SOURCE_PREFIX = "migrated-from-version:";

/** Destructively upgrades Weixin template runtime data; historical runs and HTML are untouched. */
export async function migrateChannelTemplates(input: {
  workspace: WorkspaceRepository;
  channels: ChannelRegistry;
}): Promise<void> {
  if (await input.workspace.get(LegacyWorkspaceKind.Migration, MIGRATION_ID)) return;
  await ensureAdaptiveAccountDefaults(input.workspace, input.channels);

  const versionMap = new Map<string, { templateId: string; versionId: string }>();
  for (const template of await input.workspace.list(WorkspaceKind.ChannelTemplate)) {
    if (
      template.channel !== ChannelId.WeixinOfficialAccount ||
      template.publicationType !== "article"
    ) {
      continue;
    }
    const migrated = await migrateTemplate(template, versionMap);
    if (migrated !== template) {
      await input.workspace.save(WorkspaceKind.ChannelTemplate, migrated);
    }
  }

  await migrateAccountReferences(input.workspace, versionMap);
  await migratePlanReferences(input.workspace, versionMap);
  await input.workspace.save(
    LegacyWorkspaceKind.Migration,
    createWorkspaceEntity({
      id: MIGRATION_ID,
      version: MIGRATION_VERSION,
      completedAt: new Date().toISOString(),
    }),
  );
}

async function ensureAdaptiveAccountDefaults(
  workspace: WorkspaceRepository,
  channels: ChannelRegistry,
): Promise<void> {
  for (const account of await workspace.list(WorkspaceKind.ChannelAccount)) {
    const layouts = { ...account.publisher?.layouts };
    let changed = false;
    for (const profile of channels
      .profileDefinitions()
      .filter((profile) => profile.channel === account.channel && profile.layout)) {
      if (layouts[profile.type]) continue;
      layouts[profile.type] = { mode: PublicationLayoutMode.Adaptive };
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
}

async function migrateTemplate(
  template: ChannelPublicationTemplate,
  versionMap: Map<string, { templateId: string; versionId: string }>,
): Promise<ChannelPublicationTemplate> {
  let changed = template.templateKind !== WEIXIN_LAYOUT_TEMPLATE_KIND;
  const versions: ChannelTemplateVersion[] = [];
  for (const version of template.versions) {
    const sourceVersionId = migratedSourceVersionId(version) ?? version.id;
    if (isCurrentVersion(version)) {
      versionMap.set(sourceVersionId, { templateId: template.id, versionId: version.id });
      versions.push(version);
      continue;
    }
    const prompt = deriveLegacyPrompt(version);
    if (!prompt) {
      throw new Error(`微信模板 ${template.id} 的版本 ${version.id} 无法生成非空排版 Prompt`);
    }
    const payload: JsonObject = {
      outputMode: "prompt_only",
      prompt,
      designSummary: `由旧模板“${template.name}”确定性迁移为动态 HTML`,
      provenance: {
        method: "migration",
        extractedFeatures: legacyFeatureSummary(version),
      },
      compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
    };
    const checksum = await artifactChecksum(payload);
    const migratedVersion: ChannelTemplateVersion = {
      id: `template-version-v3-${checksum.slice(0, 20)}`,
      version: version.version,
      schemaVersion: WEIXIN_LAYOUT_SCHEMA_VERSION,
      checksum,
      compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
      artifact: payload,
      artifactSchemaVersion: WEIXIN_TEMPLATE_ARTIFACT_SCHEMA_VERSION,
      profileId: WEIXIN_TEMPLATE_CHATBOT_PROFILE_ID,
      profileVersion: WEIXIN_TEMPLATE_CHATBOT_PROFILE_VERSION,
      artifactChecksum: checksum,
      source: {
        ...version.source,
        method: `${VERSION_SOURCE_PREFIX}${version.id}`,
      },
      createdAt: version.createdAt,
    };
    versionMap.set(version.id, { templateId: template.id, versionId: migratedVersion.id });
    versions.push(migratedVersion);
    changed = true;
  }
  if (!changed) return template;
  const active = template.activeVersionId
    ? versionMap.get(template.activeVersionId)?.versionId
    : undefined;
  return reviseWorkspaceEntity(template, {
    name: template.name,
    description: template.description,
    enabled: template.enabled,
    channel: template.channel,
    publicationType: template.publicationType,
    templateKind: WEIXIN_LAYOUT_TEMPLATE_KIND,
    ...(active ? { activeVersionId: active } : {}),
    versions,
  });
}

function isCurrentVersion(version: ChannelTemplateVersion): boolean {
  const artifact = asObject(version.artifact);
  const outputMode = artifact?.outputMode;
  const validModePayload =
    (outputMode === "prompt_only" && artifact?.dsl === undefined) ||
    (outputMode === "prompt_with_dsl" &&
      asObject(artifact?.dsl)?.schemaVersion === WEIXIN_LAYOUT_SCHEMA_VERSION);
  return (
    version.schemaVersion === WEIXIN_LAYOUT_SCHEMA_VERSION &&
    version.compilerVersion === WEIXIN_LAYOUT_COMPILER_VERSION &&
    version.artifactSchemaVersion === WEIXIN_TEMPLATE_ARTIFACT_SCHEMA_VERSION &&
    version.profileVersion === WEIXIN_TEMPLATE_CHATBOT_PROFILE_VERSION &&
    validModePayload &&
    typeof artifact?.prompt === "string" &&
    Boolean(artifact.prompt.trim())
  );
}

function migratedSourceVersionId(version: ChannelTemplateVersion): string | undefined {
  const method = version.source.method;
  return method?.startsWith(VERSION_SOURCE_PREFIX)
    ? method.slice(VERSION_SOURCE_PREFIX.length)
    : undefined;
}

function deriveLegacyPrompt(version: ChannelTemplateVersion): string {
  const artifact = asObject(version.artifact);
  const prompt = text(artifact?.prompt);
  if (prompt) return prompt;
  const legacyDsl = artifact?.dsl ?? (version as unknown as { dsl?: JsonValue }).dsl;
  const dsl = asObject(legacyDsl);
  if (!dsl) return "";
  const tokens = asObject(dsl.tokens);
  const colors = asObject(tokens?.colors);
  const components = asObject(dsl.components);
  const rules = Array.isArray(dsl.rules) ? dsl.rules : [];
  const componentDescriptions = Object.entries(components ?? {})
    .slice(0, 30)
    .map(([id, value]) => {
      const component = asObject(value);
      return `${id}（${text(component?.kind) || "组件"}${text(component?.variant) ? ` / ${text(component?.variant)}` : ""}）`;
    });
  return [
    "根据文章语义动态生成微信公众号内联 HTML，并尽量复现以下旧模板设计特征。",
    colors
      ? `配色：${Object.entries(colors)
          .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
          .join("，")}`
      : "配色保持克制并确保移动端可读。",
    componentDescriptions.length
      ? `组件语言：${componentDescriptions.join("，")}`
      : "使用清晰的标题、正文、引用、列表、图片和参考资料层级。",
    rules.length
      ? `保留旧模板的 ${rules.length} 条语义映射所体现的内容节奏。`
      : "根据内容动态分块与留白。",
    "不要添加文章中不存在的事实；正文图片使用提供的 asset:// URI。",
  ]
    .filter(Boolean)
    .join("\n")
    .trim();
}

function legacyFeatureSummary(version: ChannelTemplateVersion): string[] {
  const artifact = asObject(version.artifact);
  const dsl = asObject(artifact?.dsl ?? (version as unknown as { dsl?: JsonValue }).dsl);
  const features = [
    dsl && asObject(dsl.tokens) ? "保留旧模板的颜色、字号、间距与圆角倾向" : undefined,
    dsl && asObject(dsl.components) ? "保留旧模板的语义组件选择" : undefined,
    Array.isArray(dsl?.rules) ? "保留旧模板的内容角色映射节奏" : undefined,
  ].filter((item): item is string => Boolean(item));
  return features.length ? features : ["旧模板已迁移为动态 HTML 排版提示词"];
}

async function migrateAccountReferences(
  workspace: WorkspaceRepository,
  versionMap: Map<string, { templateId: string; versionId: string }>,
): Promise<void> {
  for (const account of await workspace.list(WorkspaceKind.ChannelAccount)) {
    const layouts = { ...account.publisher?.layouts };
    let changed = false;
    for (const [publicationType, value] of Object.entries(layouts)) {
      const migrated = await migrateSelection(workspace, value, versionMap);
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
}

async function migratePlanReferences(
  workspace: WorkspaceRepository,
  versionMap: Map<string, { templateId: string; versionId: string }>,
): Promise<void> {
  for (const plan of await workspace.list(WorkspaceKind.ContentPlan)) {
    let changed = false;
    const destinations = [];
    for (const destination of plan.publishing.destinations) {
      const options = { ...destination.options };
      const migrated = await migrateSelection(workspace, options.layout, versionMap);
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
  versionMap: Map<string, { templateId: string; versionId: string }>,
): Promise<PublicationLayoutSelection | null> {
  const selection = asObject(value);
  if (!selection) return null;
  if (selection.mode === PublicationLayoutMode.Template) {
    const templateId = text(selection.templateId);
    const oldVersionId = text(selection.templateVersionId);
    if (!templateId || !oldVersionId) throw new Error("旧固定模板引用缺少模板或版本 ID");
    const mapped = versionMap.get(oldVersionId);
    if (!mapped || mapped.templateId !== templateId)
      throw new Error(`无法解析旧模板版本引用 ${templateId}/${oldVersionId}`);
    if (mapped.versionId === oldVersionId) return null;
    return {
      mode: PublicationLayoutMode.Template,
      templateId,
      templateVersionId: mapped.versionId,
    };
  }
  if (selection.mode !== "prompt" && selection.mode !== "template-prompt") return null;
  const extraPrompt = text(selection.prompt);
  if (!extraPrompt) throw new Error("旧排版提示词不能为空，无法迁移");
  let prompt = extraPrompt;
  if (selection.mode === "template-prompt") {
    const templateId = text(selection.templateId);
    const versionId = text(selection.templateVersionId);
    if (!templateId || !versionId) throw new Error("旧固定模板加提示词缺少模板版本");
    const template = await workspace.get(WorkspaceKind.ChannelTemplate, templateId);
    const mapped = versionMap.get(versionId);
    const version = template?.versions.find((item) => item.id === mapped?.versionId);
    const basePrompt = text(asObject(version?.artifact)?.prompt);
    if (!basePrompt) throw new Error("旧固定模板加提示词无法解析基础模板 Prompt");
    prompt = `${basePrompt}\n\n本次固定补充要求：${extraPrompt}`;
  }
  const migratedTemplate = await createPromptTemplate(workspace, prompt);
  return {
    mode: PublicationLayoutMode.Template,
    templateId: migratedTemplate.id,
    templateVersionId: migratedTemplate.versions[0]!.id,
  };
}

async function createPromptTemplate(
  workspace: WorkspaceRepository,
  prompt: string,
): Promise<ChannelPublicationTemplate> {
  const payload: JsonObject = {
    outputMode: "prompt_only",
    prompt,
    designSummary: "由旧版运行时排版提示词迁移为动态 HTML 模板",
    provenance: { method: "migration" },
    compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
  };
  const checksum = await artifactChecksum(payload);
  const id = `channel-template-migrated-${checksum.slice(0, 20)}`;
  const existing = await workspace.get(WorkspaceKind.ChannelTemplate, id);
  if (existing) return existing;
  const version: ChannelTemplateVersion = {
    id: `template-version-v3-${checksum.slice(0, 20)}`,
    version: 1,
    schemaVersion: WEIXIN_LAYOUT_SCHEMA_VERSION,
    checksum,
    compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
    artifact: payload,
    artifactSchemaVersion: WEIXIN_TEMPLATE_ARTIFACT_SCHEMA_VERSION,
    profileId: WEIXIN_TEMPLATE_CHATBOT_PROFILE_ID,
    profileVersion: WEIXIN_TEMPLATE_CHATBOT_PROFILE_VERSION,
    artifactChecksum: checksum,
    source: { kind: ChannelTemplateSourceKind.Chatbot, method: "legacy-runtime-prompt" },
    createdAt: new Date().toISOString(),
  };
  const template = createWorkspaceEntity({
    id,
    name: "迁移的动态 HTML 模板",
    description: "由旧版内容方案或发布账号自动迁移",
    enabled: true,
    channel: ChannelId.WeixinOfficialAccount,
    publicationType: "article",
    templateKind: WEIXIN_LAYOUT_TEMPLATE_KIND,
    versions: [version],
  });
  await workspace.save(WorkspaceKind.ChannelTemplate, template);
  return template;
}

async function artifactChecksum(payload: JsonObject): Promise<string> {
  return await fingerprint({
    profileId: WEIXIN_TEMPLATE_CHATBOT_PROFILE_ID,
    profileVersion: WEIXIN_TEMPLATE_CHATBOT_PROFILE_VERSION,
    kind: WEIXIN_LAYOUT_TEMPLATE_KIND,
    schemaVersion: WEIXIN_TEMPLATE_ARTIFACT_SCHEMA_VERSION,
    payload,
  });
}

function asObject(value: unknown): JsonObject | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
