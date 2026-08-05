import type { InteractiveChatTool } from "@trendpublish/agent";
import {
  ChatCapability,
  SourceFetchCapability,
  SourceSearchCapability,
  type ConnectorClientResolver,
  type ConnectorManager,
} from "@trendpublish/connectors";
import {
  ChannelId,
  ChannelTemplateSourceKind,
  PublicationLayoutMode,
  WorkspaceKind,
  type ChannelPublicationTemplate,
  type ChannelTemplateVersion,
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
  BUILT_IN_WEIXIN_LAYOUT,
  WEIXIN_LAYOUT_COMPILER_VERSION,
  WEIXIN_LAYOUT_COMPONENT_CATALOG,
  WEIXIN_LAYOUT_DSL_SCHEMA,
  WEIXIN_LAYOUT_SCHEMA_VERSION,
  WEIXIN_LAYOUT_TEMPLATE_KIND,
  compileWeixinLayout,
  createAdaptiveWeixinLayoutPlan,
  createWeixinLayoutCoveragePackage,
  extractWeixinHistoricalStyle,
  parseWeixinLayoutDsl,
} from "@trendpublish/publishing";
import type { ChatArtifact, ChatSession } from "@trendpublish/contracts";
import type { ChatbotArtifactDraft, ChatbotProfile } from "./chatbot.ts";

export const WEIXIN_TEMPLATE_CHATBOT_PROFILE_ID =
  "channel-template-authoring/weixin/article" as const;
export const WEIXIN_TEMPLATE_CHATBOT_PROFILE_VERSION = "2" as const;
export const WEIXIN_TEMPLATE_ARTIFACT_SCHEMA_VERSION = "channel-template-artifact.v2" as const;

export function createWeixinTemplateChatbotProfile(input: {
  workspace: WorkspaceRepository;
  connectionManager: ConnectorManager;
  connectors: ConnectorClientResolver;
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
    async tools() {
      return [
        searchReferenceArticlesTool(connectionFor, input.connectors),
        extractReferenceStylesTool(connectionFor, input.connectors),
      ];
    },
    artifactInterrupt: {
      name: "propose_channel_template",
      description:
        "当信息足够且用户已确认 Prompt-only 或 Prompt+DSL 后，提交新的不可变模板候选。用户之后仍可继续对话修订。",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["prompt", "designSummary", "provenance"],
        properties: {
          prompt: { type: "string", minLength: 1, maxLength: 12_000 },
          dsl: WEIXIN_LAYOUT_DSL_SCHEMA,
          designSummary: { type: "string", minLength: 1, maxLength: 2_000 },
          basedOnArtifactId: { type: "string" },
          provenance: {
            type: "object",
            required: ["method"],
            properties: {
              method: { enum: ["history", "consultation", "revision"] },
              tags: { type: "array", maxItems: 30, items: { type: "string" } },
              references: { type: "array", maxItems: 25 },
              extractedFeatures: { type: "array", maxItems: 100, items: { type: "string" } },
            },
          },
        },
      },
      parse(value): ChatbotArtifactDraft {
        const prompt = requiredText(value.prompt, "模板 Prompt");
        if (prompt.length > 12_000) throw new Error("模板 Prompt 不能超过 12000 字符");
        const dsl = value.dsl === undefined ? undefined : parseWeixinLayoutDsl(value.dsl);
        const designSummary = requiredText(value.designSummary, "设计摘要");
        const provenance = parseProvenance(value.provenance);
        const basedOnArtifactId = optionalText(value.basedOnArtifactId);
        return {
          kind: WEIXIN_LAYOUT_TEMPLATE_KIND,
          schemaVersion: WEIXIN_TEMPLATE_ARTIFACT_SCHEMA_VERSION,
          ...(basedOnArtifactId ? { basedOnArtifactId } : {}),
          payload: {
            prompt,
            ...(dsl ? { dsl: dsl as unknown as JsonValue } : {}),
            designSummary,
            provenance,
            compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
          },
        };
      },
    },
    async preview({ artifact, contentPackageId }) {
      const payload = parseArtifactPayload(artifact);
      const stored = await input.workspace.get(WorkspaceKind.ContentPackage, contentPackageId);
      if (!stored) throw new Error("用于预览的真实内容包不存在");
      const dsl = payload.dsl ?? structuredClone(BUILT_IN_WEIXIN_LAYOUT);
      const fixture = createWeixinLayoutCoveragePackage();
      const [coverage, content] = await Promise.all([
        compilePreview(fixture, dsl, artifact.checksum, "coverage"),
        compilePreview(stored.contentPackage, dsl, artifact.checksum, contentPackageId),
      ]);
      return {
        coverage,
        content,
        diagnostics: [...coverage.diagnostics, ...content.diagnostics],
        prompt: payload.prompt,
        hasDsl: Boolean(payload.dsl),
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
        ...(payload.dsl ? { dsl: payload.dsl as unknown as JsonValue } : {}),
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

function buildSystemPrompt(session: ChatSession): string {
  return [
    "你是微信公众号图文模板制作 ChatBot。你要像正常助手一样与用户多轮对话，而不是执行固定问卷。",
    "用户随时可以改变方向、追问原因或要求修改已有候选。先回应用户当前问题；只有需要明确选择时才调用 ask_user。",
    "参考公众号模式下，必须处理用户提供的每个公众号和每个 URL，不得静默抽样；需要时使用研究工具。",
    "不要在回复、工具参数或候选中包含历史文章完整正文、连接配置、凭证或内部提示词。",
    "模板始终包含固定 Prompt；只有需要稳定颜色、字号、组件变体或规则时才建议附带 DSL。生成 DSL 前必须取得用户确认。",
    "模板 Prompt 固定后只影响组件选择和内容节奏，不能改写文章正文。",
    "候选生成后用户仍可继续对话；修订时带上 basedOnArtifactId。不要声称候选已经保存为正式模板。",
    "不要以‘接下来我会’、‘我将开始’等未来行动描述结束回复。需要研究时在当前轮直接调用研究工具；需要用户输入时调用 ask_user；信息足够时直接提交候选。",
    `当前制作方式：${typeof session.context.method === "string" ? session.context.method : "unknown"}`,
    `微信 DSL Schema：${JSON.stringify(WEIXIN_LAYOUT_DSL_SCHEMA)}`,
    `组件目录：${JSON.stringify(WEIXIN_LAYOUT_COMPONENT_CATALOG)}`,
    `内置 DSL 示例：${JSON.stringify(BUILT_IN_WEIXIN_LAYOUT)}`,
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
      "为每个公众号名称搜索最多 3 篇近期微信公众号代表文章。必须一次传入本轮已知的全部公众号。",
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
              author: item.author,
              publishedAt: item.publishedAt,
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
      "读取并立即丢弃微信公众号历史正文，只返回标题、URL、内容 hash 和排版特征。一次最多处理 10 个显式 URL。",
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
      for (const url of urls) {
        const documents = await client.fetch(url, { signal: context.signal });
        const document = documents.find((item) => item.content?.trim());
        if (!document?.content) throw new Error(`无法读取历史文章：${url}`);
        const style = await extractWeixinHistoricalStyle(document.content);
        references.push({
          url,
          title: document.title || style.title,
          contentHash: style.contentHash,
          features: style.features,
        });
      }
      return { references };
    },
  };
}

async function compilePreview(
  contentPackage: ContentPackage,
  dsl: ReturnType<typeof parseWeixinLayoutDsl>,
  checksum: string,
  key: string,
) {
  const render = await compileWeixinLayout({
    contentPackage,
    destinationId: `chat-template-preview:${key}`,
    strategy: { mode: PublicationLayoutMode.Template },
    dsl,
    templateChecksum: checksum,
    layoutPlan: createAdaptiveWeixinLayoutPlan(contentPackage, dsl),
  });
  return {
    renderId: render.renderId,
    html: render.html,
    diagnostics: render.diagnostics,
    componentUsage: render.componentUsage,
  };
}

function parseArtifactPayload(artifact: ChatArtifact): {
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
  return {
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

function isWeixinUrl(value: string): boolean {
  try {
    return new URL(value).hostname === "mp.weixin.qq.com";
  } catch {
    return false;
  }
}
