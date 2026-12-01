import type { InteractiveChatTool } from "@trendpublish/agent";
import { encodeContentDataUri } from "@trendpublish/article";
import {
  ChatCapability,
  ImageCapability,
  SourceFetchCapability,
  SourceSearchCapability,
  type ConnectorClientResolver,
  type ConnectorManager,
} from "@trendpublish/connectors";
import {
  ChannelId,
  ChannelTemplateSourceKind,
  ChatArtifactPreviewStage,
  PublicationLayoutMode,
  WorkspaceKind,
  type ChannelPublicationTemplate,
  type ChannelTemplateVersion,
  type ChatArtifactPreviewProgress,
  type ContentPackage,
  type JsonObject,
  type JsonValue,
} from "@trendpublish/contracts";
import {
  createWorkspaceEntity,
  reviseWorkspaceEntity,
  type WorkspaceRepository,
} from "@trendpublish/core/workspace";
import {
  WEIXIN_LAYOUT_COMPILER_VERSION,
  WEIXIN_LAYOUT_COMPONENT_CATALOG,
  WEIXIN_LAYOUT_DSL_SCHEMA,
  WEIXIN_LAYOUT_ID_PATTERN,
  WEIXIN_LAYOUT_SCHEMA_VERSION,
  WEIXIN_LAYOUT_SPEC_EXAMPLE,
  WEIXIN_LAYOUT_STYLE_CATALOG,
  WEIXIN_LAYOUT_TEMPLATE_KIND,
  createWeixinGeneratedAsset,
  extractWeixinHistoricalStyle,
  parseWeixinLayoutDsl,
  WeixinArticlePreparationAgent,
  type ResolvedPublicationLayout,
} from "@trendpublish/publishing";
import { MemoryTaskStore, RuntimeEventHub, TaskRunner } from "@trendpublish/runtime";
import { parseObjectStorageUri, type ObjectStorage } from "@trendpublish/storage";
import type { ChatArtifact, ChatSession } from "@trendpublish/contracts";
import type { ChatbotArtifactDraft, ChatbotProfile, ChatbotToolContext } from "./chatbot.ts";

export const WEIXIN_TEMPLATE_CHATBOT_PROFILE_ID =
  "channel-template-authoring/weixin/article" as const;
export const WEIXIN_TEMPLATE_CHATBOT_PROFILE_VERSION = "3" as const;
export const WEIXIN_TEMPLATE_ARTIFACT_SCHEMA_VERSION = "channel-template-artifact.v3" as const;
export const WeixinTemplateOutputMode = {
  PromptOnly: "prompt_only",
  PromptWithDsl: "prompt_with_dsl",
} as const;
type WeixinTemplateOutputMode =
  (typeof WeixinTemplateOutputMode)[keyof typeof WeixinTemplateOutputMode];

export function createWeixinTemplateChatbotProfile(input: {
  workspace: WorkspaceRepository;
  connectionManager: ConnectorManager;
  connectors: ConnectorClientResolver;
  objectStorage?: ObjectStorage;
  fetcher?: typeof fetch;
}): ChatbotProfile {
  const connectionFor = async (capability: string, priorities: string[]) => {
    const definitions = new Map(
      input.connectionManager.definitions().map((definition) => [definition.id, definition]),
    );
    const priority = new Map(priorities.map((id, index) => [id, index]));
    return (await input.connectionManager.list())
      .filter(
        (connection) =>
          connection.enabled &&
          definitions.get(connection.connectorId)?.capabilities.includes(capability),
      )
      .sort(
        (left, right) =>
          (priority.get(left.connectorId) ?? 999) - (priority.get(right.connectorId) ?? 999) ||
          left.id.localeCompare(right.id),
      )[0];
  };
  const readiness = async () => {
    const [model, search, fetcher] = await Promise.all([
      connectionFor("chat", ["openai-compatible"]),
      connectionFor("source-search", [
        "exa-search",
        "tavily-search",
        "serper-search",
        "jina-search",
        "brave-search",
      ]),
      connectionFor("source-fetch", ["firecrawl", "jina", "auto"]),
    ]);
    const modelDefinition = model
      ? input.connectionManager.definitions().find((item) => item.id === model.connectorId)
      : undefined;
    const missingCapabilities = [
      ...(!model ? ["chat"] : []),
      ...(model && !modelDefinition?.capabilities.includes("tool-calling") ? ["tool-calling"] : []),
      ...(!search ? ["source-search"] : []),
      ...(!fetcher ? ["source-fetch"] : []),
    ];
    return { ready: !missingCapabilities.length, missingCapabilities };
  };

  return {
    id: WEIXIN_TEMPLATE_CHATBOT_PROFILE_ID,
    version: WEIXIN_TEMPLATE_CHATBOT_PROFILE_VERSION,
    name: "微信公众号图文模板制作",
    description: "通过多轮对话研究历史排版或咨询风格，并生成可预览的微信模板候选。",
    artifactKinds: [WEIXIN_LAYOUT_TEMPLATE_KIND],
    initializationSchema: {
      type: "object",
      additionalProperties: false,
      required: ["method"],
      properties: {
        method: { enum: ["history", "consultation"] },
        templateId: { type: "string" },
      },
    },
    budget: { maxTurns: 8 },
    async validateContext(value) {
      const method = value.method;
      if (method !== "history" && method !== "consultation") {
        throw new Error("模板制作方式必须是 history 或 consultation");
      }
      const templateId = optionalText(value.templateId);
      let templateRevision: number | undefined;
      if (templateId) {
        const template = await input.workspace.get(WorkspaceKind.ChannelTemplate, templateId);
        if (!template) throw new Error("要创建新版本的模板不存在");
        if (
          template.channel !== ChannelId.WeixinOfficialAccount ||
          template.publicationType !== "article"
        ) {
          throw new Error("模板与当前 ChatBot Profile 不兼容");
        }
        templateRevision = template.revision;
      }
      return {
        title: method === "history" ? "参考公众号制作模板" : "咨询排版风格",
        subject: { kind: "channel-template", ...(templateId ? { id: templateId } : {}) },
        context: {
          channel: ChannelId.WeixinOfficialAccount,
          publicationType: "article",
          method,
          ...(templateId ? { templateId, templateRevision: templateRevision! } : {}),
        },
      };
    },
    readiness,
    async resolveModel() {
      const connection = await connectionFor("chat", ["openai-compatible"]);
      if (!connection) throw new Error("没有可用的 ChatBot 模型连接");
      return await input.connectors.get(connection.id, ChatCapability);
    },
    systemPrompt: (session) => buildSystemPrompt(session),
    async tools(session, context) {
      const tools: InteractiveChatTool[] = [
        inspectTemplateCandidateTool(session, context),
        inspectTemplateAssetsTool(session, context),
        getWeixinLayoutSpecTool(),
        createTemplateAssetTool(
          connectionFor,
          input.connectors,
          input.objectStorage,
          input.fetcher,
        ),
        searchReferenceArticlesTool(connectionFor, input.connectors),
        extractReferenceStylesTool(connectionFor, input.connectors),
      ];
      if (optionalText(session.context.templateId)) {
        tools.splice(1, 0, inspectCurrentTemplateTool(session, input.workspace));
      }
      return tools;
    },
    artifactInterrupt: {
      name: "propose_channel_template",
      label: "提交模板候选",
      category: "artifact",
      description:
        "提交已经完成的不可变模板候选。首个候选必须先得到用户对 outputMode 的明确确认；同模式修订继承已有候选，切换模式时重新确认。调用本工具才表示候选已经生成，不能只在普通回复中声称即将生成。",
      summarizeInput(value) {
        return {
          outputMode: value.outputMode ?? null,
          basedOnArtifactId: value.basedOnArtifactId ?? null,
          hasDsl: value.dsl !== undefined,
        };
      },
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["outputMode", "prompt", "designSummary", "provenance"],
        properties: {
          outputMode: {
            enum: Object.values(WeixinTemplateOutputMode),
            description:
              "prompt_only 只生成固定排版 Prompt；prompt_with_dsl 同时生成固定 Prompt 和强类型微信 DSL。",
          },
          prompt: {
            type: "string",
            minLength: 1,
            maxLength: 12_000,
            description:
              "可直接用于微信排版 Agent 的固定约束，描述视觉语气、组件选择、内容节奏、图片与移动端规则；不得改写正文事实。",
          },
          dsl: WEIXIN_LAYOUT_DSL_SCHEMA,
          designSummary: {
            type: "string",
            minLength: 1,
            maxLength: 2_000,
            description: "面向用户的简洁设计说明，明确排版气质、关键组件和适用内容。",
          },
          basedOnArtifactId: {
            type: "string",
            minLength: 1,
            description: "修订会话内已有候选时必填；首次候选或基于已保存模板创建时不填。",
          },
          provenance: {
            type: "object",
            additionalProperties: false,
            required: ["method"],
            properties: {
              method: {
                enum: ["history", "consultation", "revision"],
                description: "候选的实际制作来源。",
              },
              tags: {
                type: "array",
                maxItems: 30,
                items: { type: "string", minLength: 1, maxLength: 100 },
                description: "用户确认的风格标签，不得自行补充未讨论偏好。",
              },
              references: {
                type: "array",
                maxItems: 25,
                description: "历史研究工具实际返回的脱敏引用，不包含文章正文。",
                items: {
                  type: "object",
                  additionalProperties: false,
                  required: ["contentHash"],
                  properties: {
                    url: { type: "string", format: "uri" },
                    title: { type: "string", maxLength: 500 },
                    contentHash: { type: "string", pattern: "^[a-f0-9]{64}$" },
                  },
                },
              },
              extractedFeatures: {
                type: "array",
                maxItems: 100,
                items: { type: "string", minLength: 1, maxLength: 500 },
                description: "研究工具返回的排版特征摘要，不包含历史正文。",
              },
            },
          },
        },
      },
      parse(value): ChatbotArtifactDraft {
        const outputMode = parseOutputMode(value.outputMode);
        const prompt = requiredText(value.prompt, "模板 Prompt");
        if (prompt.length > 12_000) throw new Error("模板 Prompt 不能超过 12000 字符");
        if (outputMode === WeixinTemplateOutputMode.PromptOnly && value.dsl !== undefined) {
          throw new Error("Prompt-only 候选不能包含 DSL");
        }
        if (outputMode === WeixinTemplateOutputMode.PromptWithDsl && value.dsl === undefined) {
          throw new Error("Prompt+DSL 候选必须包含 DSL");
        }
        const dsl = value.dsl === undefined ? undefined : parseWeixinLayoutDsl(value.dsl);
        const designSummary = requiredText(value.designSummary, "设计摘要");
        const provenance = parseProvenance(value.provenance);
        const basedOnArtifactId = optionalText(value.basedOnArtifactId);
        return {
          kind: WEIXIN_LAYOUT_TEMPLATE_KIND,
          schemaVersion: WEIXIN_TEMPLATE_ARTIFACT_SCHEMA_VERSION,
          ...(basedOnArtifactId ? { basedOnArtifactId } : {}),
          payload: {
            outputMode,
            prompt,
            ...(dsl ? { dsl: dsl as unknown as JsonValue } : {}),
            designSummary,
            provenance,
            compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
          },
        };
      },
    },
    async preview({ artifact, contentPackageId, signal, onProgress }) {
      const payload = parseArtifactPayload(artifact);
      onProgress?.({
        stage: ChatArtifactPreviewStage.LoadingContent,
        label: "正在读取真实文章和模板候选",
      });
      const stored = await input.workspace.get(WorkspaceKind.ContentPackage, contentPackageId);
      if (!stored) throw new Error("用于预览的真实内容包不存在");
      onProgress?.({
        stage: ChatArtifactPreviewStage.ResolvingCapabilities,
        label: "正在连接排版模型和图片工具",
      });
      const model = await resolveProfileModel(connectionFor, input.connectors);
      const image = await resolveProfileImage(connectionFor, input.connectors);
      const content = await compilePreview({
        contentPackage: stored.contentPackage,
        payload,
        checksum: artifact.checksum,
        key: contentPackageId,
        model,
        image,
        objectStorage: input.objectStorage,
        fetcher: input.fetcher,
        signal,
        onProgress,
      });
      return {
        content,
        diagnostics: content.diagnostics,
        prompt: payload.prompt,
        outputMode: payload.outputMode,
        dynamicExample: payload.outputMode === WeixinTemplateOutputMode.PromptOnly,
        ...(payload.dsl
          ? {
              layout: {
                assets: payload.dsl.assets,
                assetSlots: payload.dsl.assetSlots,
                components: payload.dsl.components,
              },
            }
          : {}),
      } as unknown as JsonObject;
    },
    async confirm({ session, artifact, name, description, templateId, revision }) {
      const payload = parseArtifactPayload(artifact);
      const resolvedTemplateId = templateId ?? optionalText(session.context.templateId);
      const deterministicTemplateId = `channel-template-${artifact.id}`;
      const current = await input.workspace.get(
        WorkspaceKind.ChannelTemplate,
        resolvedTemplateId ?? deterministicTemplateId,
      );
      if (resolvedTemplateId && !current) throw new Error("排版模板不存在");
      const expectedRevision =
        optionalPositiveInteger(session.context.templateRevision) ?? revision;
      if (current && expectedRevision !== undefined && expectedRevision !== current.revision) {
        throw new Error("排版模板已被其他操作更新");
      }
      const existing = current?.versions.find(
        (item) => item.artifactChecksum === artifact.checksum,
      );
      if (current && existing) {
        return {
          entityId: current.id,
          entityVersionId: existing.id,
          result: {
            templateId: current.id,
            templateVersionId: existing.id,
            revision: current.revision,
          },
          session: {
            subject: { kind: "channel-template", id: current.id },
            context: {
              ...session.context,
              templateId: current.id,
              templateRevision: current.revision,
            },
          },
        };
      }
      const now = new Date().toISOString();
      const provenance = payload.provenance;
      const version: ChannelTemplateVersion = {
        id: `template-version-${artifact.checksum.slice(0, 24)}`,
        version: (current?.versions.at(-1)?.version ?? 0) + 1,
        schemaVersion: WEIXIN_LAYOUT_SCHEMA_VERSION,
        checksum: artifact.checksum,
        compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
        artifact: artifact.payload as unknown as JsonValue,
        artifactSchemaVersion: artifact.schemaVersion,
        profileId: WEIXIN_TEMPLATE_CHATBOT_PROFILE_ID,
        profileVersion: WEIXIN_TEMPLATE_CHATBOT_PROFILE_VERSION,
        artifactChecksum: artifact.checksum,
        source: {
          kind: ChannelTemplateSourceKind.Chatbot,
          method: provenance.method,
          tags: provenance.tags,
          references: provenance.references?.map((reference) => ({
            url: reference.url,
            title: reference.title,
            contentHash: reference.contentHash,
          })),
        },
        createdAt: now,
      };
      let template: ChannelPublicationTemplate;
      if (current) {
        const latest = await input.workspace.get(WorkspaceKind.ChannelTemplate, current.id);
        if (latest?.versions.some((item) => item.artifactChecksum === artifact.checksum)) {
          const saved = latest.versions.find(
            (item) => item.artifactChecksum === artifact.checksum,
          )!;
          return confirmationResult(session, latest, saved);
        }
        if (latest?.revision !== current.revision) throw new Error("排版模板已被其他操作更新");
        template = reviseWorkspaceEntity(current, {
          name: current.name,
          description: description ?? current.description,
          enabled: current.enabled,
          channel: current.channel,
          publicationType: current.publicationType,
          templateKind: current.templateKind,
          activeVersionId: current.activeVersionId,
          versions: [...current.versions, version],
        });
      } else {
        template = createWorkspaceEntity({
          id: deterministicTemplateId,
          name: requiredText(name, "模板名称"),
          description,
          enabled: true,
          channel: ChannelId.WeixinOfficialAccount,
          publicationType: "article",
          templateKind: WEIXIN_LAYOUT_TEMPLATE_KIND,
          versions: [version],
        });
      }
      try {
        await input.workspace.save(WorkspaceKind.ChannelTemplate, template);
      } catch (error) {
        const saved = await input.workspace.get(WorkspaceKind.ChannelTemplate, template.id);
        const savedVersion = saved?.versions.find(
          (item) => item.artifactChecksum === artifact.checksum,
        );
        if (!saved || !savedVersion) throw error;
        return confirmationResult(session, saved, savedVersion);
      }
      return confirmationResult(session, template, version);
    },
  };
}

function confirmationResult(
  session: ChatSession,
  template: ChannelPublicationTemplate,
  version: ChannelTemplateVersion,
) {
  return {
    entityId: template.id,
    entityVersionId: version.id,
    result: {
      templateId: template.id,
      templateVersionId: version.id,
      revision: template.revision,
    },
    session: {
      subject: { kind: "channel-template", id: template.id },
      context: {
        ...session.context,
        templateId: template.id,
        templateRevision: template.revision,
      },
    },
  };
}

function inspectTemplateCandidateTool(
  session: ChatSession,
  context: ChatbotToolContext,
): InteractiveChatTool {
  return {
    name: "inspect_template_candidate",
    label: "读取模板候选",
    description:
      "读取当前会话内一个真实模板候选。用户要求修订已有候选时先调用，不能依赖候选摘要猜测 Prompt 或 DSL；artifactId 省略时读取当前候选。",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        artifactId: {
          type: "string",
          minLength: 1,
          description: "要读取的候选 ID；省略时使用当前候选。",
        },
      },
    },
    summarizeInput(value) {
      return { artifactId: value.artifactId ?? session.currentArtifactId ?? null };
    },
    async execute(value) {
      const artifactId = optionalText(value.artifactId) ?? session.currentArtifactId;
      if (!artifactId) throw new Error("当前会话还没有模板候选");
      const artifact = await context.getArtifact(artifactId);
      if (!artifact) throw new Error("模板候选不存在或不属于当前会话");
      const payload = parseArtifactPayload(artifact);
      return {
        artifactId: artifact.id,
        ordinal: artifact.ordinal,
        outputMode: payload.outputMode,
        prompt: payload.prompt,
        ...(payload.dsl ? { dsl: payload.dsl as unknown as JsonValue } : {}),
        assets: payload.dsl?.assets ?? [],
        assetSlots: payload.dsl?.assetSlots ?? [],
        designSummary: payload.designSummary,
        provenance: payload.provenance as unknown as JsonValue,
        basedOnArtifactId: artifact.basedOnArtifactId ?? null,
      } as unknown as JsonValue;
    },
  };
}

function inspectTemplateAssetsTool(
  session: ChatSession,
  context: ChatbotToolContext,
): InteractiveChatTool {
  return {
    name: "inspect_template_assets",
    label: "读取模板资源",
    description:
      "读取当前候选或指定候选中已经冻结的背景、纹理、装饰图片和动态素材槽位。修订模板资源时先调用。",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { artifactId: { type: "string", minLength: 1 } },
    },
    async execute(value) {
      const artifactId = optionalText(value.artifactId) ?? session.currentArtifactId;
      if (!artifactId) return { artifactId: null, assets: [], assetSlots: [] };
      const artifact = await context.getArtifact(artifactId);
      if (!artifact) throw new Error("模板候选不存在或不属于当前会话");
      const payload = parseArtifactPayload(artifact);
      return {
        artifactId,
        outputMode: payload.outputMode,
        assets: payload.dsl?.assets ?? [],
        assetSlots: payload.dsl?.assetSlots ?? [],
      } as unknown as JsonValue;
    },
  };
}

function createTemplateAssetTool(
  connectionFor: (capability: string, priorities: string[]) => Promise<{ id: string } | undefined>,
  connectors: ConnectorClientResolver,
  objectStorage?: ObjectStorage,
  fetcher?: typeof fetch,
): InteractiveChatTool {
  return {
    name: "create_template_asset",
    label: "生成模板固定资源",
    description:
      "为 Prompt+DSL 模板生成并冻结背景、纹理或装饰图片。返回的 id、uri、mimeType、checksum、alt 和可选 role 必须完整写入候选 DSL assets；Prompt-only 不调用。",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["prompt", "alt"],
      properties: {
        prompt: { type: "string", minLength: 1, maxLength: 4_000 },
        alt: { type: "string", minLength: 1, maxLength: 500 },
        aspectRatio: { type: "string", maxLength: 30 },
        role: {
          type: "string",
          pattern: WEIXIN_LAYOUT_ID_PATTERN,
          description: "素材的语义用途，例如 hero-banner、paper-texture 或 section-decoration",
        },
      },
    },
    summarizeInput(value) {
      return { alt: value.alt ?? null, aspectRatio: value.aspectRatio ?? "1:1" };
    },
    async execute(value, context) {
      const connection = await connectionFor("image", ["openai-compatible"]);
      if (!connection) throw new Error("没有可用的图片生成连接");
      const image = await connectors.get(connection.id, ImageCapability);
      const asset = await createWeixinGeneratedAsset({
        image,
        prompt: requiredText(value.prompt, "模板资源提示词"),
        alt: requiredText(value.alt, "模板资源替代文本"),
        aspectRatio: optionalText(value.aspectRatio) ?? "1:1",
        signal: context.signal,
        traceId: "weixin-template-chatbot",
        fetcher: fetcher ?? fetch,
        objectStorage,
        source: "weixin-template-chatbot",
      });
      const role = optionalText(value.role);
      return {
        id: asset.id,
        uri: asset.source.uri,
        mimeType: asset.mimeType ?? "image/png",
        checksum: asset.checksum,
        alt: asset.alt ?? "模板装饰资源",
        ...(role ? { role } : {}),
      };
    },
  };
}

function inspectCurrentTemplateTool(
  session: ChatSession,
  workspace: WorkspaceRepository,
): InteractiveChatTool {
  const templateId = requiredText(session.context.templateId, "当前模板 ID");
  return {
    name: "inspect_current_template",
    label: "读取已保存模板",
    description:
      "读取本会话正在编辑的已保存模板。首次讨论或修订现有模板前先调用；versionId 省略时读取激活版本，没有激活版本则读取最新版本。",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        versionId: {
          type: "string",
          minLength: 1,
          description: "指定模板版本 ID；省略时读取激活或最新版本。",
        },
      },
    },
    summarizeInput(value) {
      return { templateId, versionId: value.versionId ?? null };
    },
    async execute(value) {
      const template = await workspace.get(WorkspaceKind.ChannelTemplate, templateId);
      if (!template) throw new Error("正在编辑的模板不存在");
      if (
        template.channel !== ChannelId.WeixinOfficialAccount ||
        template.publicationType !== "article"
      ) {
        throw new Error("正在编辑的模板与微信公众号图文不兼容");
      }
      const requestedVersionId = optionalText(value.versionId);
      const versionId = requestedVersionId ?? template.activeVersionId;
      const version = versionId
        ? template.versions.find((item) => item.id === versionId)
        : template.versions.at(-1);
      if (!version) throw new Error(requestedVersionId ? "指定模板版本不存在" : "模板还没有版本");
      return savedTemplateView(template, version);
    },
  };
}

function getWeixinLayoutSpecTool(): InteractiveChatTool {
  return {
    name: "get_weixin_layout_spec",
    label: "读取微信 DSL 规范",
    description:
      "仅在用户已确认 Prompt+DSL，或用户主动询问 DSL 能力时调用。返回微信强类型 DSL Schema、组件目录、确定性约束和有效示例；Prompt-only 不需要调用。",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
    async execute() {
      return {
        schemaVersion: WEIXIN_LAYOUT_SCHEMA_VERSION,
        compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
        schema: WEIXIN_LAYOUT_DSL_SCHEMA,
        idRules: {
          pattern: WEIXIN_LAYOUT_ID_PATTERN,
          appliesTo: ["token names", "style IDs", "component IDs", "asset IDs", "slot IDs"],
          componentIdsAreNotLimitedToExampleNames: true,
        },
        componentCatalog: WEIXIN_LAYOUT_COMPONENT_CATALOG,
        styleCatalog: WEIXIN_LAYOUT_STYLE_CATALOG,
        constraints: {
          noRawHtml: true,
          noScripts: true,
          noExternalStyles: true,
          structuredStylesOnly: true,
          iterativeTraversal: true,
          unlimitedProductNesting: true,
          bodyNodesCompleteUniqueAndOrdered: true,
        },
        layoutPlan: {
          description:
            "assetBindings 只属于每篇文章的运行时布局计划，不属于模板 DSL；DSL 只通过 assetSlots 声明槽位。",
          root: {
            type: "group",
            componentId: "document",
            children: [{ type: "content", nodeId: "article-node-id", componentId: "paragraph" }],
          },
          assetBindings: { "dynamic-slot-id": "generated-asset-id" },
        },
        example: WEIXIN_LAYOUT_SPEC_EXAMPLE as unknown as JsonValue,
      } as unknown as JsonValue;
    },
  };
}

function savedTemplateView(
  template: ChannelPublicationTemplate,
  version: ChannelTemplateVersion,
): JsonObject {
  const artifact = asObject(version.artifact);
  const prompt = optionalText(artifact?.prompt);
  const designSummary = optionalText(artifact?.designSummary);
  const provenance = artifact?.provenance;
  if (!artifact) throw new Error("模板版本没有新协议 Artifact；请先完成模板迁移");
  const dsl = artifact.dsl;
  const outputMode = parseOutputMode(artifact.outputMode);
  return {
    templateId: template.id,
    templateName: template.name,
    templateDescription: template.description ?? null,
    templateRevision: template.revision,
    versionId: version.id,
    version: version.version,
    active: template.activeVersionId === version.id,
    outputMode,
    ...(prompt ? { prompt } : {}),
    ...(dsl ? { dsl: structuredClone(dsl) } : {}),
    assets: isObjectValue(dsl) && Array.isArray(dsl.assets) ? structuredClone(dsl.assets) : [],
    assetSlots:
      isObjectValue(dsl) && Array.isArray(dsl.assetSlots) ? structuredClone(dsl.assetSlots) : [],
    ...(designSummary ? { designSummary } : {}),
    ...(provenance ? { provenance: structuredClone(provenance) } : {}),
    source: structuredClone(version.source),
  } as JsonObject;
}

function buildSystemPrompt(session: ChatSession): string {
  return [
    "# 角色",
    "你是微信公众号图文模板制作 ChatBot。像标准助手一样自由多轮对话，不执行固定问卷；用户可以随时追问、改变方向或要求修订。",
    "# 每轮结束契约",
    "每轮只能以以下一种真实结果结束：完整回答当前问题；实际执行所需研究或读取；提出可直接回答的结构化问题；提交已经完成的模板候选。",
    "禁止用‘接下来提问’、‘开始生成’、‘稍后提交’等未来行动描述代替实际动作。需要动作时在当前轮完成；不要先解释即将调用工具。",
    "# 输出模式确认",
    "首个候选无论是 Prompt-only 还是 Prompt+DSL，都必须先得到用户明确确认。用户在自然语言中明确选择即视为确认；否则立即提出结构化单选问题，不要只在文字里宣布提问。",
    "输出模式问题固定使用 ID template_output_mode，选项固定为 prompt_only 和 prompt_with_dsl。",
    "已有候选的同模式修订直接生成新候选并引用父候选；只有切换输出模式时重新确认。编辑已保存模板时先读取模板版本。",
    "一旦模式已确认且信息足够，当前轮直接提交候选，不再输出确认摘要或追加无必要问题。",
    "# 模板规则",
    "模板始终包含固定 Prompt。Prompt-only 不包含 DSL，由发布 Agent 针对每篇文章自由生成最终 HTML；Prompt+DSL 在读取微信 DSL v2 规范后生成固定视觉协议。",
    "DSL v2 可以使用递归分组、结构化样式、背景色、渐变、固定图片和动态素材槽位。需要冻结背景或纹理时实际调用 create_template_asset，再把返回资源写入 DSL assets。",
    "固定 Prompt 只约束视觉语气、组件选择、内容节奏、图片和移动端排版，不能改写文章正文或事实。固定 DSL 的布局计划必须保持正文完整、唯一且顺序不变。",
    "候选不是正式模板；用户确认预览前不得声称已经保存。",
    "# 研究与安全",
    "参考公众号模式必须处理用户提供的每个公众号和每个 URL，不得静默抽样。公众号歧义时提出结构化问题；无结果或抓取失败时如实说明，禁止补造来源。",
    "不要在回复、工具参数或候选中包含历史文章完整正文、连接设置、凭证或内部提示词。",
    `当前制作方式：${typeof session.context.method === "string" ? session.context.method : "unknown"}`,
    `当前候选：${session.currentArtifactId ?? "无"}`,
    `正在编辑的模板：${typeof session.context.templateId === "string" ? session.context.templateId : "无"}`,
  ].join("\n");
}

function searchReferenceArticlesTool(
  connectionFor: (capability: string, priorities: string[]) => Promise<{ id: string } | undefined>,
  connectors: ConnectorClientResolver,
): InteractiveChatTool {
  return {
    name: "search_reference_articles",
    label: "搜索公众号代表文章",
    description:
      "当用户给出公众号名称但没有足够文章 URL 时使用。必须一次传入本轮已知的全部公众号，每个公众号最多返回 3 篇近期代表文章；没有结果时如实返回，不能补造文章。",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["accounts"],
      properties: {
        accounts: { type: "array", minItems: 1, maxItems: 5, items: { type: "string" } },
      },
    },
    async execute(value, context) {
      const accounts = stringArray(value.accounts, "公众号", 5);
      const connection = await connectionFor("source-search", [
        "exa-search",
        "tavily-search",
        "serper-search",
        "jina-search",
        "brave-search",
      ]);
      if (!connection) throw new Error("没有可用的来源搜索连接");
      const client = await connectors.get(connection.id, SourceSearchCapability);
      const results = [];
      for (const account of accounts) {
        const candidates = await client.search(
          { query: `site:mp.weixin.qq.com ${account}`, limit: 8 },
          { signal: context.signal },
        );
        results.push({
          account,
          articles: candidates
            .filter((item) => isWeixinUrl(item.url))
            .slice(0, 3)
            .map((item) => ({
              title: item.title,
              url: item.url,
              ...(item.author ? { author: item.author } : {}),
              ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
            })),
        });
      }
      return { results };
    },
  };
}

function extractReferenceStylesTool(
  connectionFor: (capability: string, priorities: string[]) => Promise<{ id: string } | undefined>,
  connectors: ConnectorClientResolver,
): InteractiveChatTool {
  return {
    name: "extract_reference_styles",
    label: "提取历史文章排版特征",
    description:
      "处理用户明确提供或已确认的全部微信公众号文章 URL，一次最多 10 个。读取正文后立即丢弃，只返回标题、URL、内容 hash 和排版特征；逐篇失败会在 failures 返回。必须一次处理完并如实告知，当前 Turn 不得对同一失败 URL 无意义重试。",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["urls"],
      properties: {
        urls: {
          type: "array",
          minItems: 1,
          maxItems: 10,
          items: { type: "string", format: "uri" },
        },
      },
    },
    async execute(value, context) {
      const urls = stringArray(value.urls, "历史文章 URL", 10);
      if (urls.some((url) => !isWeixinUrl(url)))
        throw new Error("历史文章 URL 必须来自 mp.weixin.qq.com");
      const connection = await connectionFor("source-fetch", ["firecrawl", "jina", "auto"]);
      if (!connection) throw new Error("没有可用的来源抓取连接");
      const client = await connectors.get(connection.id, SourceFetchCapability);
      const references = [];
      const failures = [];
      for (const url of urls) {
        try {
          const documents = await client.fetch(url, { signal: context.signal });
          const document = documents.find((item) => item.content?.trim());
          if (!document?.content) throw new Error("抓取连接没有返回文章正文");
          const style = await extractWeixinHistoricalStyle({
            html: document.rawHtml,
            markdown: document.content,
          });
          references.push({
            url,
            ...(document.title || style.title ? { title: document.title || style.title } : {}),
            contentHash: style.contentHash,
            features: style.features,
            sourceFormat: style.sourceFormat,
            diagnostics: style.diagnostics,
          });
        } catch (error) {
          failures.push({ url, error: describeExtractionError(error) });
        }
      }
      return { references, failures };
    },
  };
}

async function resolveProfileModel(
  connectionFor: (capability: string, priorities: string[]) => Promise<{ id: string } | undefined>,
  connectors: ConnectorClientResolver,
) {
  const connection = await connectionFor("chat", ["openai-compatible"]);
  if (!connection) throw new Error("没有可用的 ChatBot 模型连接");
  return await connectors.get(connection.id, ChatCapability);
}

async function resolveProfileImage(
  connectionFor: (capability: string, priorities: string[]) => Promise<{ id: string } | undefined>,
  connectors: ConnectorClientResolver,
) {
  const connection = await connectionFor("image", ["openai-compatible"]);
  return connection ? await connectors.get(connection.id, ImageCapability) : undefined;
}

async function compilePreview(input: {
  contentPackage: ContentPackage;
  payload: ReturnType<typeof parseArtifactPayload>;
  checksum: string;
  key: string;
  model: Awaited<ReturnType<typeof resolveProfileModel>>;
  image?: Awaited<ReturnType<typeof resolveProfileImage>>;
  objectStorage?: ObjectStorage;
  fetcher?: typeof fetch;
  signal?: AbortSignal;
  onProgress?(progress: ChatArtifactPreviewProgress): void;
}) {
  const destinationId = `chat-template-preview:${input.key}`;
  const layout: ResolvedPublicationLayout = {
    selection: { mode: PublicationLayoutMode.Template },
    source: "content-plan",
    outputMode: input.payload.outputMode,
    prompt: input.payload.prompt,
    ...(input.payload.dsl ? { dsl: input.payload.dsl } : {}),
    templateChecksum: input.checksum,
    templateName: "ChatBot 候选预览",
    templateVersion: 1,
  };
  const jobId = `chat-template-preview:${input.key}`;
  const events = new RuntimeEventHub({ capacity: 100 });
  const unsubscribe = events.subscribe(
    (event) => {
      const progress = weixinPreviewProgressForTask(event.type, event.taskId);
      if (progress) input.onProgress?.(progress);
    },
    { jobId },
  );
  const task = new TaskRunner(new MemoryTaskStore(), {
    events,
    ...(input.signal ? { createSignal: () => input.signal! } : {}),
  }).forJob(jobId);
  let prepared: Awaited<ReturnType<WeixinArticlePreparationAgent["prepare"]>>;
  try {
    prepared = await new WeixinArticlePreparationAgent({
      model: input.model,
      image: input.image,
      task,
      objectStorage: input.objectStorage,
      fetcher: input.fetcher,
    }).prepare({
      contentPackage: input.contentPackage,
      destination: {
        id: destinationId,
        channel: ChannelId.WeixinOfficialAccount,
        accountId: "chat-template-preview",
        publicationType: "article",
      },
      account: {
        id: "chat-template-preview",
        channel: ChannelId.WeixinOfficialAccount,
        name: "模板预览",
        connectionId: "preview",
        revision: 1,
      },
      layout,
    });
  } finally {
    unsubscribe();
  }
  const render = prepared.render;
  input.onProgress?.({
    stage: ChatArtifactPreviewStage.PreparingAssets,
    label: "正在整理正文图片和手机端预览",
  });
  const previewAssets = await Promise.all(
    [...input.contentPackage.assets, ...prepared.templateAssets, ...prepared.generatedAssets].map(
      async (asset) => ({
        id: asset.id,
        mediaType: asset.mediaType,
        mimeType: asset.mimeType,
        alt: asset.alt,
        source: await safePreviewSource(asset.source.uri, asset.mimeType, input.objectStorage),
      }),
    ),
  );
  let html = render.html;
  for (const asset of previewAssets) {
    if (asset.source) {
      html = html
        .split(`asset://${encodeURIComponent(asset.id)}`)
        .join(asset.source.replaceAll("&", "&amp;").replaceAll('"', "&quot;"));
    }
  }
  return {
    renderId: render.renderId,
    html,
    diagnostics: render.diagnostics,
    componentUsage: render.componentUsage,
    layoutPlan: render.layoutPlan ?? null,
    coverAssetId: prepared.payload.coverAssetId,
    assets: previewAssets.filter((asset) => asset.source),
  };
}

export function weixinPreviewProgressForTask(
  eventType: string,
  taskId: string | undefined,
): ChatArtifactPreviewProgress | null {
  if (eventType !== "task.started" || !taskId) return null;
  if (taskId.includes("get_weixin_html_spec"))
    return {
      stage: ChatArtifactPreviewStage.ReadingHtmlSpec,
      label: "正在读取微信公众号 HTML 规范",
    };
  if (taskId.includes("inspect_weixin_template"))
    return {
      stage: ChatArtifactPreviewStage.ReadingTemplate,
      label: "正在读取固定 DSL 模板",
    };
  if (taskId.includes("create_layout_asset"))
    return {
      stage: ChatArtifactPreviewStage.GeneratingLayoutAsset,
      label: "正在生成排版图片素材",
    };
  if (taskId.includes("checkpoint_weixin_html"))
    return {
      stage: ChatArtifactPreviewStage.RenderingHtml,
      label: "正在检查并冻结微信 HTML",
    };
  if (taskId.includes("render_weixin_template"))
    return {
      stage: ChatArtifactPreviewStage.RenderingDsl,
      label: "正在校验并编译固定 DSL 布局",
    };
  if (taskId.includes("create_cover_asset"))
    return {
      stage: ChatArtifactPreviewStage.GeneratingCover,
      label: "正在生成文章封面",
    };
  if (taskId.includes("agent/submission/"))
    return {
      stage: ChatArtifactPreviewStage.ValidatingArticle,
      label: "正在校验标题、摘要和素材引用",
    };
  if (taskId.includes("agent/turn/"))
    return {
      stage: ChatArtifactPreviewStage.Planning,
      label: "正在分析文章并规划微信排版",
    };
  return null;
}

async function safePreviewSource(
  uri: string,
  mimeType: string | undefined,
  objects?: ObjectStorage,
): Promise<string | null> {
  if (uri.startsWith("data:") || /^https?:\/\//i.test(uri)) return uri;
  const key = parseObjectStorageUri(uri);
  if (!key || !objects) return null;
  const stored = await objects.get(key);
  if (!stored) return null;
  return encodeContentDataUri(
    stored.body,
    stored.contentType ?? mimeType ?? "application/octet-stream",
  );
}

function parseArtifactPayload(artifact: ChatArtifact): {
  outputMode: WeixinTemplateOutputMode;
  prompt: string;
  dsl?: ReturnType<typeof parseWeixinLayoutDsl>;
  designSummary: string;
  provenance: ReturnType<typeof parseProvenance>;
} {
  if (artifact.schemaVersion !== WEIXIN_TEMPLATE_ARTIFACT_SCHEMA_VERSION) {
    throw new Error(`不支持模板候选版本 ${artifact.schemaVersion}`);
  }
  if (artifact.payload.compilerVersion !== WEIXIN_LAYOUT_COMPILER_VERSION) {
    throw new Error("模板候选与当前微信编译器不兼容");
  }
  const outputMode = parseOutputMode(artifact.payload.outputMode);
  if (outputMode === WeixinTemplateOutputMode.PromptOnly && artifact.payload.dsl !== undefined) {
    throw new Error("动态 HTML 候选不能包含 DSL");
  }
  if (outputMode === WeixinTemplateOutputMode.PromptWithDsl && artifact.payload.dsl === undefined) {
    throw new Error("固定 DSL 候选缺少 DSL");
  }
  return {
    outputMode,
    prompt: requiredText(artifact.payload.prompt, "模板 Prompt"),
    ...(artifact.payload.dsl ? { dsl: parseWeixinLayoutDsl(artifact.payload.dsl) } : {}),
    designSummary: requiredText(artifact.payload.designSummary, "设计摘要"),
    provenance: parseProvenance(artifact.payload.provenance),
  };
}

function parseProvenance(value: unknown): {
  method: string;
  tags?: string[];
  references?: Array<{ url?: string; title?: string; contentHash: string }>;
  extractedFeatures?: string[];
} {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("制作来源格式无效");
  const input = value as Record<string, unknown>;
  const method = requiredText(input.method, "制作方式");
  if (!["history", "consultation", "revision"].includes(method)) {
    throw new Error("制作方式无效");
  }
  const tags = optionalStringArray(input.tags, 30);
  const extractedFeatures = optionalStringArray(input.extractedFeatures, 100);
  if (Array.isArray(input.references) && input.references.length > 25) {
    throw new Error("历史引用最多 25 项");
  }
  const references = Array.isArray(input.references)
    ? input.references.map((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item))
          throw new Error("历史引用格式无效");
        const reference = item as Record<string, unknown>;
        const contentHash = requiredText(reference.contentHash, "历史内容 hash");
        if (!/^[a-f0-9]{64}$/.test(contentHash)) throw new Error("历史内容 hash 无效");
        const url = optionalText(reference.url);
        if (url && !isWeixinUrl(url)) throw new Error("历史引用 URL 必须来自 mp.weixin.qq.com");
        return {
          ...(url ? { url } : {}),
          ...(optionalText(reference.title) ? { title: optionalText(reference.title) } : {}),
          contentHash,
        };
      })
    : undefined;
  return {
    method,
    ...(tags?.length ? { tags } : {}),
    ...(references?.length ? { references } : {}),
    ...(extractedFeatures?.length ? { extractedFeatures } : {}),
  };
}

function stringArray(value: unknown, label: string, maximum: number): string[] {
  if (!Array.isArray(value) || !value.length || value.length > maximum) {
    throw new Error(`${label}必须是 1-${maximum} 项`);
  }
  return value.map((item) => requiredText(item, label));
}

function optionalStringArray(value: unknown, maximum: number): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > maximum) throw new Error(`数组最多 ${maximum} 项`);
  return value.map((item) => requiredText(item, "文本"));
}

function requiredText(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${label}不能为空`);
  return value.trim();
}

function optionalText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function optionalPositiveInteger(value: unknown): number | undefined {
  return Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : undefined;
}

function parseOutputMode(value: unknown): WeixinTemplateOutputMode {
  if (!Object.values(WeixinTemplateOutputMode).includes(value as WeixinTemplateOutputMode)) {
    throw new Error("模板输出模式必须是 prompt_only 或 prompt_with_dsl");
  }
  return value as WeixinTemplateOutputMode;
}

function asObject(value: unknown): Record<string, JsonValue> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, JsonValue>)
    : undefined;
}

function isObjectValue(value: unknown): value is Record<string, JsonValue> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function describeExtractionError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "未知提取错误";
}

function isWeixinUrl(value: string): boolean {
  try {
    return new URL(value).hostname === "mp.weixin.qq.com";
  } catch {
    return false;
  }
}
