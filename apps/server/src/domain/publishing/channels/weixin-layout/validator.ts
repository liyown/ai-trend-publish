import type { JsonObject } from "@trendpublish/contracts";
import { isPublicHttpUrl } from "#connectors";
import { parseObjectStorageUri } from "#storage";
import {
  WEIXIN_LAYOUT_SCHEMA_VERSION,
  WEIXIN_LAYOUT_STYLE_CATALOG,
  componentKinds,
  enumeratedStyleValues,
  weixinLayoutIdRegex,
  type WeixinLayoutComponentKind,
  type WeixinLayoutDiagnostic,
  type WeixinLayoutDsl,
} from "./types.ts";

export function parseWeixinLayoutDsl(value: unknown): WeixinLayoutDsl {
  const diagnostics = validateWeixinLayoutDsl(value);
  if (diagnostics.length) {
    throw new Error(
      diagnostics.map((item) => `${item.pointer || "/"}: ${item.message}`).join("；"),
    );
  }
  return structuredClone(value) as WeixinLayoutDsl;
}

export function validateWeixinLayoutDsl(value: unknown): WeixinLayoutDiagnostic[] {
  const diagnostics: WeixinLayoutDiagnostic[] = [];
  if (!isObject(value)) return [{ pointer: "", message: "DSL 必须是 JSON 对象" }];
  rejectUnknownKeys(
    value,
    new Set([
      "schemaVersion",
      "tokens",
      "styles",
      "components",
      "assets",
      "assetSlots",
      "constraints",
    ]),
    "",
    diagnostics,
  );
  if (value.schemaVersion !== WEIXIN_LAYOUT_SCHEMA_VERSION) {
    diagnostics.push({
      pointer: "/schemaVersion",
      message: `必须为 ${WEIXIN_LAYOUT_SCHEMA_VERSION}`,
    });
  }
  validateTokens(value.tokens, diagnostics);
  validateStyles(value.styles, diagnostics);
  validateAssets(value.assets, value.assetSlots, diagnostics);
  validateComponents(value.components, value.styles, diagnostics);
  validateStyleAssetReferences(value.styles, value.assets, value.assetSlots, diagnostics);
  validateConstraints(value.constraints, diagnostics);
  return diagnostics;
}

export function parseExternalAgentDsl(input: string): unknown {
  const trimmed = input.trim();
  if (!trimmed) throw new Error("没有可导入的 DSL");
  const fences = [...trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  if (fences.length > 1) throw new Error("只能导入一个 JSON 代码块");
  let json = trimmed;
  if (fences.length === 1) {
    const fence = fences[0]!;
    if (trimmed !== fence[0].trim()) throw new Error("代码块之外不能包含解释文字");
    json = fence[1]!.trim();
  } else if (trimmed.includes("```")) {
    throw new Error("JSON 代码块没有正确闭合");
  }
  try {
    return JSON.parse(json) as unknown;
  } catch (cause) {
    throw new Error("导入内容不是有效 JSON", { cause });
  }
}

export function isObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function validateTokens(value: unknown, diagnostics: WeixinLayoutDiagnostic[]): void {
  if (!isObject(value)) {
    diagnostics.push({ pointer: "/tokens", message: "必须是对象" });
    return;
  }
  rejectUnknownKeys(
    value,
    new Set(["colors", "fontSizes", "spacing", "sizes", "radii", "shadows"]),
    "/tokens",
    diagnostics,
  );
  validateTokenRecord(value.colors, "/tokens/colors", diagnostics, (item) => isSafeColor(item));
  for (const key of ["fontSizes", "spacing", "sizes", "radii"] as const)
    validateTokenRecord(
      value[key],
      `/tokens/${key}`,
      diagnostics,
      (item) => typeof item === "number" && Number.isFinite(item) && item >= 0 && item <= 2000,
    );
  validateTokenRecord(value.shadows, "/tokens/shadows", diagnostics, (item) =>
    isSafeStyleString(item),
  );
}

function validateTokenRecord(
  value: unknown,
  pointer: string,
  diagnostics: WeixinLayoutDiagnostic[],
  predicate: (value: unknown) => boolean,
): void {
  if (!isObject(value) || !Object.keys(value).length) {
    diagnostics.push({ pointer, message: "必须是非空对象" });
    return;
  }
  for (const [key, item] of Object.entries(value)) {
    if (!validId(key))
      diagnostics.push({
        pointer: `${pointer}/${escapePointer(key)}`,
        message: "token 名称不合法",
      });
    if (!predicate(item))
      diagnostics.push({
        pointer: `${pointer}/${escapePointer(key)}`,
        message: "token 值不安全或超出范围",
      });
  }
}

function validateStyles(value: unknown, diagnostics: WeixinLayoutDiagnostic[]): void {
  if (!isObject(value) || !Object.keys(value).length) {
    diagnostics.push({ pointer: "/styles", message: "至少需要一个样式" });
    return;
  }
  for (const [id, candidate] of Object.entries(value)) {
    const pointer = `/styles/${escapePointer(id)}`;
    if (!validId(id)) diagnostics.push({ pointer, message: "样式 ID 不合法" });
    if (!isObject(candidate)) {
      diagnostics.push({ pointer, message: "样式必须是对象" });
      continue;
    }
    rejectUnknownKeys(candidate, new Set(WEIXIN_LAYOUT_STYLE_CATALOG.root), pointer, diagnostics);
    validateStyleSection(
      candidate.box,
      WEIXIN_LAYOUT_STYLE_CATALOG.box,
      `${pointer}/box`,
      diagnostics,
    );
    validateStyleSection(
      candidate.flex,
      WEIXIN_LAYOUT_STYLE_CATALOG.flex,
      `${pointer}/flex`,
      diagnostics,
    );
    validateStyleSection(
      candidate.typography,
      WEIXIN_LAYOUT_STYLE_CATALOG.typography,
      `${pointer}/typography`,
      diagnostics,
    );
    validateStyleSection(
      candidate.border,
      WEIXIN_LAYOUT_STYLE_CATALOG.border,
      `${pointer}/border`,
      diagnostics,
    );
    validateStyleSection(
      candidate.transform,
      WEIXIN_LAYOUT_STYLE_CATALOG.transform,
      `${pointer}/transform`,
      diagnostics,
    );
    validateStyleSection(
      candidate.position,
      WEIXIN_LAYOUT_STYLE_CATALOG.position,
      `${pointer}/position`,
      diagnostics,
    );
    validateBackground(candidate.background, `${pointer}/background`, diagnostics);
    if (candidate.shadow !== undefined && !isSafeStyleString(candidate.shadow))
      diagnostics.push({ pointer: `${pointer}/shadow`, message: "阴影值不安全" });
    if (
      candidate.opacity !== undefined &&
      (typeof candidate.opacity !== "number" || candidate.opacity < 0 || candidate.opacity > 1)
    )
      diagnostics.push({ pointer: `${pointer}/opacity`, message: "透明度必须为 0-1" });
  }
}

function validateStyleSection(
  value: unknown,
  allowed: readonly string[],
  pointer: string,
  diagnostics: WeixinLayoutDiagnostic[],
): void {
  if (value === undefined) return;
  if (!isObject(value)) {
    diagnostics.push({ pointer, message: "必须是对象" });
    return;
  }
  rejectUnknownKeys(value, new Set(allowed), pointer, diagnostics);
  for (const [key, item] of Object.entries(value)) {
    if (!isSafeStylePrimitive(item)) {
      diagnostics.push({ pointer: `${pointer}/${key}`, message: "样式值不安全" });
      continue;
    }
    if (
      enumeratedStyleValues[key] &&
      (typeof item !== "string" || !enumeratedStyleValues[key]!.includes(item))
    ) {
      diagnostics.push({ pointer: `${pointer}/${key}`, message: "样式值不在允许范围内" });
    }
    if (key === "fontWeight" && (typeof item !== "number" || item < 100 || item > 900)) {
      diagnostics.push({ pointer: `${pointer}/${key}`, message: "字重必须为 100-900" });
    }
    if (
      ["scale", "rotate", "zIndex"].includes(key) &&
      (typeof item !== "number" || !Number.isFinite(item))
    ) {
      diagnostics.push({ pointer: `${pointer}/${key}`, message: "必须是数字" });
    }
  }
}

function validateBackground(
  value: unknown,
  pointer: string,
  diagnostics: WeixinLayoutDiagnostic[],
): void {
  if (value === undefined) return;
  if (!isObject(value)) {
    diagnostics.push({ pointer, message: "必须是对象" });
    return;
  }
  rejectUnknownKeys(value, new Set(WEIXIN_LAYOUT_STYLE_CATALOG.background), pointer, diagnostics);
  if (value.color !== undefined && !isSafeStyleString(value.color))
    diagnostics.push({ pointer: `${pointer}/color`, message: "背景色不安全" });
  if (value.gradient !== undefined) {
    if (
      !isObject(value.gradient) ||
      !Array.isArray(value.gradient.stops) ||
      value.gradient.stops.length < 2 ||
      value.gradient.stops.length > 8
    )
      diagnostics.push({ pointer: `${pointer}/gradient`, message: "渐变必须包含 2-8 个色标" });
    else {
      rejectUnknownKeys(
        value.gradient,
        new Set(["type", "angle", "stops"]),
        `${pointer}/gradient`,
        diagnostics,
      );
      if (value.gradient.type !== "linear" && value.gradient.type !== "radial") {
        diagnostics.push({ pointer: `${pointer}/gradient/type`, message: "渐变类型无效" });
      }
      if (
        value.gradient.angle !== undefined &&
        (typeof value.gradient.angle !== "number" ||
          !Number.isFinite(value.gradient.angle) ||
          value.gradient.angle < -360 ||
          value.gradient.angle > 360)
      ) {
        diagnostics.push({
          pointer: `${pointer}/gradient/angle`,
          message: "角度必须为 -360 至 360",
        });
      }
      for (const [index, stop] of value.gradient.stops.entries())
        if (!isObject(stop))
          diagnostics.push({
            pointer: `${pointer}/gradient/stops/${index}`,
            message: "渐变色标无效",
          });
        else {
          rejectUnknownKeys(
            stop,
            new Set(["color", "offset"]),
            `${pointer}/gradient/stops/${index}`,
            diagnostics,
          );
          if (
            !isSafeStyleString(stop.color) ||
            typeof stop.offset !== "number" ||
            stop.offset < 0 ||
            stop.offset > 100
          )
            diagnostics.push({
              pointer: `${pointer}/gradient/stops/${index}`,
              message: "渐变色标无效",
            });
        }
    }
  }
  if (value.image !== undefined) {
    if (!isObject(value.image))
      diagnostics.push({ pointer: `${pointer}/image`, message: "必须是对象" });
    else {
      rejectUnknownKeys(
        value.image,
        new Set(["assetId", "slotId", "size", "position", "repeat"]),
        `${pointer}/image`,
        diagnostics,
      );
      const references = [value.image.assetId, value.image.slotId].filter(
        (item) => typeof item === "string" && item,
      );
      if (references.length !== 1)
        diagnostics.push({
          pointer: `${pointer}/image`,
          message: "必须且只能引用一个固定素材或动态槽位",
        });
      if (
        value.image.repeat !== undefined &&
        (typeof value.image.repeat !== "string" ||
          !["no-repeat", "repeat", "repeat-x", "repeat-y"].includes(value.image.repeat))
      ) {
        diagnostics.push({ pointer: `${pointer}/image/repeat`, message: "背景重复方式无效" });
      }
      for (const key of ["size", "position"] as const)
        if (value.image[key] !== undefined && !isSafeStyleString(value.image[key]))
          diagnostics.push({
            pointer: `${pointer}/image/${key}`,
            message: "背景样式值不安全",
          });
    }
  }
}

function validateComponents(
  value: unknown,
  styles: unknown,
  diagnostics: WeixinLayoutDiagnostic[],
): void {
  if (!isObject(value) || !Object.keys(value).length) {
    diagnostics.push({ pointer: "/components", message: "至少需要一个组件" });
    return;
  }
  for (const [id, candidate] of Object.entries(value)) {
    const pointer = `/components/${escapePointer(id)}`;
    if (!validId(id)) diagnostics.push({ pointer, message: "组件 ID 不合法" });
    if (!isObject(candidate)) {
      diagnostics.push({ pointer, message: "组件必须是对象" });
      continue;
    }
    rejectUnknownKeys(candidate, new Set(["kind", "styleIds", "label"]), pointer, diagnostics);
    if (!componentKinds.includes(candidate.kind as WeixinLayoutComponentKind))
      diagnostics.push({ pointer: `${pointer}/kind`, message: "组件类型未登记" });
    if (
      candidate.label !== undefined &&
      (typeof candidate.label !== "string" || candidate.label.length > 500)
    )
      diagnostics.push({
        pointer: `${pointer}/label`,
        message: "组件标签必须是不超过 500 字符的文本",
      });
    if (!Array.isArray(candidate.styleIds))
      diagnostics.push({ pointer: `${pointer}/styleIds`, message: "必须是数组" });
    else
      for (const [index, styleId] of candidate.styleIds.entries())
        if (typeof styleId !== "string" || !isObject(styles) || !isObject(styles[styleId]))
          diagnostics.push({
            pointer: `${pointer}/styleIds/${index}`,
            message: "必须引用已登记样式",
          });
  }
}

function validateAssets(
  assets: unknown,
  slots: unknown,
  diagnostics: WeixinLayoutDiagnostic[],
): void {
  if (!Array.isArray(assets)) diagnostics.push({ pointer: "/assets", message: "必须是数组" });
  else
    for (const [index, asset] of assets.entries()) {
      const pointer = `/assets/${index}`;
      if (!isObject(asset)) {
        diagnostics.push({ pointer, message: "固定素材格式无效" });
        continue;
      }
      rejectUnknownKeys(
        asset,
        new Set(["id", "uri", "mimeType", "checksum", "alt", "role"]),
        pointer,
        diagnostics,
      );
      if (
        !validId(asset.id) ||
        typeof asset.uri !== "string" ||
        !asset.uri ||
        (!parseObjectStorageUri(asset.uri) && !isPublicHttpUrl(asset.uri)) ||
        typeof asset.mimeType !== "string" ||
        !asset.mimeType.startsWith("image/") ||
        typeof asset.checksum !== "string" ||
        !/^[a-f0-9]{64}$/.test(asset.checksum) ||
        typeof asset.alt !== "string" ||
        (asset.role !== undefined && !validId(asset.role))
      )
        diagnostics.push({ pointer, message: "固定素材格式无效" });
    }
  if (!Array.isArray(slots)) diagnostics.push({ pointer: "/assetSlots", message: "必须是数组" });
  else
    for (const [index, slot] of slots.entries()) {
      const pointer = `/assetSlots/${index}`;
      if (!isObject(slot)) {
        diagnostics.push({ pointer, message: "动态素材槽位格式无效" });
        continue;
      }
      rejectUnknownKeys(
        slot,
        new Set(["id", "description", "mediaType", "required", "aspectRatio"]),
        pointer,
        diagnostics,
      );
      if (
        !validId(slot.id) ||
        slot.mediaType !== "image" ||
        typeof slot.description !== "string" ||
        !slot.description.trim() ||
        typeof slot.required !== "boolean" ||
        (slot.aspectRatio !== undefined &&
          (typeof slot.aspectRatio !== "string" ||
            !slot.aspectRatio.trim() ||
            slot.aspectRatio.length > 64))
      )
        diagnostics.push({ pointer, message: "动态素材槽位格式无效" });
    }
  for (const [values, pointer] of [
    [assets, "/assets"],
    [slots, "/assetSlots"],
  ] as const)
    if (Array.isArray(values)) {
      const ids = values
        .map((item) => (isObject(item) ? item.id : undefined))
        .filter((item): item is string => typeof item === "string");
      if (new Set(ids).size !== ids.length) diagnostics.push({ pointer, message: "ID 不能重复" });
    }
}

function validateStyleAssetReferences(
  styles: unknown,
  assets: unknown,
  slots: unknown,
  diagnostics: WeixinLayoutDiagnostic[],
): void {
  if (!isObject(styles)) return;
  const assetIds = new Set(
    Array.isArray(assets) ? assets.filter(isObject).map((item) => item.id) : [],
  );
  const slotIds = new Set(
    Array.isArray(slots) ? slots.filter(isObject).map((item) => item.id) : [],
  );
  for (const [id, candidate] of Object.entries(styles)) {
    if (
      !isObject(candidate) ||
      !isObject(candidate.background) ||
      !isObject(candidate.background.image)
    )
      continue;
    const image = candidate.background.image;
    if (typeof image.assetId === "string" && !assetIds.has(image.assetId))
      diagnostics.push({
        pointer: `/styles/${escapePointer(id)}/background/image/assetId`,
        message: "必须引用已登记固定素材",
      });
    if (typeof image.slotId === "string" && !slotIds.has(image.slotId))
      diagnostics.push({
        pointer: `/styles/${escapePointer(id)}/background/image/slotId`,
        message: "必须引用已登记动态槽位",
      });
  }
}

function validateConstraints(value: unknown, diagnostics: WeixinLayoutDiagnostic[]): void {
  if (!isObject(value)) {
    diagnostics.push({ pointer: "/constraints", message: "必须是对象" });
    return;
  }
  rejectUnknownKeys(
    value,
    new Set(["externalLinks", "wideTableColumns", "wideTableCharacters"]),
    "/constraints",
    diagnostics,
  );
  if (value.externalLinks !== "references")
    diagnostics.push({
      pointer: "/constraints/externalLinks",
      message: "微信普通外链必须转换为 references",
    });
  boundedNumber(value.wideTableColumns, 2, 8, "/constraints/wideTableColumns", diagnostics, true);
  boundedNumber(
    value.wideTableCharacters,
    80,
    1000,
    "/constraints/wideTableCharacters",
    diagnostics,
    true,
  );
}

function rejectUnknownKeys(
  value: JsonObject,
  allowed: Set<string>,
  pointer: string,
  diagnostics: WeixinLayoutDiagnostic[],
): void {
  for (const key of Object.keys(value))
    if (!allowed.has(key))
      diagnostics.push({ pointer: `${pointer}/${escapePointer(key)}`, message: "不允许的字段" });
}

function boundedNumber(
  value: unknown,
  min: number,
  max: number,
  pointer: string,
  diagnostics: WeixinLayoutDiagnostic[],
  integer = false,
): void {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max ||
    (integer && !Number.isInteger(value))
  )
    diagnostics.push({ pointer, message: `必须是 ${min}-${max}${integer ? " 的整数" : ""}` });
}

function isSafeStylePrimitive(value: unknown): boolean {
  return typeof value === "number"
    ? Number.isFinite(value) && Math.abs(value) <= 10000
    : isSafeStyleString(value);
}

function isSafeStyleString(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 500 &&
    !/[;{}]|javascript:|expression\s*\(|@import|<\/?style|<\/?script/i.test(value) &&
    !/url\s*\(/i.test(value)
  );
}

function isSafeColor(value: unknown): boolean {
  return (
    typeof value === "string" &&
    (/^#[0-9a-f]{6}$/i.test(value) || /^rgba?\([\d\s.,%]+\)$/i.test(value))
  );
}

function validId(value: unknown): value is string {
  return typeof value === "string" && weixinLayoutIdRegex.test(value);
}

function escapePointer(value: string): string {
  return value.replaceAll("~", "~0").replaceAll("/", "~1");
}
