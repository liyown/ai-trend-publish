import {
  PublicationLayoutMode,
  type ChannelPublicationTemplate,
  type JsonObject,
  type PublicationLayoutSelection,
} from "@trendpublish/contracts";
import { fingerprint } from "#runtime";
import { requiredText } from "#shared/validation";
import type { ChannelAccount, PublicationDestination } from "./domain.ts";
import {
  WEIXIN_LAYOUT_COMPILER_VERSION,
  WEIXIN_LAYOUT_TEMPLATE_KIND,
  parseWeixinLayoutDsl,
  type WeixinLayoutDsl,
} from "./channels/weixin-layout/index.ts";

export const WEIXIN_ADAPTIVE_LAYOUT_PROMPT = [
  "根据完整文章语义动态生成微信公众号内联 HTML。",
  "优先保证手机阅读的层级、留白、分块和图片节奏；可以使用背景、边框、引用与强调，但不要添加文章中不存在的事实。",
  "所有正文图片必须使用提供的 asset:// URI；普通外链转为文末参考资料。",
].join("\n");

export interface ResolvedPublicationLayout {
  selection: Exclude<PublicationLayoutSelection, { mode: "inherit" }>;
  source: "manual" | "content-plan" | "account" | "channel";
  outputMode: "prompt_only" | "prompt_with_dsl";
  prompt: string;
  dsl?: WeixinLayoutDsl;
  templateChecksum: string;
  templateName?: string;
  templateVersion?: number;
  templateVersionId?: string;
}

export interface PublicationLayoutResolverOptions {
  getTemplate(id: string): Promise<ChannelPublicationTemplate | null>;
}

export async function resolvePublicationLayout(input: {
  destination: PublicationDestination;
  account: ChannelAccount;
  manualLayout?: PublicationLayoutSelection;
  options: PublicationLayoutResolverOptions;
}): Promise<ResolvedPublicationLayout> {
  const destinationLayout =
    input.destination.layout ?? parseLayoutSelection(input.destination.options?.["layout"]);
  const accountLayout = input.account.publisher?.layouts?.[input.destination.publicationType];
  const selected = firstConcreteLayout([
    input.manualLayout ? { layout: input.manualLayout, source: "manual" as const } : undefined,
    destinationLayout
      ? {
          layout: destinationLayout,
          source:
            input.destination.options?.["layoutSource"] === "manual"
              ? ("manual" as const)
              : ("content-plan" as const),
        }
      : undefined,
    accountLayout ? { layout: accountLayout, source: "account" as const } : undefined,
  ]);
  const layout = selected?.layout ?? { mode: PublicationLayoutMode.Adaptive };
  const source = selected?.source ?? "channel";
  if (layout.mode === PublicationLayoutMode.Adaptive) {
    return {
      selection: layout,
      source,
      outputMode: "prompt_only",
      prompt: WEIXIN_ADAPTIVE_LAYOUT_PROMPT,
      templateChecksum: await fingerprint({
        mode: "adaptive",
        prompt: WEIXIN_ADAPTIVE_LAYOUT_PROMPT,
      }),
    };
  }
  if (layout.mode !== PublicationLayoutMode.Template) {
    throw new Error("继承排版策略没有解析到账号、内容方案或渠道默认值");
  }
  if (!layout.templateId) {
    throw new Error("固定模板必须保存 templateId");
  }
  const template = await input.options.getTemplate(layout.templateId);
  if (!template || !template.enabled) throw new Error("排版模板不存在或已停用");
  if (
    template.channel !== input.destination.channel ||
    template.publicationType !== input.destination.publicationType
  ) {
    throw new Error("排版模板与发布目的地不兼容");
  }
  if (template.templateKind !== WEIXIN_LAYOUT_TEMPLATE_KIND) {
    throw new Error(`微信图文不支持模板类型 ${template.templateKind}`);
  }
  const resolvedVersionId =
    layout.templateVersionId ?? template.activeVersionId ?? template.versions.at(-1)?.id;
  if (!resolvedVersionId) throw new Error("排版模板尚未保存任何可用版本");
  const version = template.versions.find((item) => item.id === resolvedVersionId);
  if (!version) throw new Error("固定模板版本不存在");
  if (version.compilerVersion !== WEIXIN_LAYOUT_COMPILER_VERSION) {
    throw new Error("固定模板版本与当前微信编译器不兼容");
  }
  if (!version.artifact || !isObject(version.artifact)) {
    throw new Error("固定模板版本没有新协议 Artifact；请先完成模板迁移");
  }
  const canonicalChecksum = await fingerprint({
    profileId: version.profileId,
    profileVersion: version.profileVersion,
    kind: template.templateKind,
    schemaVersion: version.artifactSchemaVersion,
    payload: version.artifact,
  });
  // Legacy chatbot versions stored the chat-artifact checksum (which also hashed
  // `basedOnArtifactId: null`) in `checksum`; accept that exact legacy formula so existing
  // first-generation templates keep working while new versions use the canonical checksum.
  const legacyNullBaseChecksum = await fingerprint({
    profileId: version.profileId,
    profileVersion: version.profileVersion,
    kind: template.templateKind,
    schemaVersion: version.artifactSchemaVersion,
    payload: version.artifact,
    basedOnArtifactId: null,
  });
  if (canonicalChecksum !== version.checksum && legacyNullBaseChecksum !== version.checksum) {
    throw new Error("固定模板版本完整性校验失败");
  }
  const prompt = requiredText(version.artifact.prompt, "固定模板 Prompt");
  const outputMode = parseOutputMode(version.artifact.outputMode, version.artifact.dsl);
  const dsl =
    outputMode === "prompt_with_dsl" ? parseWeixinLayoutDsl(version.artifact.dsl) : undefined;
  return {
    selection: { ...structuredClone(layout), templateVersionId: version.id },
    source,
    outputMode,
    prompt,
    ...(dsl ? { dsl } : {}),
    templateChecksum: version.checksum,
    templateName: template.name,
    templateVersion: version.version,
    templateVersionId: version.id,
  };
}

export function parseLayoutSelection(value: unknown): PublicationLayoutSelection | undefined {
  if (!isObject(value)) return undefined;
  if (
    !Object.values(PublicationLayoutMode).includes(value.mode as PublicationLayoutSelection["mode"])
  ) {
    throw new Error("未知或已停用的排版模式；请完成模板迁移");
  }
  const selection: PublicationLayoutSelection = {
    mode: value.mode as PublicationLayoutSelection["mode"],
  };
  if (value.templateId !== undefined)
    selection.templateId = requiredText(value.templateId, "模板 ID");
  if (value.templateVersionId !== undefined)
    selection.templateVersionId = requiredText(value.templateVersionId, "模板版本 ID");
  if (selection.mode === PublicationLayoutMode.Template && !selection.templateId) {
    throw new Error("固定模板必须选择模板");
  }
  return selection;
}

function parseOutputMode(value: unknown, dsl: unknown): "prompt_only" | "prompt_with_dsl" {
  if (value === "prompt_only") {
    if (dsl !== undefined) throw new Error("动态 HTML 模板不能包含 DSL");
    return value;
  }
  if (value === "prompt_with_dsl") {
    if (dsl === undefined) throw new Error("固定 DSL 模板缺少 DSL");
    return value;
  }
  throw new Error("模板缺少有效 outputMode；请先完成模板迁移");
}

function firstConcreteLayout<T extends { layout: PublicationLayoutSelection }>(
  candidates: Array<T | undefined>,
): T | undefined {
  return candidates.find(
    (candidate) => candidate && candidate.layout.mode !== PublicationLayoutMode.Inherit,
  );
}

function isObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
