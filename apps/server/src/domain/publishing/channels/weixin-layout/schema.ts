import type { JsonObject } from "@trendpublish/contracts";
import {
  WEIXIN_LAYOUT_ID_PATTERN,
  WEIXIN_LAYOUT_SCHEMA_VERSION,
  componentKinds,
  enumeratedStyleValues,
  type WeixinLayoutDsl,
} from "./types.ts";

/** Authoring example only. It is never used as a publication fallback. */
export const WEIXIN_LAYOUT_SPEC_EXAMPLE: WeixinLayoutDsl = {
  schemaVersion: WEIXIN_LAYOUT_SCHEMA_VERSION,
  tokens: {
    colors: {
      text: "#202124",
      muted: "#687076",
      accent: "#176b4d",
      surface: "#f4f7f5",
      border: "#d8dfdc",
      white: "#ffffff",
    },
    fontSizes: { body: 16, title: 28, heading: 21, small: 13 },
    spacing: { xs: 6, sm: 10, block: 16, section: 28 },
    sizes: { content: 677 },
    radii: { small: 4, panel: 8 },
    shadows: { panel: "0 4px 18px rgba(0,0,0,0.08)" },
  },
  styles: {
    document: {
      box: { display: "block", width: "100%" },
      typography: { color: "$colors.text", fontSize: "$fontSizes.body", lineHeight: 1.75 },
    },
    section: { box: { margin: "0 0 $spacing.section", padding: "$spacing.block" } },
    header: {
      box: { margin: "0 0 $spacing.section", padding: "$spacing.section $spacing.block" },
      background: {
        gradient: {
          type: "linear",
          angle: 135,
          stops: [
            { color: "#ffffff", offset: 0 },
            { color: "#f4f7f5", offset: 100 },
          ],
        },
      },
      border: { radius: "$radii.panel" },
      shadow: "$shadows.panel",
    },
    title: {
      box: { margin: "0 0 $spacing.sm" },
      typography: { color: "$colors.text", fontSize: "$fontSizes.title", fontWeight: 700 },
    },
    lead: { typography: { color: "$colors.muted", lineHeight: 1.7 } },
    heading: {
      box: { margin: "$spacing.section 0 $spacing.block" },
      typography: { color: "$colors.text", fontSize: "$fontSizes.heading", fontWeight: 700 },
      border: { leftWidth: 3, leftColor: "$colors.accent" },
    },
    paragraph: {
      box: { margin: "0 0 $spacing.block" },
      typography: { color: "$colors.text", textAlign: "justify", lineHeight: 1.75 },
    },
    quote: {
      box: { margin: "0 0 $spacing.block", padding: "$spacing.sm $spacing.block" },
      typography: { color: "$colors.muted" },
      border: { leftWidth: 3, leftColor: "$colors.accent" },
      background: { color: "$colors.surface" },
    },
  },
  components: {
    document: { kind: "document", styleIds: ["document"] },
    header: { kind: "header", styleIds: ["header"] },
    title: { kind: "title", styleIds: ["title"] },
    lead: { kind: "lead", styleIds: ["lead"] },
    section: { kind: "group", styleIds: ["section"] },
    heading: { kind: "heading", styleIds: ["heading"] },
    paragraph: { kind: "paragraph", styleIds: ["paragraph"] },
    quote: { kind: "quote", styleIds: ["quote"] },
    list: { kind: "list", styleIds: ["paragraph"] },
    code: { kind: "code", styleIds: ["paragraph"] },
    table: { kind: "table", styleIds: ["paragraph"] },
    image: { kind: "image", styleIds: ["paragraph"] },
    divider: { kind: "divider", styleIds: ["paragraph"] },
  },
  assets: [],
  assetSlots: [
    {
      id: "article-accent-image",
      description: "可选的文章主题装饰图片",
      mediaType: "image",
      required: false,
      aspectRatio: "16:9",
    },
  ],
  constraints: { externalLinks: "references", wideTableColumns: 3, wideTableCharacters: 180 },
};

function closedSchemaObject(
  properties: JsonObject,
  required: string[] = [],
  description?: string,
): JsonObject {
  return {
    type: "object",
    additionalProperties: false,
    ...(required.length ? { required } : {}),
    properties,
    ...(description ? { description } : {}),
  };
}

function safeStyleStringSchema(description?: string): JsonObject {
  return {
    type: "string",
    maxLength: 500,
    description:
      description ??
      "安全的微信内联样式值，可引用 $colors/$fontSizes/$spacing/$sizes/$radii/$shadows token；禁止 CSS 声明分隔符、url()、脚本和外部样式",
  };
}

function stylePrimitiveSchema(description?: string): JsonObject {
  return {
    oneOf: [
      { type: "number", minimum: -10_000, maximum: 10_000 },
      safeStyleStringSchema(description),
    ],
  };
}

function enumSchema(key: string): JsonObject {
  return { type: "string", enum: [...(enumeratedStyleValues[key] ?? [])] };
}

function styleSectionSchema(properties: JsonObject): JsonObject {
  return closedSchemaObject(properties);
}

function tokenRecordSchema(valueSchema: JsonObject, description: string): JsonObject {
  return {
    type: "object",
    minProperties: 1,
    propertyNames: {
      pattern: WEIXIN_LAYOUT_ID_PATTERN,
      description: "名称必须以小写字母开头，只能包含小写字母、数字和连字符，最长 64 字符",
    },
    additionalProperties: valueSchema,
    description,
  };
}

const structuredStyleSchema = closedSchemaObject(
  {
    box: styleSectionSchema({
      display: enumSchema("display"),
      width: stylePrimitiveSchema(),
      minWidth: stylePrimitiveSchema(),
      maxWidth: stylePrimitiveSchema(),
      height: stylePrimitiveSchema(),
      minHeight: stylePrimitiveSchema(),
      maxHeight: stylePrimitiveSchema(),
      margin: stylePrimitiveSchema(),
      padding: stylePrimitiveSchema(),
      overflow: enumSchema("overflow"),
      boxSizing: enumSchema("boxSizing"),
    }),
    flex: styleSectionSchema({
      direction: enumSchema("direction"),
      wrap: enumSchema("wrap"),
      justify: enumSchema("justify"),
      align: enumSchema("align"),
      gap: stylePrimitiveSchema(),
    }),
    typography: styleSectionSchema({
      color: stylePrimitiveSchema(),
      fontSize: stylePrimitiveSchema(),
      fontWeight: { type: "number", minimum: 100, maximum: 900 },
      lineHeight: stylePrimitiveSchema(),
      textAlign: enumSchema("textAlign"),
      letterSpacing: stylePrimitiveSchema(),
      textDecoration: enumSchema("textDecoration"),
      wordBreak: enumSchema("wordBreak"),
      whiteSpace: enumSchema("whiteSpace"),
    }),
    border: styleSectionSchema({
      width: stylePrimitiveSchema(),
      style: enumSchema("style"),
      color: stylePrimitiveSchema(),
      radius: stylePrimitiveSchema(),
      leftWidth: stylePrimitiveSchema(),
      leftColor: stylePrimitiveSchema(),
    }),
    background: closedSchemaObject({
      color: stylePrimitiveSchema(),
      gradient: closedSchemaObject(
        {
          type: { type: "string", enum: ["linear", "radial"] },
          angle: { type: "number", minimum: -360, maximum: 360 },
          stops: {
            type: "array",
            minItems: 2,
            maxItems: 8,
            items: closedSchemaObject(
              {
                color: stylePrimitiveSchema(),
                offset: { type: "number", minimum: 0, maximum: 100 },
              },
              ["color", "offset"],
            ),
          },
        },
        ["type", "stops"],
      ),
      image: {
        ...closedSchemaObject({
          assetId: {
            type: "string",
            pattern: WEIXIN_LAYOUT_ID_PATTERN,
            description: "引用 assets 中已登记的固定素材 ID",
          },
          slotId: {
            type: "string",
            pattern: WEIXIN_LAYOUT_ID_PATTERN,
            description: "引用 assetSlots 中已登记的动态素材槽位 ID",
          },
          size: { type: "string", minLength: 1, maxLength: 500 },
          position: { type: "string", minLength: 1, maxLength: 500 },
          repeat: {
            type: "string",
            enum: ["no-repeat", "repeat", "repeat-x", "repeat-y"],
          },
        }),
        oneOf: [
          { required: ["assetId"], not: { required: ["slotId"] } },
          { required: ["slotId"], not: { required: ["assetId"] } },
        ],
        description: "必须且只能引用 assetId 或 slotId 其中一个",
      },
    }),
    shadow: safeStyleStringSchema(),
    opacity: { type: "number", minimum: 0, maximum: 1 },
    transform: styleSectionSchema({
      translateX: stylePrimitiveSchema(),
      translateY: stylePrimitiveSchema(),
      scale: { type: "number", minimum: -10_000, maximum: 10_000 },
      rotate: { type: "number", minimum: -10_000, maximum: 10_000 },
    }),
    position: styleSectionSchema({
      type: enumSchema("type"),
      top: stylePrimitiveSchema(),
      right: stylePrimitiveSchema(),
      bottom: stylePrimitiveSchema(),
      left: stylePrimitiveSchema(),
      zIndex: { type: "number", minimum: -10_000, maximum: 10_000 },
    }),
  },
  [],
  "结构化微信内联样式；所有字段均可选，不接受选择器、原始 CSS、脚本或外部样式",
);

export const WEIXIN_LAYOUT_DSL_SCHEMA: JsonObject = closedSchemaObject(
  {
    schemaVersion: { const: WEIXIN_LAYOUT_SCHEMA_VERSION },
    tokens: closedSchemaObject(
      {
        colors: tokenRecordSchema(
          {
            type: "string",
            pattern: "^(#[0-9a-fA-F]{6}|rgba?\\([0-9\\s.,%]+\\))$",
          },
          "命名颜色；值只能是六位十六进制或 rgb/rgba 颜色",
        ),
        fontSizes: tokenRecordSchema({ type: "number", minimum: 0, maximum: 2000 }, "命名字号数值"),
        spacing: tokenRecordSchema({ type: "number", minimum: 0, maximum: 2000 }, "命名间距数值"),
        sizes: tokenRecordSchema(
          { type: "number", minimum: 0, maximum: 2000 },
          "命名尺寸数值；字段名固定为 sizes，不使用 widths 或 heights",
        ),
        radii: tokenRecordSchema({ type: "number", minimum: 0, maximum: 2000 }, "命名圆角数值"),
        shadows: tokenRecordSchema(safeStyleStringSchema(), "命名阴影值"),
      },
      ["colors", "fontSizes", "spacing", "sizes", "radii", "shadows"],
      "六类 token 均为必填非空对象，名称遵循统一 ID 规则",
    ),
    styles: {
      type: "object",
      minProperties: 1,
      propertyNames: { pattern: WEIXIN_LAYOUT_ID_PATTERN },
      additionalProperties: structuredStyleSchema,
      description:
        "样式 ID 可自由命名，但必须以小写字母开头，只包含小写字母、数字和连字符；不是示例名称枚举",
    },
    components: {
      type: "object",
      minProperties: 1,
      propertyNames: { pattern: WEIXIN_LAYOUT_ID_PATTERN },
      additionalProperties: closedSchemaObject(
        {
          kind: { type: "string", enum: [...componentKinds] },
          styleIds: {
            type: "array",
            items: {
              type: "string",
              pattern: WEIXIN_LAYOUT_ID_PATTERN,
              description: "必须引用 styles 中已登记的样式 ID",
            },
          },
          label: { type: "string", maxLength: 500 },
        },
        ["kind", "styleIds"],
      ),
      description:
        "组件 ID 可自由命名并遵循统一 ID 规则；kind 必须来自登记的语义类型，组件 ID 不是 kind 枚举",
    },
    assets: {
      type: "array",
      items: closedSchemaObject(
        {
          id: { type: "string", pattern: WEIXIN_LAYOUT_ID_PATTERN },
          uri: { type: "string", minLength: 1 },
          mimeType: { type: "string", pattern: "^image/" },
          checksum: { type: "string", pattern: "^[a-f0-9]{64}$" },
          alt: { type: "string" },
          role: {
            type: "string",
            pattern: WEIXIN_LAYOUT_ID_PATTERN,
            description:
              "可选的素材语义用途，例如 hero-banner、paper-texture 或 section-decoration",
          },
        },
        ["id", "uri", "mimeType", "checksum", "alt"],
      ),
      description: "模板版本冻结的内部图片资源；每个 id 必须唯一",
    },
    assetSlots: {
      type: "array",
      items: closedSchemaObject(
        {
          id: { type: "string", pattern: WEIXIN_LAYOUT_ID_PATTERN },
          description: { type: "string", minLength: 1 },
          mediaType: { const: "image" },
          required: { type: "boolean" },
          aspectRatio: {
            type: "string",
            minLength: 1,
            maxLength: 64,
            description: "可选宽高比，例如 16:9 或 1:1",
          },
        },
        ["id", "description", "mediaType", "required"],
      ),
      description:
        "每篇文章由内容素材或生成工具填充的动态图片槽位；这里声明槽位，运行时布局计划通过 assetBindings 绑定素材；每个 id 必须唯一",
    },
    constraints: closedSchemaObject(
      {
        externalLinks: { const: "references" },
        wideTableColumns: { type: "integer", minimum: 2, maximum: 8 },
        wideTableCharacters: { type: "integer", minimum: 80, maximum: 1000 },
      },
      ["externalLinks", "wideTableColumns", "wideTableCharacters"],
      "微信普通外链和移动端宽表格的确定性限制",
    ),
  },
  ["schemaVersion", "tokens", "styles", "components", "assets", "assetSlots", "constraints"],
  "微信公众号图文固定排版 DSL v2 的完整 Schema",
);
