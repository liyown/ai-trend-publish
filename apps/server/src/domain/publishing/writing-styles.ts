import {
  ChannelId,
  WritingStyleMode,
  type WritingStyle,
  type WritingStyleRules,
  type WritingStyleSelection,
} from "@trendpublish/contracts";
import type { ChannelAccount, PublicationDestination } from "./domain.ts";

const BUILT_IN_TIMESTAMP = "2026-01-01T00:00:00.000Z";

export const BUILT_IN_WRITING_STYLES: readonly WritingStyle[] = [
  {
    id: "preset:weixin-editorial",
    name: "公众号深度叙事",
    description: "适合公众号长文，娓娓道来、有清晰小标题与案例推进，克制不浮夸。",
    enabled: true,
    channel: ChannelId.WeixinOfficialAccount,
    builtIn: true,
    rules: {
      register: "editorial",
      sentenceRhythm: "balanced",
      structure: "narrative",
      emojiDensity: "none",
      lengthTarget: "long",
      titlePattern: "直击核心变化或反常识判断，克制具体，不做标题党",
      guidance: "每段控制在 3-5 句，善用过渡句推进逻辑，小标题点出核心观点。",
    },
    revision: 1,
    createdAt: BUILT_IN_TIMESTAMP,
    updatedAt: BUILT_IN_TIMESTAMP,
  },
  {
    id: "preset:weixin-digest",
    name: "公众号轻快资讯",
    description: "适合日更速读，结论先行、短段落、扫描友好。",
    enabled: true,
    channel: ChannelId.WeixinOfficialAccount,
    builtIn: true,
    rules: {
      register: "editorial",
      sentenceRhythm: "short",
      structure: "scannable-sections",
      emojiDensity: "light",
      lengthTarget: "medium",
      titlePattern: "用事实+影响一句话交代变化，干净利落",
      guidance: "开头 2 句交代核心结论，正文按「发生了什么 / 影响 / 下一步」分块展开。",
    },
    revision: 1,
    createdAt: BUILT_IN_TIMESTAMP,
    updatedAt: BUILT_IN_TIMESTAMP,
  },
  {
    id: "preset:xiaohongshu-card",
    name: "小红书口语图文",
    description: "口语自然、短句强节奏、适合卡片式分段与重点提炼。",
    enabled: true,
    builtIn: true,
    rules: {
      register: "conversational",
      sentenceRhythm: "short",
      structure: "bullet-cards",
      emojiDensity: "moderate",
      lengthTarget: "short",
      titlePattern: "口语直给、带具体场景或收益，不超过 20 字",
      guidance: "多用短句与分点卡片，像朋友当面讲清楚一件事，但不得夸大或虚构数据。",
    },
    revision: 1,
    createdAt: BUILT_IN_TIMESTAMP,
    updatedAt: BUILT_IN_TIMESTAMP,
  },
  {
    id: "preset:zhihu-analysis",
    name: "知乎理性拆解",
    description: "结构严谨、先亮核心结论再层层拆解依据与边界。",
    enabled: true,
    builtIn: true,
    rules: {
      register: "formal",
      sentenceRhythm: "long",
      structure: "scannable-sections",
      emojiDensity: "none",
      lengthTarget: "long",
      titlePattern: "明确观点或问题回答式标题，逻辑清晰",
      guidance: "开篇给出直接判断，随后分维度拆解论据、反例和适用条件。",
    },
    revision: 1,
    createdAt: BUILT_IN_TIMESTAMP,
    updatedAt: BUILT_IN_TIMESTAMP,
  },
  {
    id: "preset:social-brief",
    name: "短评速览",
    description: "观点锐利、高信息密度，适合短内容渠道或快讯流。",
    enabled: true,
    builtIn: true,
    rules: {
      register: "sharp",
      sentenceRhythm: "short",
      structure: "bullet-cards",
      emojiDensity: "none",
      lengthTarget: "short",
      titlePattern: "一句话亮出最关键结论或数据",
      guidance: "删去所有铺垫，直接用 3-5 条高密度要点呈现事实与判断。",
    },
    revision: 1,
    createdAt: BUILT_IN_TIMESTAMP,
    updatedAt: BUILT_IN_TIMESTAMP,
  },
];

export function findBuiltInWritingStyle(id: string): WritingStyle | undefined {
  return BUILT_IN_WRITING_STYLES.find((style) => style.id === id);
}

export function listAllWritingStyles(customStyles: WritingStyle[]): WritingStyle[] {
  return [...BUILT_IN_WRITING_STYLES, ...customStyles];
}

export interface WritingStyleResolverOptions {
  getStyle?(id: string): Promise<WritingStyle | null>;
}

export interface ResolvedWritingStyle {
  style: WritingStyle;
  source: "manual" | "content-plan" | "account";
}

export async function resolveWritingStyle(input: {
  destination: PublicationDestination;
  account: ChannelAccount;
  manualWritingStyle?: WritingStyleSelection;
  options?: WritingStyleResolverOptions;
}): Promise<ResolvedWritingStyle | undefined> {
  const accountStyle = input.account.publisher?.writingStyles?.[input.destination.publicationType];
  const selected = firstConcreteStyle([
    input.manualWritingStyle
      ? { selection: input.manualWritingStyle, source: "manual" as const }
      : undefined,
    input.destination.writingStyle
      ? { selection: input.destination.writingStyle, source: "content-plan" as const }
      : undefined,
    accountStyle ? { selection: accountStyle, source: "account" as const } : undefined,
  ]);
  if (!selected || selected.selection.mode === WritingStyleMode.None) {
    return undefined;
  }
  const styleId = selected.selection.styleId;
  if (!styleId) throw new Error("写作风格配置缺少 styleId");
  const style = findBuiltInWritingStyle(styleId) ?? (await input.options?.getStyle?.(styleId));
  if (!style || !style.enabled) {
    throw new Error(`写作风格不存在或已停用：${styleId}`);
  }
  return { style: structuredClone(style), source: selected.source };
}

export function semanticWritingStyleSnapshot(style: WritingStyle): {
  id: string;
  name: string;
  description: string;
  rules: WritingStyleRules;
  samples: WritingStyle["samples"];
} {
  return {
    id: style.id,
    name: style.name,
    description: style.description ?? "",
    rules: structuredClone(style.rules),
    samples: structuredClone(style.samples ?? []),
  };
}

function firstConcreteStyle<T extends { selection: WritingStyleSelection }>(
  candidates: Array<T | undefined>,
): T | undefined {
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (candidate.selection.mode !== WritingStyleMode.Inherit) return candidate;
  }
  return undefined;
}
