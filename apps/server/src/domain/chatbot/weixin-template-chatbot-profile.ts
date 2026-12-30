import type { InteractiveChatTool } from "#agent";
import { ChatCapability, type ConnectorClientResolver, type ConnectorManager } from "#connectors";
import {
  ChannelId,
  ChannelTemplateSourceKind,
  ChatArtifactPreviewStage,
  WorkspaceKind,
  type ChannelPublicationTemplate,
  type ChannelTemplateVersion,
  type JsonObject,
  type JsonValue,
} from "@trendpublish/contracts";
import { createWorkspaceEntity, reviseWorkspaceEntity, type WorkspaceRepository } from "#workspace";
import { fingerprint } from "#runtime";
import {
  WEIXIN_LAYOUT_COMPILER_VERSION,
  WEIXIN_LAYOUT_DSL_SCHEMA,
  WEIXIN_LAYOUT_SCHEMA_VERSION,
  WEIXIN_LAYOUT_TEMPLATE_KIND,
  parseWeixinLayoutDsl,
} from "#publishing";
import type { ObjectStorage } from "#storage";
import type { ChatbotArtifactDraft, ChatbotProfile } from "./chatbot.ts";
import {
  WEIXIN_TEMPLATE_ARTIFACT_SCHEMA_VERSION,
  WeixinTemplateOutputMode,
  optionalPositiveInteger,
  optionalText,
  parseArtifactPayload,
  parseOutputMode,
  parseProvenance,
  requiredText,
} from "./weixin-template-artifact.ts";
import {
  buildSystemPrompt,
  confirmationResult,
  createTemplateAssetTool,
  extractReferenceStylesTool,
  getWeixinLayoutSpecTool,
  inspectCurrentTemplateTool,
  inspectTemplateAssetsTool,
  inspectTemplateCandidateTool,
  searchReferenceArticlesTool,
} from "./weixin-template-chatbot-tools.ts";
import {
  compilePreview,
  resolveProfileImage,
  resolveProfileModel,
} from "./weixin-template-preview.ts";

export const WEIXIN_TEMPLATE_CHATBOT_PROFILE_ID =
  "channel-template-authoring/weixin/article" as const;
export const WEIXIN_TEMPLATE_CHATBOT_PROFILE_VERSION = "3" as const;

export {
  WEIXIN_TEMPLATE_ARTIFACT_SCHEMA_VERSION,
  WeixinTemplateOutputMode,
} from "./weixin-template-artifact.ts";
export { weixinPreviewProgressForTask } from "./weixin-template-preview.ts";

export function createWeixinTemplateChatbotProfile(input: {
  workspace: WorkspaceRepository;
  connectionManager: ConnectorManager;
  connectors: ConnectorClientResolver;
  objectStorage?: ObjectStorage;
  fetcher?: typeof fetch;
}): ChatbotProfile {
  const connectionFor = async (capability: string, priorities: string[]) =>
    (await input.connectionManager.listByCapability(capability, priorities))[0];
  const readiness = async () => {
    const [model, search, fetcher] = await Promise.all([
      connectionFor("chat", ["openai-compatible", "gemini"]),
      connectionFor("source-search", [
        "exa-search",
        "keenable-search",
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
      const connection = await connectionFor("chat", ["openai-compatible", "gemini"]);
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
      // Template versions use the canonical (revision-independent) artifact checksum so
      // resolvePublicationLayout can re-verify integrity; the chat artifact checksum additionally
      // hashes basedOnArtifactId for candidate dedup and is kept separately in artifactChecksum.
      const versionChecksum = await fingerprint({
        profileId: WEIXIN_TEMPLATE_CHATBOT_PROFILE_ID,
        profileVersion: WEIXIN_TEMPLATE_CHATBOT_PROFILE_VERSION,
        kind: artifact.kind,
        schemaVersion: artifact.schemaVersion,
        payload: artifact.payload,
      });
      const version: ChannelTemplateVersion = {
        id: `template-version-${artifact.checksum.slice(0, 24)}`,
        version: (current?.versions.at(-1)?.version ?? 0) + 1,
        schemaVersion: WEIXIN_LAYOUT_SCHEMA_VERSION,
        checksum: versionChecksum,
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
