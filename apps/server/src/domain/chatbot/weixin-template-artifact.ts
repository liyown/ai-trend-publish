import { WEIXIN_LAYOUT_COMPILER_VERSION, parseWeixinLayoutDsl } from "#publishing";
import { optionalStringArray, optionalText, requiredText } from "#shared/validation";
import type { ChatArtifact } from "@trendpublish/contracts";

export {
  asObject,
  isObjectValue,
  optionalPositiveInteger,
  optionalStringArray,
  optionalText,
  requiredText,
  stringArray,
} from "#shared/validation";

export const WEIXIN_TEMPLATE_ARTIFACT_SCHEMA_VERSION = "channel-template-artifact.v3" as const;

export const WeixinTemplateOutputMode = {
  PromptOnly: "prompt_only",
  PromptWithDsl: "prompt_with_dsl",
} as const;
export type WeixinTemplateOutputMode =
  (typeof WeixinTemplateOutputMode)[keyof typeof WeixinTemplateOutputMode];

export function parseArtifactPayload(artifact: ChatArtifact): {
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

export function parseProvenance(value: unknown): {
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

export function parseOutputMode(value: unknown): WeixinTemplateOutputMode {
  if (!Object.values(WeixinTemplateOutputMode).includes(value as WeixinTemplateOutputMode)) {
    throw new Error("模板输出模式必须是 prompt_only 或 prompt_with_dsl");
  }
  return value as WeixinTemplateOutputMode;
}

export function describeExtractionError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "未知提取错误";
}

export function isWeixinUrl(value: string): boolean {
  try {
    return new URL(value).hostname === "mp.weixin.qq.com";
  } catch {
    return false;
  }
}
