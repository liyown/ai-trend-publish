import { ReactAgent, type AgentTool, type AgentToolContext } from "#agent";
import type { ChatClient } from "#connectors";
import {
  ArticleSchemaVersion,
  ArticleSourceFormat,
  DiagnosticCode,
  type JsonObject,
  type JsonValue,
  type MasterContent,
} from "@trendpublish/contracts";
import type {
  ArticleInput,
  EditorialBrief,
  EvidenceLocator,
  EvidenceUnit,
  MaterialSnapshot,
  WorkingArticle,
} from "./domain.ts";
import type {
  PreGatheredBriefing,
  ResearchCandidate,
  ResearchFetchOptions,
  ResearchTool,
} from "./extensions.ts";
import { describeUnknown, type TaskContext } from "#runtime";
import { ArticleCompiler } from "./compiler.ts";
import { isBlockingDiagnostic } from "./domain.ts";
import { EvidenceDiagnosticCode } from "./evidence.ts";
import { requiredText, requiredTextArray } from "#shared/validation";

export interface ContentReactAgentResult {
  master: MasterContent;
  brief: EditorialBrief;
  article: WorkingArticle;
}

export interface ContentReactAgentOptions {
  model: ChatClient;
  modelConnectionId: string;
  strategyId: string;
  strategyInstructions: string;
  titleRange?: { minLength: number; maxLength: number };
  tools?: ResearchTool[];
  briefing?: PreGatheredBriefing;
  budget?: { maxTurns?: number };
}

const MATERIAL_PREVIEW_CHARS = 500;
const MATERIAL_READ_DEFAULT_CHARS = 16_000;
const MATERIAL_READ_MAX_CHARS = 32_000;
const LOCATE_NO_MATCH_HINT =
  "不要重复相同的查询；该材料可能不包含这条信息。请改用 read_material_content 核对正文，再把正文中逐字连续的原文作为 evidence.locator.excerpt，或换用其他材料/来源。";
const LOCATE_MISSING_MATERIAL_HINT =
  "locate_material_quotes 只能使用 fetch_url 返回的材料 ID；search_web/browse_feed 返回的 candidateId 必须先 fetch_url 才能引用。";
const LOCATE_REQUEST_INVALID_HINT =
  "请检查该条请求的 key、materialId 和 query 均为非空字符串，然后只重试失败的条目。";

/** One shared ReAct session owns research, evidence selection, and channel-neutral writing. */
export class ContentReactAgent {
  constructor(private readonly options: ContentReactAgentOptions) {}

  async produce(input: ArticleInput, task: TaskContext): Promise<ContentReactAgentResult> {
    const materials = deduplicateMaterials(structuredClone(input.materials ?? []));
    const tools = this.createTools(materials);
    const briefingFromMeta =
      (input.metadata?.preGatheredBriefing as unknown as PreGatheredBriefing | undefined) ??
      this.options.briefing;
    return await new ReactAgent(this.options.model).run({
      system: this.systemPrompt(input),
      user: JSON.stringify({
        requestedTopic: input.requestedTopic,
        requestedAt: input.requestedAt,
        instructions: input.metadata?.instructions,
        keywords: input.metadata?.keywords,
        ...(briefingFromMeta ? { preGatheredBriefing: briefingFromMeta } : {}),
        initialMaterialIds: materials.map((material) => material.id),
      }),
      tools,
      terminal: {
        name: "submit_master_content",
        description: "提交最终共享语义内容。只有内容、证据引用和 Markdown 正文完整后才能调用。",
        inputSchema: masterContentSchema,
        repair: {
          name: "repair_master_content",
          description:
            "修补上一次未通过校验的候选稿。只提交出错字段的替换值；未提交字段保持不变。可修补 evidence（按 ID 与字段合并，新 ID 会追加，同类型 locator 按字段合并）、removeEvidenceIds（删除无效证据）以及 bodyMarkdown、title、digest、topic、angle、synopsis、thesis、outline 和 claims。",
          inputSchema: masterContentRepairSchema,
          apply: applyMasterContentRepair,
        },
        parse: async (value) => {
          const result = parseMasterContent(value, input, materials, this.options);
          const inspection = await new ArticleCompiler().inspect({
            article: result.article,
            evidence: result.brief.evidence,
            materials: result.brief.materials,
            identity: input.identity,
          });
          const failures = inspection.diagnostics.filter(
            (diagnostic) =>
              isBlockingDiagnostic(diagnostic) ||
              diagnostic.code === DiagnosticCode.EvidenceReferenceMissing ||
              (result.brief.materials.length > 0 &&
                diagnostic.code === EvidenceDiagnosticCode.CitationMissing),
          );
          if (failures.length) {
            throw new Error(
              failures
                .map((diagnostic) =>
                  diagnostic.code === EvidenceDiagnosticCode.CitationMissing
                    ? "正文必须至少引用一条有效证据，请在对应陈述后添加 [来源](evidence://证据ID)"
                    : diagnostic.message,
                )
                .join("；"),
            );
          }
          return result;
        },
      },
      task,
      budget: this.options.budget,
    });
  }

  private createTools(materials: MaterialSnapshot[]): AgentTool[] {
    // 搜索/榜单返回的是 URL 候选而非冻结素材；记录候选 ID 以便在模型误用时给出可执行的纠正提示。
    const candidateById = new Map<string, { url: string; title?: string }>();
    const missingMaterialError = (materialId: string) =>
      new Error(missingMaterialMessage(materialId, materials, candidateById));
    const tools: AgentTool[] = [
      {
        name: "locate_material_quotes",
        version: "1",
        description:
          "批量定位冻结素材中的逐字原文。提交文本证据前调用一次，并把返回的 source、start、end 原样放入对应 evidence locator；不要重新抄写 excerpt。某条未找到时会在该条返回 error 和 hint，不影响其他条目；不要用相同查询反复重试，可改用 read_material_content 后使用正文中逐字连续的 excerpt，或换其他材料。materialId 必须是 fetch_url 返回的素材 ID，不能使用 search_web / browse_feed 的 candidateId。",
        inputSchema: {
          type: "object",
          additionalProperties: false,
          required: ["requests"],
          properties: {
            requests: {
              type: "array",
              minItems: 1,
              maxItems: 20,
              items: {
                type: "object",
                additionalProperties: false,
                required: ["key", "materialId", "query"],
                properties: {
                  key: { type: "string", minLength: 1 },
                  materialId: { type: "string", minLength: 1 },
                  query: { type: "string", minLength: 1 },
                },
              },
            },
          },
        },
        execute: async (value) => {
          const requests = requiredArray(value.requests, "证据定位请求");
          return {
            results: requests.map((item, index): JsonValue => {
              try {
                const request = jsonObject(item, `证据定位请求 ${index + 1}`);
                const key = requiredText(request.key, `证据定位请求 ${index + 1}标识`);
                const materialId = requiredText(
                  request.materialId,
                  `证据定位请求 ${index + 1}材料`,
                );
                const query = requiredText(request.query, `证据定位请求 ${index + 1}查询`);
                const material = materials.find((candidate) => candidate.id === materialId);
                if (!material) {
                  return {
                    key,
                    materialId,
                    candidates: [],
                    error: missingMaterialMessage(materialId, materials, candidateById),
                    hint: LOCATE_MISSING_MATERIAL_HINT,
                  };
                }
                const candidates = locateQuoteCandidates(material, query);
                if (!candidates.length) {
                  return {
                    key,
                    materialId,
                    candidates: [],
                    error: `材料 ${materialId} 中没有找到与查询足够相关的原文`,
                    hint: LOCATE_NO_MATCH_HINT,
                  };
                }
                return { key, materialId, candidates };
              } catch (error) {
                return {
                  key: `request-${index + 1}`,
                  candidates: [],
                  error: describeUnknown(error),
                  hint: LOCATE_REQUEST_INVALID_HINT,
                };
              }
            }),
          };
        },
        failureOf: (value) => {
          if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
          const results = (value as JsonObject).results;
          if (!Array.isArray(results) || !results.length) return undefined;
          const failed = results.filter(
            (item): item is JsonObject =>
              Boolean(item) &&
              typeof item === "object" &&
              !Array.isArray(item) &&
              typeof (item as JsonObject).error === "string",
          );
          if (failed.length !== results.length) return undefined;
          const first = failed[0]!;
          const message =
            typeof first.error === "string" ? first.error : "证据定位请求全部未找到匹配原文";
          return {
            message:
              failed.length > 1
                ? `${failed.length} 条证据定位请求均未找到匹配原文（例如：${message}）`
                : message,
            hint: typeof first.hint === "string" ? first.hint : LOCATE_NO_MATCH_HINT,
          };
        },
      },
      {
        name: "read_material_content",
        version: "1",
        description:
          "按材料 ID 分段阅读冻结素材正文或转录，用于深入理解上下文。默认每次返回前 16000 字，超出时可传 offset 续读；默认读取 content，content 为空时自动改用 transcript，也可通过 source 指定读取 content 或 transcript。证据定位优先使用 locate_material_quotes；若某条查询未找到匹配，可直接使用本工具返回正文中的逐字连续原文作为 locator.excerpt（系统会校验与原文完全一致）。materialId 必须是 fetch_url 返回的素材 ID，不能使用 search_web / browse_feed 的 candidateId。",
        inputSchema: {
          type: "object",
          additionalProperties: false,
          required: ["materialId"],
          properties: {
            materialId: { type: "string", minLength: 1 },
            source: {
              type: "string",
              enum: ["content", "transcript"],
              description:
                "选择要读取的文本来源；默认 content（为空时自动改用可用的 transcript）。",
            },
            offset: { type: "integer", minimum: 0 },
            maxChars: { type: "integer", minimum: 500, maximum: MATERIAL_READ_MAX_CHARS },
          },
        },
        execute: async (value) => {
          const materialId = requiredText(value.materialId, "材料 ID");
          const material = materials.find((item) => item.id === materialId);
          if (!material) throw missingMaterialError(materialId);
          const source = value.source;
          if (source !== undefined && source !== "content" && source !== "transcript") {
            throw new Error("读取文本来源 source 必须是 content 或 transcript");
          }
          const offset =
            value.offset === undefined ? 0 : requiredInteger(value.offset, "读取偏移量");
          const maxChars =
            value.maxChars === undefined
              ? MATERIAL_READ_DEFAULT_CHARS
              : Math.min(
                  MATERIAL_READ_MAX_CHARS,
                  Math.max(500, requiredInteger(value.maxChars, "读取字符上限")),
                );
          return materialWindowForAgent(material, offset, maxChars, source);
        },
      },
    ];
    if (materials.length) {
      tools.push({
        name: "read_workspace_materials",
        version: "1",
        description:
          "列出内容方案授权的知识库材料摘要；需阅读长文细节时调用 read_material_content。",
        inputSchema: {
          type: "object",
          additionalProperties: false,
          properties: { query: { type: "string" } },
        },
        execute: async (value) => {
          const query = typeof value.query === "string" ? value.query.trim().toLowerCase() : "";
          return materials
            .filter((material) =>
              query
                ? `${material.title}\n${material.content ?? ""}\n${material.transcript ?? ""}`
                    .toLowerCase()
                    .includes(query)
                : true,
            )
            .slice(0, 20)
            .map(materialSummaryForAgent) as JsonValue;
        },
      });
    }
    const toolCounts = { search: 0, feed: 0, fetch: 0 };
    for (const researchTool of this.options.tools ?? []) {
      if (researchTool.capability === "search") {
        toolCounts.search += 1;
        const name = toolCounts.search === 1 ? "search_web" : `search_web_${toolCounts.search}`;
        tools.push({
          name,
          version: researchTool.version,
          description:
            "智能联网搜索新闻、来源和证据候选 URL（自动按语言路由最优搜索引擎并降级兜底；支持 timeRange 时间窗口与 includeDomains/excludeDomains 域名过滤）。返回条目的 candidateId 只是搜索候选标识，不是已冻结素材，不能用于 read_material_content 或 locate_material_quotes；搜索摘要不能直接作为证据，必须对选中的 url 调用 fetch_url 抓取后才能引用。已报道条目会标注 alreadyCovered: true。",
          inputSchema: {
            type: "object",
            additionalProperties: false,
            required: ["query"],
            properties: {
              query: { type: "string", minLength: 1 },
              timeRange: {
                type: "string",
                enum: ["24h", "72h", "7d", "30d", "all"],
              },
              includeDomains: {
                type: "array",
                items: { type: "string", minLength: 1 },
              },
              excludeDomains: {
                type: "array",
                items: { type: "string", minLength: 1 },
              },
              limit: { type: "integer", minimum: 1, maximum: 30 },
            },
          },
          execute: async (value, context) =>
            candidateObservation(
              await researchTool.search(requiredText(value.query, "搜索词"), operation(context), {
                ...(typeof value.timeRange === "string"
                  ? { timeRange: value.timeRange as "24h" | "72h" | "7d" | "30d" | "all" }
                  : {}),
                ...(Array.isArray(value.includeDomains)
                  ? {
                      includeDomains: value.includeDomains.filter(
                        (item): item is string => typeof item === "string",
                      ),
                    }
                  : {}),
                ...(Array.isArray(value.excludeDomains)
                  ? {
                      excludeDomains: value.excludeDomains.filter(
                        (item): item is string => typeof item === "string",
                      ),
                    }
                  : {}),
                ...(typeof value.limit === "number" ? { limit: value.limit } : {}),
              }),
            ),
          observe: (value) => rememberCandidateCandidates(value, candidateById),
        });
      } else if (researchTool.capability === "feed") {
        toolCounts.feed += 1;
        const name = toolCounts.feed === 1 ? "browse_feed" : `browse_feed_${toolCounts.feed}`;
        tools.push({
          name,
          version: researchTool.version,
          description:
            "按需拉取最新榜单或 RSS/RSSHub 候选清单（自动路由到对应内置或自建引擎，带热度分与 alreadyCovered 去重标记）。返回条目的 candidateId 只是榜单候选标识，不是已冻结素材，必须对选中的 url 调用 fetch_url 精读原文核验后才能作为素材引用。",
          inputSchema: {
            type: "object",
            additionalProperties: false,
            required: ["feedType"],
            properties: {
              feedType: {
                type: "string",
                enum: [
                  "rss",
                  "rsshub",
                  "github-trending",
                  "hf-papers",
                  "hn-top",
                  "reddit",
                  "producthunt",
                  "cn-hotlist",
                ],
              },
              target: { type: "string" },
              limit: { type: "integer", minimum: 1, maximum: 50 },
              timeRange: {
                type: "string",
                enum: ["24h", "72h", "7d", "30d", "all"],
              },
            },
          },
          execute: async (value, context) =>
            candidateObservation(
              await researchTool.list(
                {
                  feedType: requiredText(value.feedType, "订阅源类型") as
                    | "rss"
                    | "rsshub"
                    | "github-trending"
                    | "hf-papers"
                    | "hn-top"
                    | "reddit"
                    | "producthunt"
                    | "cn-hotlist",
                  target: typeof value.target === "string" ? value.target : "",
                  ...(typeof value.limit === "number" ? { limit: value.limit } : {}),
                  ...(typeof value.timeRange === "string"
                    ? { timeRange: value.timeRange as "24h" | "72h" | "7d" | "30d" | "all" }
                    : {}),
                },
                operation(context),
              ),
            ),
          observe: (value) => rememberCandidateCandidates(value, candidateById),
        });
      } else {
        toolCounts.fetch += 1;
        const name = toolCounts.fetch === 1 ? "fetch_url" : `fetch_url_${toolCounts.fetch}`;
        tools.push({
          name,
          version: researchTool.version,
          description:
            "智能抓取任意 URL 正文并冻结素材（自动识别并路由普通网页、PDF 论文、YouTube/B站字幕、播客音频及需登录的微信/知乎/小红书页面，并自动降级兜底）。返回材料 ID、contentLength 与 preview；是否属于有效正文由你根据 preview 自行判断：若明显只有导航、登录/验证提示、反爬占位或与目标无关，不要引用该材料，可换 URL/来源，或用 useBuiltIn:true 跳过第三方抓取连接改用内置抓取器重试，或用 useExtension:true 走浏览器扩展。细读全文请调 read_material_content，定位证据请调 locate_material_quotes。",
          inputSchema: {
            type: "object",
            additionalProperties: false,
            required: ["url"],
            properties: {
              url: { type: "string", minLength: 1 },
              useExtension: { type: "boolean" },
              useBuiltIn: {
                type: "boolean",
                description:
                  "跳过已配置的第三方抓取连接，改用内置抓取器重试；当返回内容明显是导航/空白/反爬占位时由你决定是否使用。",
              },
            },
          },
          execute: async (value, context) => {
            const fetchOptions: ResearchFetchOptions = {
              ...(typeof value.useExtension === "boolean"
                ? { useExtension: value.useExtension }
                : {}),
              ...(typeof value.useBuiltIn === "boolean" ? { useBuiltIn: value.useBuiltIn } : {}),
            };
            const fetched = await researchTool.fetch(
              requiredText(value.url, "来源 URL"),
              operation(context),
              Object.keys(fetchOptions).length ? fetchOptions : undefined,
            );
            return fetched as unknown as JsonValue;
          },
          observe: (value) => {
            const rehydrated = parseMaterialSnapshots(value);
            materials.splice(
              0,
              materials.length,
              ...deduplicateMaterials([...materials, ...rehydrated]),
            );
          },
          observation: (value) =>
            parseMaterialSnapshots(value).map(materialSummaryForAgent) as JsonValue,
        });
      }
    }
    return tools;
  }

  private systemPrompt(input: ArticleInput): string {
    const titleRangeLine = this.options.titleRange
      ? `标题建议长度：${this.options.titleRange.minLength}-${this.options.titleRange.maxLength} 字。`
      : undefined;
    const requestedTopic = input.requestedTopic?.trim();
    const exposedTools = this.options.tools ?? [];
    const hasSearch = exposedTools.some((tool) => tool.capability === "search");
    const hasFeed = exposedTools.some((tool) => tool.capability === "feed");
    const hasFetch = exposedTools.some((tool) => tool.capability === "fetch");
    const topicToolInstruction =
      hasSearch && hasFetch
        ? "若现有材料与该主题无关，必须围绕该主题调用 search_web 并用 fetch_url 抓取原文补充材料，而不是更换主题。"
        : hasSearch
          ? "若现有材料与该主题无关，必须围绕该主题调用 search_web 检索补充材料（搜索摘要不能直接作为证据），而不是更换主题。"
          : hasFetch
            ? "若现有材料与该主题无关，必须围绕该主题调用 fetch_url 抓取原文补充材料，而不是更换主题。"
            : "若现有材料与该主题无关，应仅基于现有材料谨慎写作并明确说明信息不足，不得更换主题，也不得虚构事实。";
    const briefingActions = [
      hasFetch ? "直接调用 fetch_url 精读原文核验" : undefined,
      hasSearch ? "必要时调用 search_web 补充背景或反例" : undefined,
    ].filter((value): value is string => Boolean(value));
    const discoveryTools = [
      hasSearch ? "search_web" : undefined,
      hasFeed ? "browse_feed" : undefined,
    ].filter((value): value is string => Boolean(value));
    return [
      "你是内容生产 ReAct Agent。自主决定研究、抓取、证据核验与写作的顺序，写稿中若发现缺少事实或反例可随时补搜，不遵循固定流水线。",
      ...(requestedTopic
        ? [
            `本次用户明确指定了主题（最高优先级，必须严格遵守）：${requestedTopic}。文章的选题、标题、摘要、正文、论点和证据都必须围绕该主题展开；禁止改写成 preGatheredBriefing、搜索候选或绑定数据源中的其他热点。${topicToolInstruction}`,
          ]
        : []),
      "搜索摘要不能作为证据；具体外部事实必须引用抓取材料中的可定位证据。没有证据时可以写分析框架和行动建议，但不得虚构事实。",
      requestedTopic
        ? "输入中已提供 preGatheredBriefing（系统已完成数据源并发预采集与聚类）时，freshSignals 仅作为可能与指定主题相关的参考；与指定主题无关的信号一律忽略，不得据此选题。"
        : `若输入中已提供 preGatheredBriefing（系统已完成所有数据源并发预采集、跨源聚类与去重），优先从 freshSignals 中挑选高优先级、多源共振（resonanceCount > 1）的新鲜选题${briefingActions.length ? `，${briefingActions.join("，")}` : ""}。`,
      "preGatheredBriefing.recentArticles 列出了近 7 天该身份/方案已发布文章；除非有实质新进展，请勿重复写相同题材。",
      "写作风格铁律：保持自然、克制、具体的人类编辑表达；禁止机械总分总套话、刻意升华和空洞过渡词（如“总而言之”“综上所述”“值得注意的是”“不仅如此”“毫无疑问”）。",
      "不要输出隐藏推理。通过工具获取 observation，完成后调用 submit_master_content。",
      "submit_master_content 中 claims、evidence、outline 必须是数组。每条 claim 必须有非空且唯一的 id、statement 和 evidenceIds。",
      "每条 evidence 必须有非空且唯一的 id、statement、materialId 和 locator；materialId 必须原样使用 fetch_url 返回的材料 ID，禁止留空或自行编造。",
      ...(discoveryTools.length
        ? [
            `${discoveryTools.join(" / ")} 返回的 candidateId 只是候选标识，不是材料 ID，不能传给 read_material_content 或 locate_material_quotes；必须先用${hasFetch ? " fetch_url " : "抓取工具"}抓取对应 url，再用抓取返回的材料 ID 读取和引用。`,
          ]
        : []),
      ...(hasFetch
        ? [
            "fetch_url 返回的材料包含 contentLength、preview 和 truncated。请根据内容自行判断抓取质量：若 preview 明显只有导航、登录/验证提示、反爬占位或与目标无关，不要把该材料当作证据；可改用 useBuiltIn:true 跳过第三方抓取连接重试、useExtension:true 走浏览器扩展、换其它候选 URL，或重新搜索。",
          ]
        : []),
      '正文引用格式必须是 [来源](evidence://证据ID)，其中证据 ID 必须与 evidence 数组中的 id 完全一致。提交文本证据前，优先把所有 evidence 的 materialId 和待核验陈述批量传给 locate_material_quotes；locator 使用返回的 {type:"text",source,start,end}，不要抄写 excerpt。若 locate_material_quotes 对某条返回未找到，不要重复相同查询：改用 read_material_content 核对正文后，把正文中逐字连续的原文作为 locator.excerpt，或改用其他材料/来源。',
      "正文使用纯 Markdown / annotated Markdown，禁止包含原始 HTML 标签（如 <br>、<div>）、远程图片（![...](https://...)）或 asset-request 资源引用；配图会由发布层按渠道布局另行处理。",
      "首次完整提交失败后，候选稿会被保留，之后只能调用 repair_master_content 修补失败字段（未提交的字段保持不变）：证据定位或摘录失败时先用 locate_material_quotes 批量定位，未找到的条目不要重复相同查询，可改用 read_material_content 后直接引用正文逐字摘录，再只提交修正后的 evidence（新证据 ID 会追加；无法修正的证据可用 removeEvidenceIds 删除）；正文引用缺失/错误或原始 HTML 时只提交修正后的 bodyMarkdown；标题、摘要、结构、论点等字段有误时直接提交对应字段（claims 需提交完整数组）。不要丢弃已通过的其他字段，也不要再次完整提交。",
      `策略：${this.options.strategyInstructions}`,
      ...(titleRangeLine ? [titleRangeLine] : []),
      `内容身份：${JSON.stringify(input.identity)}`,
    ].join("\n");
  }
}

const masterContentSchema: JsonObject = {
  type: "object",
  additionalProperties: false,
  required: [
    "topic",
    "angle",
    "synopsis",
    "thesis",
    "outline",
    "title",
    "digest",
    "bodyMarkdown",
    "claims",
    "evidence",
  ],
  properties: {
    topic: { type: "string", minLength: 1 },
    angle: { type: "string", minLength: 1 },
    synopsis: { type: "string", minLength: 1 },
    thesis: { type: "string", minLength: 1 },
    outline: {
      type: "array",
      minItems: 1,
      items: { type: "string", minLength: 1 },
      description: "非空文章结构列表。",
    },
    title: { type: "string", minLength: 1 },
    digest: { type: "string", minLength: 1 },
    bodyMarkdown: { type: "string", minLength: 1 },
    claims: {
      type: "array",
      minItems: 1,
      description: "核心论点。evidenceIds 只能引用 evidence 数组中的非空 ID。",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "statement", "evidenceIds"],
        properties: {
          id: { type: "string", minLength: 1, description: "唯一论点 ID，例如 claim-1。" },
          statement: { type: "string", minLength: 1 },
          evidenceIds: {
            type: "array",
            uniqueItems: true,
            items: { type: "string", minLength: 1 },
          },
        },
      },
    },
    evidence: {
      type: "array",
      description: "可定位证据。没有外部事实时可以为空数组；任何字段都不能使用空字符串。",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "statement", "materialId", "locator"],
        properties: {
          id: { type: "string", minLength: 1, description: "唯一证据 ID，例如 evidence-1。" },
          statement: { type: "string", minLength: 1, description: "该证据直接支持的陈述。" },
          materialId: {
            type: "string",
            minLength: 1,
            description: "抓取工具返回的材料 ID，必须原样使用。",
          },
          locator: {
            type: "object",
            additionalProperties: false,
            required: ["type"],
            properties: {
              type: { type: "string", enum: ["text", "time-range", "page"] },
              source: { type: "string", enum: ["content", "transcript"] },
              start: { type: "integer", minimum: 0 },
              end: { type: "integer", minimum: 1 },
              excerpt: { type: "string", minLength: 1 },
              startMs: { type: "number", minimum: 0 },
              endMs: { type: "number", minimum: 0 },
              transcript: { type: "string" },
              page: { type: "integer", minimum: 1 },
            },
          },
        },
      },
    },
  },
};

const masterContentRepairSchema: JsonObject = {
  type: "object",
  additionalProperties: false,
  description:
    "修补上一次未通过校验的候选稿。只提交需要修正的字段；未提交字段保持不变。evidence 按 ID 增量合并（同类型 locator 按字段深合并），新 ID 会追加到候选稿；removeEvidenceIds 用于删除无法修正的无效证据。",
  properties: {
    topic: { type: "string", minLength: 1 },
    angle: { type: "string", minLength: 1 },
    synopsis: { type: "string", minLength: 1 },
    thesis: { type: "string", minLength: 1 },
    outline: {
      type: "array",
      minItems: 1,
      items: { type: "string", minLength: 1 },
      description: "非空文章结构列表。",
    },
    title: { type: "string", minLength: 1 },
    digest: { type: "string", minLength: 1 },
    bodyMarkdown: {
      type: "string",
      minLength: 1,
      description: "仅当需要替换正文（引用缺失/错误、原始 HTML 等）时提交完整修正后的正文。",
    },
    claims: {
      type: "array",
      minItems: 1,
      description: "核心论点完整数组；仅当论点为失败字段时提交。",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "statement", "evidenceIds"],
        properties: {
          id: { type: "string", minLength: 1 },
          statement: { type: "string", minLength: 1 },
          evidenceIds: {
            type: "array",
            uniqueItems: true,
            items: { type: "string", minLength: 1 },
          },
        },
      },
    },
    evidence: {
      type: "array",
      minItems: 1,
      description:
        "只包含需要修补或新增的证据；已有 ID 按字段合并（同类型 locator 按字段深合并），新 ID 会追加；未列出的证据保持不变。",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id"],
        properties: {
          id: { type: "string", minLength: 1 },
          statement: { type: "string", minLength: 1 },
          materialId: { type: "string", minLength: 1 },
          locator: {
            type: "object",
            additionalProperties: false,
            required: ["type"],
            properties: {
              type: { type: "string", enum: ["text", "time-range", "page"] },
              source: { type: "string", enum: ["content", "transcript"] },
              start: { type: "integer", minimum: 0 },
              end: { type: "integer", minimum: 1 },
              excerpt: { type: "string", minLength: 1 },
              startMs: { type: "number", minimum: 0 },
              endMs: { type: "number", minimum: 0 },
              transcript: { type: "string" },
              page: { type: "integer", minimum: 1 },
            },
          },
        },
      },
    },
    removeEvidenceIds: {
      type: "array",
      uniqueItems: true,
      items: { type: "string", minLength: 1 },
      description:
        "需要从候选稿中删除的证据 ID 列表（用于无法修正的无效证据）；删除后请确保正文引用和 claims 不再引用这些证据。",
    },
  },
};

const REPAIR_TEXT_FIELDS: Array<{ key: string; label: string }> = [
  { key: "topic", label: "主题" },
  { key: "angle", label: "角度" },
  { key: "synopsis", label: "内容概要" },
  { key: "thesis", label: "核心论点" },
  { key: "title", label: "标题" },
  { key: "digest", label: "摘要" },
  { key: "bodyMarkdown", label: "正文" },
];

function applyMasterContentRepair(candidate: JsonObject, patch: JsonObject): JsonObject {
  const presentTextFields = REPAIR_TEXT_FIELDS.filter(({ key }) => patch[key] !== undefined);
  const hasEvidence = patch.evidence !== undefined;
  const hasClaims = patch.claims !== undefined;
  const hasOutline = patch.outline !== undefined;
  const hasRemoveEvidenceIds = patch.removeEvidenceIds !== undefined;
  if (
    !presentTextFields.length &&
    !hasEvidence &&
    !hasClaims &&
    !hasOutline &&
    !hasRemoveEvidenceIds
  ) {
    throw new Error(
      "结构化内容修补至少需要提交一个失败字段（例如 evidence、removeEvidenceIds、bodyMarkdown、title、digest、claims 或 outline）",
    );
  }
  const next = structuredClone(candidate);
  for (const { key, label } of presentTextFields) {
    next[key] = requiredText(patch[key], label);
  }
  if (hasOutline) next.outline = requiredNonEmptyTextArray(patch.outline, "文章结构");
  if (hasClaims) next.claims = structuredClone(requiredArray(patch.claims, "论点"));
  if (hasEvidence || hasRemoveEvidenceIds) {
    const removeIds = new Set(
      hasRemoveEvidenceIds ? requiredTextArray(patch.removeEvidenceIds, "删除证据 ID") : [],
    );
    let evidence = requiredArray(candidate.evidence, "候选稿证据")
      .map((item, index) => structuredClone(jsonObject(item, `候选稿证据 ${index + 1}`)))
      .filter((item) => !(typeof item.id === "string" && removeIds.has(item.id)));
    if (hasEvidence) {
      for (const [index, item] of array(patch.evidence).entries()) {
        const repair = jsonObject(item, `证据修补 ${index + 1}`);
        const id = requiredText(repair.id, `证据修补 ${index + 1} ID`);
        const target = evidence.findIndex((current) => current.id === id);
        if (target < 0) {
          // New evidence IDs are appended so missing evidence can be added during repair.
          evidence.push(structuredClone(repair));
          continue;
        }
        const current = evidence[target]!;
        evidence[target] = {
          ...current,
          ...(repair.statement !== undefined
            ? { statement: requiredText(repair.statement, `证据 ${id}陈述`) }
            : {}),
          ...(repair.materialId !== undefined
            ? { materialId: requiredText(repair.materialId, `证据 ${id}材料`) }
            : {}),
          ...(repair.locator !== undefined
            ? {
                locator: mergeRepairLocator(
                  current.locator,
                  jsonObject(repair.locator, `证据 ${id}定位`),
                ),
              }
            : {}),
        };
      }
    }
    next.evidence = evidence;
  }
  return next;
}

/** Deep-merges same-type locator fields so partial patches keep source/start/end. */
function mergeRepairLocator(existing: JsonValue | undefined, patch: JsonObject): JsonObject {
  if (!existing || typeof existing !== "object" || Array.isArray(existing)) {
    return structuredClone(patch);
  }
  const previous = existing as JsonObject;
  const next = structuredClone(patch);
  if (next.type === undefined) next.type = previous.type;
  else if (previous.type !== next.type) return next;
  const merged: JsonObject = { ...structuredClone(previous), ...next };
  if (next.type === "text") {
    const patchHasRange =
      next.source !== undefined || next.start !== undefined || next.end !== undefined;
    const patchHasExcerpt = next.excerpt !== undefined;
    if (patchHasExcerpt && !patchHasRange) {
      delete merged.source;
      delete merged.start;
      delete merged.end;
    } else if (patchHasRange && !patchHasExcerpt) {
      delete merged.excerpt;
    }
  }
  return merged;
}

function parseMasterContent(
  value: JsonObject,
  input: ArticleInput,
  materials: MaterialSnapshot[],
  options: ContentReactAgentOptions,
): ContentReactAgentResult {
  const materialById = new Map(materials.map((material) => [material.id, material]));
  const evidence = requiredArray(value.evidence, "证据").map((item, index) =>
    parseEvidence(item, index, materialById),
  );
  assertUniqueIds(evidence, "证据");
  const materialIds = new Set(materials.map((material) => material.id));
  for (const item of evidence) {
    if (!materialIds.has(item.materialId)) {
      throw new Error(`证据 ${item.id} 引用了 Agent 未抓取的材料 ${item.materialId}`);
    }
  }
  const title = requiredText(value.title, "标题");
  const digest = requiredText(value.digest, "摘要");
  const bodyMarkdown = requiredText(value.bodyMarkdown, "正文");
  const topic = requiredText(value.topic, "主题");
  const angle = requiredText(value.angle, "角度");
  const synopsis = requiredText(value.synopsis, "内容概要");
  const claims = requiredArray(value.claims, "论点").map((claim, index) => {
    const object = jsonObject(claim, `论点 ${index + 1}`);
    return {
      id: requiredText(object.id, `论点 ${index + 1} ID`),
      statement: requiredText(object.statement, `论点 ${index + 1}`),
      evidenceIds: requiredTextArray(object.evidenceIds, `论点 ${index + 1}证据 ID`),
    };
  });
  if (!claims.length) throw new Error("论点不能为空");
  assertUniqueIds(claims, "论点");
  const evidenceIds = new Set(evidence.map((item) => item.id));
  for (const claim of claims) {
    for (const evidenceId of claim.evidenceIds) {
      if (!evidenceIds.has(evidenceId)) {
        throw new Error(`论点 ${claim.id} 引用了不存在的证据 ${evidenceId}`);
      }
    }
  }
  const article: WorkingArticle = {
    source: { format: ArticleSourceFormat.Markdown, title, digest, bodyMarkdown },
    assetRequests: [],
  };
  return {
    master: {
      schemaVersion: ArticleSchemaVersion.MasterContent,
      topic,
      angle,
      synopsis,
      narrativeMarkdown: bodyMarkdown,
      claims,
      requestedModalities: [],
      agent: {
        strategyId: options.strategyId,
        modelConnectionId: options.modelConnectionId,
        maxTurns: options.budget?.maxTurns ?? 24,
      },
    },
    brief: {
      topic,
      angle,
      rationale: synopsis,
      thesis: requiredText(value.thesis, "核心论点"),
      outline: requiredNonEmptyTextArray(value.outline, "文章结构"),
      materials: structuredClone(materials),
      evidence,
      gaps: [],
    },
    article,
  };
}

function parseEvidence(
  value: JsonValue,
  index: number,
  materialById: Map<string, MaterialSnapshot>,
): EvidenceUnit {
  const object = jsonObject(value, `证据 ${index + 1}`);
  const materialId = requiredText(object.materialId, `证据 ${index + 1}材料`);
  return {
    id: requiredText(object.id, `证据 ${index + 1} ID`),
    statement: requiredText(object.statement, `证据 ${index + 1}陈述`),
    materialId,
    locator: parseLocator(
      jsonObject(object.locator, `证据 ${index + 1}定位`),
      materialById.get(materialId),
    ),
  };
}

function parseLocator(value: JsonObject, material?: MaterialSnapshot): EvidenceLocator {
  if (value.type === "text") {
    if (value.start !== undefined || value.end !== undefined || value.source !== undefined) {
      const source = value.source;
      if (source !== "content" && source !== "transcript") {
        throw new Error("文本证据位置 source 必须是 content 或 transcript");
      }
      const start = requiredInteger(value.start, "文本证据起点");
      const end = requiredInteger(value.end, "文本证据终点");
      const text = material?.[source];
      if (typeof text !== "string") throw new Error(`素材没有可用的 ${source} 文本`);
      if (start < 0 || end <= start || end > text.length) {
        throw new Error(`文本证据位置超出素材范围：${start}-${end}`);
      }
      return { type: "text", excerpt: text.slice(start, end) };
    }
    return { type: "text", excerpt: requiredText(value.excerpt, "证据摘录") };
  }
  if (value.type === "time-range") {
    const startMs = requiredNumber(value.startMs, "时间起点");
    return {
      type: "time-range",
      startMs,
      ...(typeof value.endMs === "number" ? { endMs: value.endMs } : {}),
      ...(typeof value.transcript === "string" ? { transcript: value.transcript } : {}),
    };
  }
  if (value.type === "page") {
    return {
      type: "page",
      page: requiredNumber(value.page, "页码"),
      ...(typeof value.excerpt === "string" ? { excerpt: value.excerpt } : {}),
    };
  }
  throw new Error("证据 locator.type 必须是 text、time-range 或 page");
}

function operation(context: AgentToolContext) {
  return { task: context.task, signal: context.signal, now: () => new Date() };
}

function candidateObservation(candidates: ResearchCandidate[]): JsonValue {
  return candidates.map((candidate) => ({
    candidateId: candidate.id,
    title: candidate.title,
    url: candidate.url,
    snippet: candidate.snippet ?? null,
    publishedAt: candidate.publishedAt ?? null,
    author: candidate.author ?? null,
    score: candidate.score ?? null,
    sourceName: candidate.sourceName ?? null,
    alreadyCovered: candidate.alreadyCovered ?? false,
  }));
}

function rememberCandidateCandidates(
  value: JsonValue,
  candidates: Map<string, { url: string; title?: string }>,
): void {
  if (!Array.isArray(value)) return;
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, JsonValue>;
    const id =
      typeof record.candidateId === "string"
        ? record.candidateId
        : typeof record.id === "string"
          ? record.id
          : undefined;
    const url = typeof record.url === "string" ? record.url : undefined;
    if (!id || !url) continue;
    candidates.set(id, {
      url,
      ...(typeof record.title === "string" && record.title ? { title: record.title } : {}),
    });
  }
}

function missingMaterialMessage(
  materialId: string,
  materials: MaterialSnapshot[],
  candidates: Map<string, { url: string; title?: string }>,
): string {
  const candidate = candidates.get(materialId);
  if (candidate) {
    return `材料不存在：${materialId}。该 ID 是搜索/榜单候选 ID，尚未抓取为素材；请先调用 fetch_url 抓取 ${candidate.url}，再用返回的素材 ID 读取或定位证据。`;
  }
  const available = materials.map((material) => material.id);
  const availableHint = available.length
    ? `当前可用素材 ID：${available.slice(0, 8).join("、")}${available.length > 8 ? ` 等共 ${available.length} 个` : ""}。`
    : "当前还没有已抓取的素材。";
  return `材料不存在：${materialId}。${availableHint}请原样使用 fetch_url 返回的素材 ID，不要编造 ID 或复用搜索结果 ID。`;
}

function materialSummaryForAgent(material: MaterialSnapshot): JsonObject {
  const fullText = firstNonEmptyText(material.content, material.transcript);
  const truncated = fullText.length > MATERIAL_PREVIEW_CHARS;
  return {
    id: material.id,
    mediaType: material.mediaType,
    title: material.title,
    sourceUrl: material.sourceUrl ?? null,
    publishedAt: material.publishedAt ?? null,
    sourceName: material.sourceName ?? null,
    contentLength: material.content?.length ?? 0,
    transcriptLength: material.transcript?.length ?? 0,
    preview: truncated ? `${fullText.slice(0, MATERIAL_PREVIEW_CHARS)}…` : fullText,
    truncated,
  };
}

function materialWindowForAgent(
  material: MaterialSnapshot,
  offset: number,
  maxChars: number,
  requestedSource?: "content" | "transcript",
): JsonObject {
  const content = typeof material.content === "string" ? material.content : "";
  const transcript = typeof material.transcript === "string" ? material.transcript : "";
  const source: "content" | "transcript" = (() => {
    if (requestedSource === "content") {
      if (!content.trim()) {
        throw new Error(
          `素材 ${material.id} 没有可用的 content 文本${transcript.trim() ? '；可改用 source:"transcript"' : ""}`,
        );
      }
      return "content";
    }
    if (requestedSource === "transcript") {
      if (!transcript.trim()) {
        throw new Error(
          `素材 ${material.id} 没有可用的 transcript 文本${content.trim() ? '；可改用 source:"content"' : ""}`,
        );
      }
      return "transcript";
    }
    return content.trim().length > 0 || transcript.trim().length === 0 ? "content" : "transcript";
  })();
  const text = source === "content" ? content : transcript;
  const slice = text.slice(offset, offset + maxChars);
  const nextOffset = offset + slice.length;
  const truncated = nextOffset < text.length;
  return {
    id: material.id,
    mediaType: material.mediaType,
    title: material.title,
    sourceUrl: material.sourceUrl ?? null,
    publishedAt: material.publishedAt ?? null,
    sourceName: material.sourceName ?? null,
    source,
    content: source === "content" ? slice : null,
    transcript: source === "transcript" ? slice : null,
    contentLength: content.length,
    transcriptLength: transcript.length,
    offset,
    totalLength: text.length,
    truncated,
    ...(truncated ? { nextOffset } : {}),
  };
}

function firstNonEmptyText(...values: Array<string | undefined>): string {
  return values.find((value) => typeof value === "string" && value.trim().length > 0) ?? "";
}

function parseMaterialSnapshots(value: JsonValue): MaterialSnapshot[] {
  if (!Array.isArray(value)) throw new Error("抓取材料检查点损坏");
  return value.map((item, index) => {
    const record = jsonObject(item, `抓取材料 ${index + 1}`);
    if (
      typeof record.id !== "string" ||
      typeof record.mediaType !== "string" ||
      typeof record.title !== "string" ||
      typeof record.retrievedAt !== "string" ||
      typeof record.contentHash !== "string"
    ) {
      throw new Error(`抓取材料 ${index + 1} 检查点损坏`);
    }
    return structuredClone(record) as unknown as MaterialSnapshot;
  });
}

const QUOTE_BM25_K1 = 1.2;
const QUOTE_BM25_B = 0.75;
const QUOTE_MIN_RELEVANCE = 0.08;
const QUOTE_MAX_CANDIDATES = 5;
const CJK_RUN_PATTERN =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu;
const WORD_TOKEN_PATTERN = /[a-z0-9]+(?:[._/-][a-z0-9]+)*/g;

interface QuoteSegment {
  source: "content" | "transcript";
  start: number;
  end: number;
  excerpt: string;
  normalized: string;
  termFrequency: Map<string, number>;
  length: number;
}

export function locateQuoteCandidates(
  material: MaterialSnapshot,
  query: string,
): Array<{ source: "content" | "transcript"; start: number; end: number; excerpt: string }> {
  const normalizedQuery = normalizeQuoteText(query);
  const queryTerms = [...quoteTermFrequency(query).keys()];
  if (!queryTerms.length && normalizedQuery.length < 4) return [];

  const segments: QuoteSegment[] = (["content", "transcript"] as const).flatMap((source) => {
    const text = material[source];
    if (!text) return [];
    return quoteSegments(text).map((segment) => {
      const termFrequency = quoteTermFrequency(segment.excerpt);
      let length = 0;
      for (const count of termFrequency.values()) length += count;
      return {
        source,
        ...segment,
        normalized: normalizeQuoteText(segment.excerpt),
        termFrequency,
        length,
      };
    });
  });
  if (!segments.length) return [];

  // BM25-like lexical retrieval: query-weighted term saturation with document length
  // normalization, using IDF across sentence segments. Query terms absent from the whole
  // material are ignored so CJK bigram noise (e.g. the cross-boundary bigram in "清洁效果")
  // does not make the normalized score unstable.
  const queryTermSet = new Set(queryTerms);
  const documentFrequency = new Map<string, number>();
  let totalLength = 0;
  for (const segment of segments) {
    totalLength += segment.length;
    for (const term of segment.termFrequency.keys()) {
      if (!queryTermSet.has(term)) continue;
      documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
    }
  }
  const averageLength = totalLength / segments.length || 1;
  const idf = new Map<string, number>();
  let totalIdf = 0;
  for (const [term, frequency] of documentFrequency) {
    const weight = Math.log(1 + (segments.length - frequency + 0.5) / (frequency + 0.5));
    idf.set(term, weight);
    totalIdf += weight;
  }

  const scored = segments.map((segment) => {
    let score = 0;
    if (totalIdf > 0) {
      const normalization =
        QUOTE_BM25_K1 * (1 - QUOTE_BM25_B + QUOTE_BM25_B * (segment.length / averageLength));
      let weighted = 0;
      for (const [term, weight] of idf) {
        const frequency = segment.termFrequency.get(term) ?? 0;
        if (!frequency) continue;
        weighted += weight * (frequency / (frequency + normalization));
      }
      score = weighted / totalIdf;
    }
    // Exact substring quick path: keeps verbatim quote location deterministic when the model
    // supplies a phrase (or the whole sentence) verbatim.
    if (
      normalizedQuery.length >= 4 &&
      segment.normalized.length > 0 &&
      (segment.normalized.includes(normalizedQuery) || normalizedQuery.includes(segment.normalized))
    ) {
      score = Math.max(score, 1);
    }
    return { ...segment, score };
  });

  let best = 0;
  for (const segment of scored) if (segment.score > best) best = segment.score;
  if (best < QUOTE_MIN_RELEVANCE) return [];
  const minimum = Math.max(QUOTE_MIN_RELEVANCE, best * 0.55);
  return scored
    .filter((segment) => segment.score >= minimum)
    .sort((left, right) => right.score - left.score || left.start - right.start)
    .slice(0, QUOTE_MAX_CANDIDATES)
    .map(({ source, start, end, excerpt }) => ({ source, start, end, excerpt }));
}

function quoteSegments(text: string): Array<{ start: number; end: number; excerpt: string }> {
  const result: Array<{ start: number; end: number; excerpt: string }> = [];
  const pattern = /[^\n.!?。！？]+[.!?。！？]?/gu;
  for (const match of text.matchAll(pattern)) {
    const raw = match[0];
    const leading = raw.length - raw.trimStart().length;
    const excerpt = raw.trim();
    if (excerpt.length < 8) continue;
    const start = (match.index ?? 0) + leading;
    result.push({ start, end: start + excerpt.length, excerpt });
  }
  return result;
}

/**
 * Tokenizes a query or sentence into lexical terms: lowercased ASCII word tokens plus overlapping
 * character bigrams for CJK runs (which have no whitespace word boundaries). Returns term counts.
 */
function quoteTermFrequency(value: string): Map<string, number> {
  const normalized = value.normalize("NFKC").toLocaleLowerCase();
  const counts = new Map<string, number>();
  const add = (term: string) => {
    counts.set(term, (counts.get(term) ?? 0) + 1);
  };
  for (const match of normalized.matchAll(CJK_RUN_PATTERN)) {
    const run = match[0];
    if (run.length < 2) continue;
    for (let index = 0; index < run.length - 1; index += 1) {
      add(run.slice(index, index + 2));
    }
  }
  for (const match of normalized.matchAll(WORD_TOKEN_PATTERN)) {
    const token = match[0];
    if (token.length >= 2 || /\d/.test(token)) add(token);
  }
  return counts;
}

function normalizeQuoteText(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

function deduplicateMaterials(materials: MaterialSnapshot[]): MaterialSnapshot[] {
  return [...new Map(materials.map((material) => [material.id, material])).values()];
}

function jsonObject(value: unknown, label: string): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error(`${label}必须是对象`);
  return value as JsonObject;
}

function requiredNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${label}必须是数字`);
  return value;
}

function requiredInteger(value: unknown, label: string): number {
  const number = requiredNumber(value, label);
  if (!Number.isInteger(number)) throw new Error(`${label}必须是整数`);
  return number;
}

function array(value: unknown): JsonValue[] {
  return Array.isArray(value) ? value : [];
}

function requiredArray(value: unknown, label: string): JsonValue[] {
  if (!Array.isArray(value)) throw new Error(`${label}必须是数组`);
  return value;
}

function requiredNonEmptyTextArray(value: unknown, label: string): string[] {
  const values = requiredTextArray(value, label);
  if (!values.length) throw new Error(`${label}不能为空`);
  return values;
}

function assertUniqueIds(values: Array<{ id: string }>, label: string): void {
  const ids = new Set<string>();
  for (const value of values) {
    if (ids.has(value.id)) throw new Error(`${label} ID重复：${value.id}`);
    ids.add(value.id);
  }
}
