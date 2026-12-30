import {
  ArticleCompiler,
  isBlockingDiagnostic,
  type ArticleBlockNode,
  type ArticleDocument,
  type ArticleInlineNode,
  type ArticleSource,
  type ContentPackage,
  type MaterialSnapshot,
} from "#article";
import type { ChatClient, ChatMessage, ChatToolDefinition } from "#connectors";
import { completeWithRetry } from "#agent";
import {
  ArticleSourceFormat,
  DiagnosticCode,
  type AdaptedPublicationContent,
  type JsonObject,
  type WritingStyle,
  type WritingStyleRules,
} from "@trendpublish/contracts";
import { requiredText } from "#shared/validation";
import { EvidenceDiagnosticCode } from "../article/evidence.ts";

export interface AdaptContentInput {
  contentPackage: ContentPackage;
  writingStyle: WritingStyle;
  model: ChatClient;
  signal: AbortSignal;
  traceId: string;
  taskId?: string;
}

export interface AdaptContentResult {
  adaptation: AdaptedPublicationContent;
  source: ArticleSource;
  document: ArticleDocument;
}

const SUBMIT_TOOL: ChatToolDefinition = {
  name: "submit_adapted_content",
  description: "提交按目标写作风格改写后的标题、摘要与 Markdown 正文。",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["title", "digest", "bodyMarkdown"],
    properties: {
      title: { type: "string", minLength: 1 },
      digest: { type: "string", minLength: 1 },
      bodyMarkdown: { type: "string", minLength: 1 },
    },
  },
};

const MAX_ATTEMPTS = 2;

/**
 * Rewrites a channel-neutral ContentPackage into the target WritingStyle while
 * re-verifying every citation and structural invariant against frozen evidence.
 */
export async function adaptContentForWritingStyle(
  input: AdaptContentInput,
): Promise<AdaptContentResult> {
  const compiler = new ArticleCompiler();
  const originalCitedIds = collectDocumentCitationIds(input.contentPackage.document);
  const materialsForValidation: MaterialSnapshot[] = input.contentPackage.materials.map((item) => ({
    ...item,
  }));
  const messages: ChatMessage[] = [
    { role: "system", content: buildSystemPrompt(input.writingStyle, originalCitedIds.length > 0) },
    {
      role: "user",
      content: JSON.stringify({
        identity: input.contentPackage.identity,
        writingStyle: {
          name: input.writingStyle.name,
          description: input.writingStyle.description,
          rules: input.writingStyle.rules,
        },
        voiceSamples: (input.writingStyle.samples ?? []).map((sample) => ({
          title: sample.title,
          text: sample.text,
        })),
        original: {
          title: input.contentPackage.source.title,
          digest: input.contentPackage.source.digest,
          bodyMarkdown: input.contentPackage.source.bodyMarkdown,
        },
        frozenEvidence: input.contentPackage.evidence.map((item) => ({
          id: item.id,
          statement: item.statement,
        })),
      }),
    },
  ];

  let lastError = "未能生成通过校验的风格改写稿";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const response = await completeWithRetry(
      input.model,
      {
        messages: structuredClone(messages),
        tools: [SUBMIT_TOOL],
        toolChoice: { name: SUBMIT_TOOL.name },
      },
      {
        signal: input.signal,
        traceId: input.traceId,
        taskId: input.taskId,
      },
    );
    let parsed: ReturnType<typeof parseAdaptationSubmission>;
    try {
      parsed = parseAdaptationSubmission(response);
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      appendAdaptationRetryFeedback(response, lastError, messages);
      continue;
    }
    const source: ArticleSource = {
      format: ArticleSourceFormat.Markdown,
      title: parsed.title,
      digest: parsed.digest,
      bodyMarkdown: parsed.bodyMarkdown,
    };
    const compilation = await compiler.compile({
      article: { source, assetRequests: [] },
      evidence: input.contentPackage.evidence,
      materials: materialsForValidation,
      identity: input.contentPackage.identity,
    });
    const failures = compilation.diagnostics.filter(
      (diagnostic) =>
        isBlockingDiagnostic(diagnostic) ||
        diagnostic.code === DiagnosticCode.EvidenceReferenceMissing ||
        (originalCitedIds.length > 0 && diagnostic.code === EvidenceDiagnosticCode.CitationMissing),
    );
    const adaptedCitedIds = new Set(collectDocumentCitationIds(compilation.document));
    const missingCitedIds = originalCitedIds.filter((id) => !adaptedCitedIds.has(id));
    if (!failures.length && !missingCitedIds.length) {
      return {
        adaptation: {
          styleId: input.writingStyle.id,
          styleName: input.writingStyle.name,
          title: source.title,
          digest: source.digest,
          bodyMarkdown: source.bodyMarkdown,
        },
        source,
        document: compilation.document,
      };
    }

    const errorMessages = failures.map((diagnostic) =>
      diagnostic.code === EvidenceDiagnosticCode.CitationMissing
        ? "原文包含有效证据引用，改写正文必须保留对应事实的 [来源](evidence://证据ID) 标记"
        : diagnostic.message,
    );
    if (missingCitedIds.length) {
      errorMessages.push(
        `原文包含有效证据引用，改写正文必须保留对应事实的 [来源](evidence://证据ID) 标记（缺少：${missingCitedIds.join("、")}）`,
      );
    }
    lastError = errorMessages.join("；");
    appendAdaptationRetryFeedback(response, lastError, messages);
  }

  throw new Error(`写作风格改写未通过冻结证据校验：${lastError}`);
}

function appendAdaptationRetryFeedback(
  response: {
    content: string;
    toolCalls?: Array<{ id?: string; name: string; arguments: string }>;
  },
  error: string,
  messages: ChatMessage[],
): void {
  const callId = response.toolCalls?.[0]?.id;
  messages.push({
    role: "assistant",
    content: response.content || undefined,
    ...(response.toolCalls?.length
      ? { toolCalls: structuredClone(response.toolCalls) as never }
      : {}),
  });
  if (callId) {
    messages.push({
      role: "tool",
      toolCallId: callId,
      content: JSON.stringify({
        ok: false,
        error,
        nextAction: "请修正上述问题并重新调用 submit_adapted_content，不得丢失有效证据引用。",
      }),
    });
  } else {
    messages.push({
      role: "user",
      content: `校验失败：${error}。请修正并调用 submit_adapted_content。`,
    });
  }
}

function buildSystemPrompt(style: WritingStyle, requireCitation: boolean): string {
  const rules = describeRules(style.rules);
  return [
    "你是内容改写编辑。你的任务是把已完成的频道中立主稿，按照目标「写作风格」调整语域、句长节奏、段落结构、篇幅与标题表达。",
    "硬性底线（绝不可违反）：",
    "1. 保留内容身份（identity）的立场、专业深度、严谨度与禁忌，不得为了迎合平台而夸大、编造或改变原意。",
    "2. 事实核逐字保真：不得新增原文与冻结证据中不存在的数据、案例、引用或外部事实。",
    requireCitation
      ? "3. 引用完整保真：所有保留的事实必须继续使用原文的 [来源](evidence://证据ID) 语法，只能引用 frozenEvidence 中存在的证据 ID，正文至少保留有效证据引用。"
      : "3. 不得编造任何 [来源](evidence://...) 证据引用。",
    "4. 输出纯 Markdown 正文，禁止原始 HTML 标签与远程图片链接。",
    "5. 禁止模板化 AI 腔（如“总而言之”“综上所述”“值得注意的是”“不仅如此”）。",
    ...(style.samples?.length
      ? [
          "6. voiceSamples 是目标作者的真实样文：模仿其句式节奏、转折习惯、用词偏好与语气，让成稿读起来像同一作者写的；但只学表达形式，不得照搬样文里的事实或数据。",
        ]
      : []),
    `目标写作风格「${style.name}」规则：`,
    ...rules,
    "完成后调用 submit_adapted_content 提交结果。",
  ].join("\n");
}

function describeRules(rules: WritingStyleRules): string[] {
  const registerLabels: Record<WritingStyleRules["register"], string> = {
    formal: "正式书面、逻辑严谨",
    editorial: "现代媒体编辑口吻、克制清晰",
    conversational: "自然口语、像真人当面分享",
    sharp: "锐利直接、高信息密度",
  };
  const rhythmLabels: Record<WritingStyleRules["sentenceRhythm"], string> = {
    short: "短句为主、节奏明快",
    balanced: "长短句结合、自然推进",
    long: "完整论述句为主、论证充分",
  };
  const structureLabels: Record<WritingStyleRules["structure"], string> = {
    narrative: "叙事分段 + 观点式小标题",
    "scannable-sections": "结论先行 + 模块化小节",
    "bullet-cards": "卡片式短段 + 精炼要点列表",
    "step-by-step": "步骤化推进 + 注意事项",
  };
  const emojiLabels: Record<WritingStyleRules["emojiDensity"], string> = {
    none: "不使用 Emoji",
    light: "仅在关键小标题或提示处少量点缀（全文不超过 3 个）",
    moderate: "适度使用 Emoji 增强视觉分段，不堆砌",
  };
  const lengthLabels: Record<WritingStyleRules["lengthTarget"], string> = {
    short: "精炼短篇（约 400-800 字）",
    medium: "中等篇幅（约 900-1600 字）",
    long: "完整长文（约 1600-2800 字，充分保留原文细节）",
  };
  return [
    `- 语域：${registerLabels[rules.register]}`,
    `- 句长节奏：${rhythmLabels[rules.sentenceRhythm]}`,
    `- 结构形式：${structureLabels[rules.structure]}`,
    `- Emoji 密度：${emojiLabels[rules.emojiDensity]}`,
    `- 篇幅目标：${lengthLabels[rules.lengthTarget]}`,
    `- 标题策略：${rules.titlePattern}`,
    ...(rules.guidance?.trim() ? [`- 补充指导：${rules.guidance.trim()}`] : []),
  ];
}

function parseAdaptationSubmission(response: {
  content: string;
  toolCalls?: Array<{ name: string; arguments: string }>;
}): { title: string; digest: string; bodyMarkdown: string } {
  const call = response.toolCalls?.find((item) => item.name === SUBMIT_TOOL.name);
  const raw = call ? call.arguments : response.content.trim();
  let object: JsonObject;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("返回值不是 JSON 对象");
    }
    object = parsed as JsonObject;
  } catch (error) {
    throw new Error(
      `写作风格改写未返回有效结构化结果：${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  return {
    title: requiredText(object.title, "改写标题"),
    digest: requiredText(object.digest, "改写摘要"),
    bodyMarkdown: requiredText(object.bodyMarkdown, "改写正文"),
  };
}

function collectDocumentCitationIds(document: ArticleDocument): string[] {
  const ids = new Set<string>();
  const visitInline = (node: ArticleInlineNode<any>): void => {
    if (node.type === "citation") ids.add(node.evidenceId);
    else if (
      node.type === "emphasis" ||
      node.type === "strong" ||
      node.type === "strikethrough" ||
      node.type === "link"
    ) {
      node.children.forEach(visitInline);
    }
  };
  const visitBlock = (node: ArticleBlockNode<any>): void => {
    if (node.type === "heading" || node.type === "paragraph") node.children.forEach(visitInline);
    else if (node.type === "blockquote") node.children.forEach(visitBlock);
    else if (node.type === "list") node.items.forEach((item) => item.children.forEach(visitBlock));
    else if (node.type === "table") {
      node.header.forEach((cell) => cell.forEach(visitInline));
      node.rows.forEach((row) => row.forEach((cell) => cell.forEach(visitInline)));
    }
  };
  document.root.children.forEach(visitBlock);
  return [...ids];
}
