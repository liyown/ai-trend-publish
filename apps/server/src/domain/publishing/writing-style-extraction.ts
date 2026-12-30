import { z } from "zod";
import type { ChatClient, ChatToolDefinition } from "#connectors";
import { completeWithRetry } from "#agent";
import type { WritingStyleRules, WritingStyleSample } from "@trendpublish/contracts";
import { requiredText } from "#shared/validation";

export interface ExtractWritingStyleInput {
  samples: WritingStyleSample[];
  model: ChatClient;
  signal: AbortSignal;
  traceId: string;
}

export interface ExtractedWritingStyle {
  name: string;
  description: string;
  rules: WritingStyleRules;
  samples: WritingStyleSample[];
}

const EXTRACT_TOOL: ChatToolDefinition = {
  name: "submit_extracted_style",
  description: "提交从参考样文提炼出的写作风格规则、命名与最具代表性的原文样本。",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["name", "description", "rules", "samples"],
    properties: {
      name: { type: "string", minLength: 1, maxLength: 120 },
      description: { type: "string", maxLength: 500 },
      rules: {
        type: "object",
        additionalProperties: false,
        required: [
          "register",
          "sentenceRhythm",
          "structure",
          "emojiDensity",
          "lengthTarget",
          "titlePattern",
        ],
        properties: {
          register: { enum: ["formal", "editorial", "conversational", "sharp"] },
          sentenceRhythm: { enum: ["short", "balanced", "long"] },
          structure: {
            enum: ["narrative", "scannable-sections", "bullet-cards", "step-by-step"],
          },
          emojiDensity: { enum: ["none", "light", "moderate"] },
          lengthTarget: { enum: ["short", "medium", "long"] },
          titlePattern: { type: "string", minLength: 1, maxLength: 200 },
          guidance: { type: "string", maxLength: 2_000 },
        },
      },
      samples: {
        type: "array",
        minItems: 1,
        maxItems: 5,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["text"],
          properties: {
            title: { type: "string", maxLength: 200 },
            text: { type: "string", minLength: 1, maxLength: 8_000 },
          },
        },
      },
    },
  },
};

const extractedSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500),
  rules: z.object({
    register: z.enum(["formal", "editorial", "conversational", "sharp"]),
    sentenceRhythm: z.enum(["short", "balanced", "long"]),
    structure: z.enum(["narrative", "scannable-sections", "bullet-cards", "step-by-step"]),
    emojiDensity: z.enum(["none", "light", "moderate"]),
    lengthTarget: z.enum(["short", "medium", "long"]),
    titlePattern: z.string().trim().min(1).max(200),
    guidance: z.string().trim().max(2_000).optional(),
  }),
  samples: z
    .array(
      z.object({
        title: z.string().trim().max(200).optional(),
        text: z.string().trim().min(1).max(8_000),
      }),
    )
    .min(1)
    .max(5),
});

/**
 * Derives a WritingStyle (rules + few-shot excerpts) from reference articles. The model only
 *提炼表达形式, never invents facts; selected samples must be verbatim excerpts of the input.
 */
export async function extractWritingStyle(
  input: ExtractWritingStyleInput,
): Promise<ExtractedWritingStyle> {
  const response = await completeWithRetry(
    input.model,
    {
      messages: [
        {
          role: "system",
          content: [
            "你是写作风格分析师。阅读用户提供的参考样文，提炼其「表达形式」而非内容事实。",
            "归纳：语域、句长节奏、段落结构、Emoji 密度、篇幅、标题策略，以及一句补充指导（开头写法/常用转折/忌讳表达）。",
            "再从样文中挑选 1-3 段最能代表该风格的原文作为 few-shot 样本，必须逐字摘录原文，不得改写或编造。",
            "给该风格起一个简洁名字与一句说明。完成后调用 submit_extracted_style。",
          ].join("\n"),
        },
        {
          role: "user",
          content: JSON.stringify({ samples: input.samples }),
        },
      ],
      tools: [EXTRACT_TOOL],
      toolChoice: { name: EXTRACT_TOOL.name },
    },
    { signal: input.signal, traceId: input.traceId },
  );

  const call = response.toolCalls?.find((item) => item.name === EXTRACT_TOOL.name);
  const raw = call ? call.arguments : response.content.trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `文风提炼未返回有效 JSON：${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  const result = extractedSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(`文风提炼结果不符合契约：${result.error.issues[0]?.message ?? "未知错误"}`);
  }
  const data = result.data;
  return {
    name: requiredText(data.name, "风格名称"),
    description: data.description,
    rules: data.rules,
    samples: data.samples,
  };
}
