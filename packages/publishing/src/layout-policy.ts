import {
  PublicationLayoutMode,
  type ChannelPublicationTemplate,
  type JsonObject,
  type PublicationLayoutSelection,
} from "@trendpublish/contracts";
import { fingerprint } from "@trendpublish/runtime";
import type { ChannelAccount, PublicationDestination } from "./domain.ts";
import {
  BUILT_IN_WEIXIN_LAYOUT,
  WEIXIN_LAYOUT_COMPILER_VERSION,
  WEIXIN_LAYOUT_TEMPLATE_KIND,
  builtInWeixinTemplateChecksum,
  parseWeixinLayoutDsl,
  type WeixinLayoutDsl,
} from "./channels/weixin-layout.ts";

export interface ResolvedPublicationLayout {
  selection: Exclude<PublicationLayoutSelection, { mode: "inherit" }>;
  source: "manual" | "content-plan" | "account" | "channel";
  dsl: WeixinLayoutDsl;
  templateChecksum: string;
  templateName?: string;
  templateVersion?: number;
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
  const destinationLayout = parseLayoutSelection(input.destination.options?.["layout"]);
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
  if (
    layout.mode !== PublicationLayoutMode.Template &&
    layout.mode !== PublicationLayoutMode.TemplatePrompt
  ) {
    return {
      selection: layout,
      source,
      dsl: structuredClone(BUILT_IN_WEIXIN_LAYOUT),
      templateChecksum: await builtInWeixinTemplateChecksum(),
    };
  }
  if (!layout.templateId || !layout.templateVersionId) {
    throw new Error("固定模板必须保存 templateId 和 templateVersionId");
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
  const version = template.versions.find((item) => item.id === layout.templateVersionId);
  if (!version) throw new Error("固定模板版本不存在");
  if (version.compilerVersion !== WEIXIN_LAYOUT_COMPILER_VERSION) {
    throw new Error("固定模板版本与当前微信编译器不兼容");
  }
  const actualChecksum = version.artifact
    ? await fingerprint({
        profileId: version.profileId,
        profileVersion: version.profileVersion,
        kind: template.templateKind,
        schemaVersion: version.artifactSchemaVersion,
        payload: version.artifact,
      })
    : await fingerprint(version.dsl);
  if (actualChecksum !== version.checksum) throw new Error("固定模板版本完整性校验失败");
  const artifact = isObject(version.artifact) ? version.artifact : undefined;
  const dsl = artifact?.dsl ?? version.dsl ?? BUILT_IN_WEIXIN_LAYOUT;
  const prompt = typeof artifact?.prompt === "string" ? artifact.prompt : layout.prompt;
  return {
    selection: { ...structuredClone(layout), ...(prompt ? { prompt } : {}) },
    source,
    dsl: parseWeixinLayoutDsl(dsl),
    templateChecksum: version.checksum,
    templateName: template.name,
    templateVersion: version.version,
  };
}

export function parseLayoutSelection(value: unknown): PublicationLayoutSelection | undefined {
  if (!isObject(value)) return undefined;
  const mode = value.mode;
  if (!Object.values(PublicationLayoutMode).includes(mode as PublicationLayoutSelection["mode"])) {
    throw new Error("未知排版模式");
  }
  const selection: PublicationLayoutSelection = {
    mode: mode as PublicationLayoutSelection["mode"],
  };
  if (value.prompt !== undefined) {
    if (typeof value.prompt !== "string" || value.prompt.length > 4_000)
      throw new Error("排版提示词必须是 4000 字以内的文本");
    selection.prompt = value.prompt.trim();
  }
  if (value.templateId !== undefined) {
    if (typeof value.templateId !== "string" || !value.templateId.trim())
      throw new Error("模板 ID 不合法");
    selection.templateId = value.templateId;
  }
  if (value.templateVersionId !== undefined) {
    if (typeof value.templateVersionId !== "string" || !value.templateVersionId.trim())
      throw new Error("模板版本 ID 不合法");
    selection.templateVersionId = value.templateVersionId;
  }
  if (
    (selection.mode === PublicationLayoutMode.Prompt ||
      selection.mode === PublicationLayoutMode.TemplatePrompt) &&
    !selection.prompt
  ) {
    throw new Error("该排版模式必须提供排版提示词");
  }
  if (
    (selection.mode === PublicationLayoutMode.Template ||
      selection.mode === PublicationLayoutMode.TemplatePrompt) &&
    (!selection.templateId || !selection.templateVersionId)
  ) {
    throw new Error("固定模板必须选择具体版本");
  }
  return selection;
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
