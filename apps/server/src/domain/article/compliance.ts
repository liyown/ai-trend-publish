import {
  DiagnosticScope,
  type ContentDiagnostic,
  type ContentIdentitySnapshot,
} from "@trendpublish/contracts";

/**
 * Curated, high-precision ad-law absolute terms. Kept small on purpose: these are warnings for
 * human review, never automatic blockers, and broad single characters like “最” would produce
 * too much noise in normal editorial copy.
 */
export const AD_LAW_ABSOLUTE_TERMS = [
  "国家级",
  "世界级",
  "最高级",
  "最佳",
  "顶级",
  "第一品牌",
  "唯一",
  "绝对",
  "100%",
  "百分百",
  "根治",
  "包治百病",
  "药到病除",
  "无副作用",
  "纯天然",
  "万能",
  "永久有效",
  "零风险",
  "全网最低",
  "史上最",
] as const;

export interface ComplianceCheckInput {
  sourceHash: string;
  title: string;
  digest: string;
  bodyMarkdown: string;
  identity?: ContentIdentitySnapshot;
}

/** Deterministic content-identity and advertising-law checks shared by generation and adaptation. */
export function complianceDiagnostics(input: ComplianceCheckInput): ContentDiagnostic[] {
  const diagnostics: ContentDiagnostic[] = [];
  const fields = [
    { scope: DiagnosticScope.Title, text: input.title, label: "标题" },
    { scope: DiagnosticScope.Digest, text: input.digest, label: "摘要" },
    { scope: DiagnosticScope.Body, text: input.bodyMarkdown, label: "正文" },
  ];
  const forbiddenTopics = (input.identity?.forbiddenTopics ?? [])
    .map((topic) => topic.trim())
    .filter(Boolean);
  for (const topic of forbiddenTopics) {
    const matched = fields.find((field) => field.text.toLowerCase().includes(topic.toLowerCase()));
    if (!matched) continue;
    diagnostics.push({
      sourceHash: input.sourceHash,
      code: "compliance.forbidden_topic",
      severity: "blocker",
      scope: matched.scope,
      message: `${matched.label}命中内容身份禁止主题「${topic}」`,
      suggestion: "请改写或移除相关表述，确保内容不涉及内容身份设定的禁止主题。",
      details: { topic },
    });
  }
  for (const term of AD_LAW_ABSOLUTE_TERMS) {
    const matched = fields.find((field) => field.text.includes(term));
    if (!matched) continue;
    diagnostics.push({
      sourceHash: input.sourceHash,
      code: "compliance.ad_law_absolute_term",
      severity: "warning",
      scope: matched.scope,
      message: `${matched.label}包含疑似广告法绝对化用语「${term}」`,
      suggestion: "请人工确认表述是否合规，必要时改为可验证的客观描述。",
      details: { term },
    });
  }
  return diagnostics;
}
