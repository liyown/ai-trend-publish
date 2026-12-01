import type {
  ArticleAssetNode,
  ArticleBlockNode,
  ArticleInlineNode,
  ContentAsset,
  ContentPackage,
  EvidenceUnit,
  JsonObject,
  MaterialReference,
  PublicationLayoutSelection,
} from "@trendpublish/contracts";
import { fingerprint } from "@trendpublish/runtime";
import { articleAssetUri, escapeHtmlAttribute } from "../rendering/article-html-renderer.ts";

export const WEIXIN_LAYOUT_SCHEMA_VERSION = "weixin-html-layout.v2" as const;
export const WEIXIN_LAYOUT_COMPILER_VERSION = "2" as const;
export const WEIXIN_LAYOUT_TEMPLATE_KIND = "weixin-html-layout" as const;
export const WEIXIN_TEMPLATE_AUTHORING_PROMPT_VERSION = "weixin-layout-authoring.v2" as const;
export const WEIXIN_HTML_SPEC_VERSION = "weixin-html-spec.v2" as const;
export const WEIXIN_HTML_MAX_BYTES = 2 * 1024 * 1024;

const componentKinds = [
  "document",
  "header",
  "group",
  "decoration",
  "title",
  "lead",
  "paragraph",
  "heading",
  "highlight",
  "quote",
  "list",
  "code",
  "table",
  "image",
  "divider",
  "references",
] as const;
export type WeixinLayoutComponentKind = (typeof componentKinds)[number];

export const WEIXIN_LAYOUT_ID_PATTERN = "^[a-z][a-z0-9-]{0,63}$" as const;
const weixinLayoutIdRegex = new RegExp(WEIXIN_LAYOUT_ID_PATTERN);

export interface WeixinTemplateAsset {
  id: string;
  uri: string;
  mimeType: string;
  checksum: string;
  alt: string;
  role?: string;
}

export interface WeixinAssetSlot {
  id: string;
  description: string;
  mediaType: "image";
  required: boolean;
  aspectRatio?: string;
}

export interface WeixinStructuredStyle {
  box?: {
    display?: "block" | "inline-block" | "flex" | "inline-flex" | "none";
    width?: string | number;
    minWidth?: string | number;
    maxWidth?: string | number;
    height?: string | number;
    minHeight?: string | number;
    maxHeight?: string | number;
    margin?: string | number;
    padding?: string | number;
    overflow?: "visible" | "hidden" | "auto";
    boxSizing?: "border-box" | "content-box";
  };
  flex?: {
    direction?: "row" | "column";
    wrap?: "nowrap" | "wrap";
    justify?: "flex-start" | "center" | "flex-end" | "space-between" | "space-around";
    align?: "stretch" | "flex-start" | "center" | "flex-end";
    gap?: string | number;
  };
  typography?: {
    color?: string;
    fontSize?: string | number;
    fontWeight?: number;
    lineHeight?: string | number;
    textAlign?: "left" | "center" | "right" | "justify";
    letterSpacing?: string | number;
    textDecoration?: "none" | "underline" | "line-through";
    wordBreak?: "normal" | "break-all" | "break-word";
    whiteSpace?: "normal" | "pre-wrap" | "nowrap";
  };
  border?: {
    width?: string | number;
    style?: "none" | "solid" | "dashed" | "dotted";
    color?: string;
    radius?: string | number;
    leftWidth?: string | number;
    leftColor?: string;
  };
  background?: {
    color?: string;
    gradient?: {
      type: "linear" | "radial";
      angle?: number;
      stops: Array<{ color: string; offset: number }>;
    };
    image?: {
      assetId?: string;
      slotId?: string;
      size?: string;
      position?: string;
      repeat?: "no-repeat" | "repeat" | "repeat-x" | "repeat-y";
    };
  };
  shadow?: string;
  opacity?: number;
  transform?: {
    translateX?: string | number;
    translateY?: string | number;
    scale?: number;
    rotate?: number;
  };
  position?: {
    type?: "static" | "relative" | "absolute";
    top?: string | number;
    right?: string | number;
    bottom?: string | number;
    left?: string | number;
    zIndex?: number;
  };
}

export interface WeixinLayoutDsl {
  schemaVersion: typeof WEIXIN_LAYOUT_SCHEMA_VERSION;
  tokens: {
    colors: Record<string, string>;
    fontSizes: Record<string, number>;
    spacing: Record<string, number>;
    sizes: Record<string, number>;
    radii: Record<string, number>;
    shadows: Record<string, string>;
  };
  styles: Record<string, WeixinStructuredStyle>;
  components: Record<
    string,
    { kind: WeixinLayoutComponentKind; styleIds: string[]; label?: string }
  >;
  assets: WeixinTemplateAsset[];
  assetSlots: WeixinAssetSlot[];
  constraints: {
    externalLinks: "references";
    wideTableColumns: number;
    wideTableCharacters: number;
  };
}

export type WeixinLayoutNode =
  | { type: "group"; componentId: string; children: WeixinLayoutNode[] }
  | { type: "content"; nodeId: string; componentId: string };

export interface WeixinLayoutPlan {
  root: WeixinLayoutNode;
  assetBindings: Record<string, string>;
}

export interface WeixinLayoutDiagnostic {
  pointer: string;
  message: string;
}

export interface WeixinLayoutRender {
  mode: "prompt_only" | "prompt_with_dsl";
  renderId: string;
  html: string;
  contentAssetIds: string[];
  diagnostics: WeixinLayoutDiagnostic[];
  componentUsage: Record<string, number>;
  layoutPlan?: WeixinLayoutPlan;
  templateChecksum: string;
  compilerVersion: typeof WEIXIN_LAYOUT_COMPILER_VERSION;
}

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

export const WEIXIN_LAYOUT_COMPONENT_CATALOG = componentKinds.map((kind) => ({
  kind,
  container: ["document", "header", "group", "decoration"].includes(kind),
}));

export const WEIXIN_LAYOUT_STYLE_CATALOG = {
  box: [
    "display",
    "width",
    "minWidth",
    "maxWidth",
    "height",
    "minHeight",
    "maxHeight",
    "margin",
    "padding",
    "overflow",
    "boxSizing",
  ],
  flex: ["direction", "wrap", "justify", "align", "gap"],
  typography: [
    "color",
    "fontSize",
    "fontWeight",
    "lineHeight",
    "textAlign",
    "letterSpacing",
    "textDecoration",
    "wordBreak",
    "whiteSpace",
  ],
  border: ["width", "style", "color", "radius", "leftWidth", "leftColor"],
  background: ["color", "gradient", "image"],
  transform: ["translateX", "translateY", "scale", "rotate"],
  position: ["type", "top", "right", "bottom", "left", "zIndex"],
  root: [
    "box",
    "flex",
    "typography",
    "border",
    "background",
    "shadow",
    "opacity",
    "transform",
    "position",
  ],
} as const;

const enumeratedStyleValues: Record<string, readonly string[]> = {
  display: ["block", "inline-block", "flex", "inline-flex", "none"],
  overflow: ["visible", "hidden", "auto"],
  boxSizing: ["border-box", "content-box"],
  direction: ["row", "column"],
  wrap: ["nowrap", "wrap"],
  justify: ["flex-start", "center", "flex-end", "space-between", "space-around"],
  align: ["stretch", "flex-start", "center", "flex-end"],
  textAlign: ["left", "center", "right", "justify"],
  textDecoration: ["none", "underline", "line-through"],
  wordBreak: ["normal", "break-all", "break-word"],
  whiteSpace: ["normal", "pre-wrap", "nowrap"],
  style: ["none", "solid", "dashed", "dotted"],
  type: ["static", "relative", "absolute"],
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

export function createAdaptiveWeixinLayoutPlan(
  contentPackage: Pick<ContentPackage, "document">,
  dsl: WeixinLayoutDsl,
): WeixinLayoutPlan {
  const rootComponent = firstComponent(dsl, "document") ?? firstComponent(dsl, "group");
  if (!rootComponent) throw new Error("模板缺少 document 或 group 根组件");
  const children = contentPackage.document.root.children.map((node) => ({
    type: "content" as const,
    nodeId: node.id,
    componentId: firstCompatibleComponent(dsl, roleForNode(node)),
  }));
  return { root: { type: "group", componentId: rootComponent, children }, assetBindings: {} };
}

export async function compileWeixinLayout(input: {
  contentPackage: ContentPackage;
  destinationId: string;
  strategy: PublicationLayoutSelection;
  dsl: WeixinLayoutDsl;
  templateChecksum: string;
  layoutPlan: WeixinLayoutPlan;
  additionalAssets?: ContentAsset[];
}): Promise<WeixinLayoutRender> {
  const dsl = parseWeixinLayoutDsl(input.dsl);
  validateLayoutPlan(input.contentPackage, dsl, input.layoutPlan, input.additionalAssets ?? []);
  const templateAssets = dsl.assets.map(templateAssetToContentAsset);
  const allAssets = [
    ...input.contentPackage.assets,
    ...templateAssets,
    ...(input.additionalAssets ?? []),
  ];
  const context = createRenderContext(
    input.contentPackage,
    dsl,
    allAssets,
    input.layoutPlan.assetBindings,
  );
  const nodes = new Map(input.contentPackage.document.root.children.map((node) => [node.id, node]));
  const rendered = new Map<WeixinLayoutNode, string>();
  const stack: Array<{ node: WeixinLayoutNode; visited: boolean }> = [
    { node: input.layoutPlan.root, visited: false },
  ];
  while (stack.length) {
    const frame = stack.pop()!;
    if (!frame.visited && frame.node.type === "group") {
      stack.push({ node: frame.node, visited: true });
      for (let index = frame.node.children.length - 1; index >= 0; index -= 1) {
        stack.push({ node: frame.node.children[index]!, visited: false });
      }
      continue;
    }
    const component = dsl.components[frame.node.componentId]!;
    context.componentUsage[frame.node.componentId] =
      (context.componentUsage[frame.node.componentId] ?? 0) + 1;
    if (frame.node.type === "content") {
      rendered.set(frame.node, renderBlock(nodes.get(frame.node.nodeId)!, component, context));
      continue;
    }
    const childrenHtml = frame.node.children.map((child) => rendered.get(child) ?? "").join("\n");
    rendered.set(
      frame.node,
      renderGroup(component.kind, componentStyle(component, context), childrenHtml, context),
    );
  }
  let html = rendered.get(input.layoutPlan.root) ?? "";
  if (context.references.length) html += renderReferences(context);
  assertCompiledHtml(html);
  const checksum = await fingerprint({
    packageChecksum: input.contentPackage.checksum,
    destinationId: input.destinationId,
    strategy: input.strategy,
    templateChecksum: input.templateChecksum,
    dslChecksum: await fingerprint(dsl),
    layoutPlan: input.layoutPlan,
    compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
  });
  return {
    mode: "prompt_with_dsl",
    renderId: `render_${checksum.slice(0, 32)}`,
    html,
    contentAssetIds: [...context.contentAssetIds],
    diagnostics: context.diagnostics,
    componentUsage: context.componentUsage,
    layoutPlan: structuredClone(input.layoutPlan),
    templateChecksum: input.templateChecksum,
    compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
  };
}

export async function checkpointWeixinHtml(input: {
  contentPackage: ContentPackage;
  destinationId: string;
  strategy: PublicationLayoutSelection;
  templateChecksum: string;
  contentHtml: string;
  availableAssets?: ContentAsset[];
}): Promise<WeixinLayoutRender> {
  if (typeof input.contentHtml !== "string" || !input.contentHtml.trim()) {
    throw new Error("微信 HTML 不能为空");
  }
  const bytes = new TextEncoder().encode(input.contentHtml).byteLength;
  if (bytes > WEIXIN_HTML_MAX_BYTES) throw new Error("微信 HTML 超过 2MB 体积边界");
  const contentAssetIds = extractAssetIds(input.contentHtml);
  const checksum = await fingerprint({
    packageChecksum: input.contentPackage.checksum,
    destinationId: input.destinationId,
    strategy: input.strategy,
    templateChecksum: input.templateChecksum,
    html: input.contentHtml,
    contentAssetIds,
    compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
  });
  return {
    mode: "prompt_only",
    renderId: `render_${checksum.slice(0, 32)}`,
    html: input.contentHtml,
    contentAssetIds,
    diagnostics: [],
    componentUsage: {},
    templateChecksum: input.templateChecksum,
    compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
  };
}

export function templateAssetToContentAsset(asset: WeixinTemplateAsset): ContentAsset {
  return {
    id: asset.id,
    mediaType: "image",
    source: { uri: asset.uri },
    mimeType: asset.mimeType,
    checksum: asset.checksum,
    alt: asset.alt,
    metadata: {
      templateAsset: true,
      ...(asset.role ? { templateRole: asset.role } : {}),
    },
  };
}

export function buildWeixinRepairPrompt(
  input: string,
  diagnostics: WeixinLayoutDiagnostic[],
): string {
  return [
    `请修复以下 ${WEIXIN_LAYOUT_SCHEMA_VERSION} DSL。只返回纯 JSON，不要解释。`,
    "诊断（JSON Pointer）：",
    ...diagnostics.map((item) => `- ${item.pointer || "/"}: ${item.message}`),
    "原 DSL：",
    input,
  ].join("\n");
}

/** Synthetic fixture used only to prove template coverage before saving a version. */
export function createWeixinLayoutCoveragePackage(): ContentPackage {
  const title = "一份覆盖长标题、引用、列表、代码、宽表格与多图场景的微信公众号排版样稿";
  return {
    schemaVersion: "content-package.v5",
    id: "weixin-layout-coverage",
    checksum: "coverage-fixture-v2",
    source: {
      format: "article-markdown.v1",
      title,
      digest: "验证移动端常见结构。",
      bodyMarkdown: "coverage",
    },
    document: {
      schemaVersion: "article-document.v1",
      title,
      digest: "用于验证模板的层级、分块、留白、背景和复杂正文组件。",
      root: {
        id: "coverage-root",
        type: "root",
        children: [
          {
            id: "coverage-heading",
            type: "heading",
            depth: 2,
            children: [{ id: "coverage-heading-text", type: "text", text: title }],
          },
          {
            id: "coverage-lead",
            type: "paragraph",
            children: [
              {
                id: "coverage-lead-text",
                type: "text",
                text: "这是一段较长导语，用来观察中文正文的行高、段间距与重点层级。",
              },
            ],
          },
          {
            id: "coverage-quote",
            type: "blockquote",
            children: [
              {
                id: "coverage-quote-p",
                type: "paragraph",
                children: [
                  {
                    id: "coverage-quote-t",
                    type: "text",
                    text: "好的排版不改变内容，只让结构更容易理解。",
                  },
                ],
              },
            ],
          },
          {
            id: "coverage-list",
            type: "list",
            ordered: false,
            items: [
              {
                id: "coverage-li-1",
                children: [
                  {
                    id: "coverage-li-p-1",
                    type: "paragraph",
                    children: [{ id: "coverage-li-t-1", type: "text", text: "列表项目一" }],
                  },
                ],
              },
              {
                id: "coverage-li-2",
                children: [
                  {
                    id: "coverage-li-p-2",
                    type: "paragraph",
                    children: [{ id: "coverage-li-t-2", type: "text", text: "列表项目二" }],
                  },
                ],
              },
            ],
          },
          {
            id: "coverage-code",
            type: "code",
            language: "typescript",
            text: "const layout = await render();",
          },
          {
            id: "coverage-table",
            type: "table",
            align: ["left", "left", "left", "left"],
            header: [
              [{ id: "h1", type: "text", text: "项目" }],
              [{ id: "h2", type: "text", text: "说明" }],
              [{ id: "h3", type: "text", text: "状态" }],
              [{ id: "h4", type: "text", text: "备注" }],
            ],
            rows: [
              [
                [{ id: "c1", type: "text", text: "布局" }],
                [{ id: "c2", type: "text", text: "宽表格移动端降级" }],
                [{ id: "c3", type: "text", text: "完成" }],
                [{ id: "c4", type: "text", text: "内容较长用于触发阈值" }],
              ],
            ],
          },
          {
            id: "coverage-image-1",
            type: "paragraph",
            children: [
              {
                id: "coverage-asset-node-1",
                type: "asset",
                assetId: "coverage-asset-1",
                alt: "样稿图片一",
              },
            ],
          },
          {
            id: "coverage-image-2",
            type: "paragraph",
            children: [
              {
                id: "coverage-asset-node-2",
                type: "asset",
                assetId: "coverage-asset-2",
                alt: "样稿图片二",
              },
            ],
          },
        ],
      },
    },
    evidence: [],
    materials: [],
    assets: ["coverage-asset-1", "coverage-asset-2"].map((id) => ({
      id,
      mediaType: "image" as const,
      source: { uri: `https://example.invalid/${id}.jpg` },
      mimeType: "image/jpeg",
      checksum: id.padEnd(64, "0").slice(0, 64),
      alt: id,
    })),
    identity: {
      id: "coverage",
      name: "组件覆盖样稿",
      positioning: "模板测试",
      audience: "运营人员",
      tone: "清晰",
      revision: 1,
    },
    build: { sourceHash: "coverage", compilerVersion: "2" },
    quality: { reportId: "coverage", policyVersion: "2", warnings: [] },
    origin: { jobId: "coverage", planId: "coverage", planRevision: 1 },
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

type DocumentBlock = ArticleBlockNode<ArticleAssetNode>;
type DocumentInline = ArticleInlineNode<ArticleAssetNode>;

interface RenderContext {
  dsl: WeixinLayoutDsl;
  title: string;
  digest: string;
  assets: Map<string, ContentAsset>;
  evidence: Map<string, EvidenceUnit>;
  materials: Map<string, MaterialReference>;
  bindings: Record<string, string>;
  contentAssetIds: Set<string>;
  references: Array<{ url: string; label: string }>;
  referenceNumbers: Map<string, number>;
  diagnostics: WeixinLayoutDiagnostic[];
  componentUsage: Record<string, number>;
}

function createRenderContext(
  contentPackage: ContentPackage,
  dsl: WeixinLayoutDsl,
  assets: ContentAsset[],
  bindings: Record<string, string>,
): RenderContext {
  return {
    dsl,
    title: contentPackage.document.title,
    digest: contentPackage.document.digest,
    assets: new Map(assets.map((asset) => [asset.id, asset])),
    evidence: new Map(contentPackage.evidence.map((item) => [item.id, item])),
    materials: new Map(contentPackage.materials.map((item) => [item.id, item])),
    bindings,
    contentAssetIds: new Set(),
    references: [],
    referenceNumbers: new Map(),
    diagnostics: [],
    componentUsage: {},
  };
}

function renderGroup(
  kind: WeixinLayoutComponentKind,
  css: string,
  children: string,
  context: RenderContext,
): string {
  if (kind === "header") {
    const titleId = firstComponent(context.dsl, "title");
    const leadId = firstComponent(context.dsl, "lead");
    if (titleId) context.componentUsage[titleId] = (context.componentUsage[titleId] ?? 0) + 1;
    if (leadId) context.componentUsage[leadId] = (context.componentUsage[leadId] ?? 0) + 1;
    const titleStyle = titleId ? componentStyle(context.dsl.components[titleId]!, context) : "";
    const leadStyle = leadId ? componentStyle(context.dsl.components[leadId]!, context) : "";
    return `<header style="${escapeHtmlAttribute(css)}"><h1 style="${escapeHtmlAttribute(titleStyle)}">${escapeHtml(decodeHtmlText(context.title))}</h1><p style="${escapeHtmlAttribute(leadStyle)}">${escapeHtml(decodeHtmlText(context.digest))}</p>${children}</header>`;
  }
  const tag = kind === "decoration" ? "aside" : "section";
  return `<${tag} style="${escapeHtmlAttribute(css)}">${children}</${tag}>`;
}

function renderBlock(
  node: DocumentBlock,
  component: WeixinLayoutDsl["components"][string],
  context: RenderContext,
): string {
  const css = componentStyle(component, context);
  switch (node.type) {
    case "heading": {
      const level = Math.min(4, Math.max(2, node.depth));
      return `<h${level} style="${escapeHtmlAttribute(css)}">${renderInlines(node.children, context)}</h${level}>`;
    }
    case "paragraph":
      if (node.children.length === 1 && node.children[0]?.type === "asset") {
        return renderImage(node.children[0], css, context);
      }
      return `<p style="${escapeHtmlAttribute(css)}">${renderInlines(node.children, context)}</p>`;
    case "blockquote":
      return `<blockquote style="${escapeHtmlAttribute(css)}">${node.children.map((child) => renderNestedBlock(child, context)).join("\n")}</blockquote>`;
    case "list": {
      const tag = node.ordered ? "ol" : "ul";
      return `<${tag} style="${escapeHtmlAttribute(css)}">${node.items.map((item) => `<li>${item.children.map((child) => renderNestedBlock(child, context)).join("\n")}</li>`).join("")}</${tag}>`;
    }
    case "code":
      return `<pre style="${escapeHtmlAttribute(css)}"><code>${escapeHtml(node.text)}</code></pre>`;
    case "table":
      return renderTable(node, css, context);
    case "thematic-break":
      return `<hr style="${escapeHtmlAttribute(css)}">`;
    case "html":
      throw new Error(`微信固定 DSL 不接受原始 HTML 节点 ${node.id}`);
  }
}

function renderNestedBlock(node: DocumentBlock, context: RenderContext): string {
  const id = firstCompatibleComponent(context.dsl, roleForNode(node));
  return renderBlock(node, context.dsl.components[id]!, context);
}

function renderTable(
  node: Extract<DocumentBlock, { type: "table" }>,
  css: string,
  context: RenderContext,
): string {
  const characters = [...node.header, ...node.rows.flat()].reduce(
    (sum, cell) => sum + inlineText(cell).length,
    0,
  );
  const wide =
    node.header.length > context.dsl.constraints.wideTableColumns ||
    characters > context.dsl.constraints.wideTableCharacters;
  if (wide) {
    context.diagnostics.push({
      pointer: `/document/nodes/${node.id}`,
      message: "宽表格已降级为纵向信息组",
    });
    return node.rows
      .map(
        (row) =>
          `<section style="${escapeHtmlAttribute(css)}">${row.map((cell, index) => `<p><strong>${renderInlines(node.header[index] ?? [], context)}：</strong>${renderInlines(cell, context)}</p>`).join("")}</section>`,
      )
      .join("\n");
  }
  const header = node.header.map((cell) => `<th>${renderInlines(cell, context)}</th>`).join("");
  const rows = node.rows
    .map(
      (row) => `<tr>${row.map((cell) => `<td>${renderInlines(cell, context)}</td>`).join("")}</tr>`,
    )
    .join("");
  return `<table style="${escapeHtmlAttribute(css)}"><thead><tr>${header}</tr></thead><tbody>${rows}</tbody></table>`;
}

function renderImage(node: ArticleAssetNode, css: string, context: RenderContext): string {
  const asset = context.assets.get(node.assetId);
  if (!asset) throw new Error(`文章引用了不存在的素材 ${node.assetId}`);
  context.contentAssetIds.add(asset.id);
  return `<figure style="${escapeHtmlAttribute(css)}"><img src="${escapeHtmlAttribute(articleAssetUri(asset.id))}" alt="${escapeHtmlAttribute(node.alt || asset.alt || "")}" style="width:100%;height:auto;display:block">${node.caption ? `<figcaption>${escapeHtml(decodeHtmlText(node.caption))}</figcaption>` : ""}</figure>`;
}

function renderInlines(nodes: DocumentInline[], context: RenderContext): string {
  return nodes.map((node) => renderInline(node, context)).join("");
}

function renderInline(node: DocumentInline, context: RenderContext): string {
  switch (node.type) {
    case "text":
      return escapeHtml(decodeHtmlText(node.text));
    case "strong":
      return `<strong>${renderInlines(node.children, context)}</strong>`;
    case "emphasis":
      return `<em>${renderInlines(node.children, context)}</em>`;
    case "strikethrough":
      return `<s>${renderInlines(node.children, context)}</s>`;
    case "inline-code":
      return `<code>${escapeHtml(node.text)}</code>`;
    case "line-break":
      return "<br>";
    case "link": {
      const label = renderInlines(node.children, context);
      const url = safeHttpUrl(node.href);
      if (!url) return label;
      return isWeixinAllowedLink(url)
        ? `<a href="${escapeHtmlAttribute(url)}">${label}</a>`
        : `${label}${referenceMarker(url, inlineText(node.children), context)}`;
    }
    case "citation": {
      const evidence = context.evidence.get(node.evidenceId);
      if (!evidence) throw new Error(`文章引用了不存在的证据 ${node.evidenceId}`);
      const material = context.materials.get(evidence.materialId);
      if (!material)
        throw new Error(`证据 ${evidence.id} 引用了不存在的素材 ${evidence.materialId}`);
      const url = material.sourceUrl ? safeHttpUrl(material.sourceUrl) : null;
      return `${escapeHtml(node.label)}${url ? referenceMarker(url, material.title, context) : ""}`;
    }
    case "asset":
      throw new Error(`图片节点 ${node.id} 必须独占一个段落`);
    case "remote-image":
      throw new Error(`微信固定 DSL 不接受远程图片节点 ${node.id}`);
  }
}

function referenceMarker(url: string, label: string, context: RenderContext): string {
  let number = context.referenceNumbers.get(url);
  if (!number) {
    number = context.references.length + 1;
    context.referenceNumbers.set(url, number);
    context.references.push({ url, label: label || url });
  }
  return `<sup>[${number}]</sup>`;
}

function renderReferences(context: RenderContext): string {
  const componentId = firstComponent(context.dsl, "references");
  const css = componentId ? componentStyle(context.dsl.components[componentId]!, context) : "";
  if (componentId) {
    context.componentUsage[componentId] = (context.componentUsage[componentId] ?? 0) + 1;
  }
  return `<section style="${escapeHtmlAttribute(css)}"><h3>参考资料</h3>${context.references.map((reference, index) => `<p>[${index + 1}] ${escapeHtml(reference.label)}<br><span>${escapeHtml(reference.url)}</span></p>`).join("")}</section>`;
}

function validateLayoutPlan(
  contentPackage: Pick<ContentPackage, "document" | "assets">,
  dsl: WeixinLayoutDsl,
  plan: WeixinLayoutPlan,
  additionalAssets: ContentAsset[],
): void {
  if (!isObject(plan) || !isObject(plan.root) || !isObject(plan.assetBindings)) {
    throw new Error("布局计划必须包含 root 和 assetBindings");
  }
  const expected = contentPackage.document.root.children.map((node) => node.id);
  const actual: string[] = [];
  const stack: Array<{ node: unknown; pointer: string }> = [{ node: plan.root, pointer: "/root" }];
  const seen = new Set<object>();
  while (stack.length) {
    const { node, pointer } = stack.pop()!;
    if (!isObject(node)) throw new Error(`布局计划 ${pointer} 必须是对象`);
    if (seen.has(node)) throw new Error(`布局计划 ${pointer} 包含循环引用`);
    seen.add(node);
    if (node.type === "content") {
      if (typeof node.nodeId !== "string" || !node.nodeId)
        throw new Error(`布局计划 ${pointer}/nodeId 不能为空`);
      if (typeof node.componentId !== "string" || !node.componentId)
        throw new Error(`布局计划 ${pointer}/componentId 不能为空`);
      actual.push(node.nodeId);
      const component = dsl.components[node.componentId];
      if (!component) throw new Error(`布局计划 ${pointer} 引用了未知组件 ${node.componentId}`);
      const contentNode = contentPackage.document.root.children.find(
        (item) => item.id === node.nodeId,
      );
      if (contentNode && !componentSupportsRole(component.kind, roleForNode(contentNode))) {
        throw new Error(
          `布局计划 ${pointer} 的 ${component.kind} 组件不支持 ${roleForNode(contentNode)} 节点`,
        );
      }
      continue;
    }
    if (node.type !== "group" || !Array.isArray(node.children))
      throw new Error(`布局计划 ${pointer} 必须是 group 或 content`);
    if (typeof node.componentId !== "string" || !node.componentId)
      throw new Error(`布局计划 ${pointer}/componentId 不能为空`);
    const component = dsl.components[node.componentId];
    if (!component || !isContainerKind(component.kind))
      throw new Error(`布局计划 ${pointer} 必须引用容器组件`);
    for (let index = node.children.length - 1; index >= 0; index -= 1) {
      stack.push({ node: node.children[index], pointer: `${pointer}/children/${index}` });
    }
  }
  const duplicate = actual.filter((id, index) => actual.indexOf(id) !== index);
  const missing = expected.filter((id) => !actual.includes(id));
  const unknown = actual.filter((id) => !expected.includes(id));
  if (missing.length) throw new Error(`布局计划缺少正文节点：${missing.join("、")}`);
  if (duplicate.length)
    throw new Error(`布局计划重复使用正文节点：${[...new Set(duplicate)].join("、")}`);
  if (unknown.length)
    throw new Error(`布局计划包含未知正文节点：${[...new Set(unknown)].join("、")}`);
  if (actual.some((id, index) => id !== expected[index]))
    throw new Error("布局计划中的正文节点顺序与内容包不一致");
  const assets = new Set(
    [
      ...contentPackage.assets,
      ...dsl.assets.map(templateAssetToContentAsset),
      ...additionalAssets,
    ].map((asset) => asset.id),
  );
  const slots = new Map(dsl.assetSlots.map((slot) => [slot.id, slot]));
  for (const key of Object.keys(plan.assetBindings)) {
    if (!slots.has(key)) throw new Error(`布局计划绑定了未知动态素材槽位 ${key}`);
    if (!assets.has(plan.assetBindings[key]!))
      throw new Error(`动态素材槽位 ${key} 引用了不存在的素材`);
  }
  for (const slot of dsl.assetSlots) {
    if (slot.required && !plan.assetBindings[slot.id])
      throw new Error(`动态素材槽位 ${slot.id} 必须绑定素材`);
  }
}

function firstCompatibleComponent(dsl: WeixinLayoutDsl, role: WeixinLayoutComponentKind): string {
  const entry = Object.entries(dsl.components).find(([, component]) =>
    componentSupportsRole(component.kind, role),
  );
  if (!entry) throw new Error(`模板没有可用于 ${role} 的组件`);
  return entry[0];
}

function firstComponent(dsl: WeixinLayoutDsl, kind: WeixinLayoutComponentKind): string | undefined {
  return Object.entries(dsl.components).find(([, component]) => component.kind === kind)?.[0];
}

function roleForNode(node: DocumentBlock): WeixinLayoutComponentKind {
  if (node.type === "heading") return "heading";
  if (node.type === "blockquote") return "quote";
  if (node.type === "list") return "list";
  if (node.type === "code") return "code";
  if (node.type === "table") return "table";
  if (node.type === "thematic-break") return "divider";
  if (node.type === "paragraph" && node.children.length === 1 && node.children[0]?.type === "asset")
    return "image";
  return "paragraph";
}

function componentSupportsRole(
  kind: WeixinLayoutComponentKind,
  role: WeixinLayoutComponentKind,
): boolean {
  if (kind === role) return true;
  return role === "paragraph" && kind === "highlight";
}

function isContainerKind(kind: WeixinLayoutComponentKind): boolean {
  return kind === "document" || kind === "header" || kind === "group" || kind === "decoration";
}

function componentStyle(
  component: WeixinLayoutDsl["components"][string],
  context: RenderContext,
): string {
  const merged: WeixinStructuredStyle = {};
  for (const styleId of component.styleIds) mergeStyle(merged, context.dsl.styles[styleId]!);
  return compileStructuredStyle(merged, context);
}

function mergeStyle(target: WeixinStructuredStyle, source: WeixinStructuredStyle): void {
  for (const key of [
    "box",
    "flex",
    "typography",
    "border",
    "background",
    "transform",
    "position",
  ] as const) {
    if (source[key])
      target[key] = { ...(target[key] as object | undefined), ...source[key] } as never;
  }
  if (source.shadow !== undefined) target.shadow = source.shadow;
  if (source.opacity !== undefined) target.opacity = source.opacity;
}

function compileStructuredStyle(value: WeixinStructuredStyle, context: RenderContext): string {
  const css: Record<string, string> = {};
  const add = (name: string, raw: unknown, unit = false) => {
    if (raw === undefined) return;
    css[name] = resolveStyleValue(raw, context.dsl.tokens, unit);
  };
  const box = value.box;
  add("display", box?.display);
  add("width", box?.width, true);
  add("min-width", box?.minWidth, true);
  add("max-width", box?.maxWidth, true);
  add("height", box?.height, true);
  add("min-height", box?.minHeight, true);
  add("max-height", box?.maxHeight, true);
  add("margin", box?.margin, true);
  add("padding", box?.padding, true);
  add("overflow", box?.overflow);
  add("box-sizing", box?.boxSizing);
  const flex = value.flex;
  add("flex-direction", flex?.direction);
  add("flex-wrap", flex?.wrap);
  add("justify-content", flex?.justify);
  add("align-items", flex?.align);
  add("gap", flex?.gap, true);
  const typography = value.typography;
  add("color", typography?.color);
  add("font-size", typography?.fontSize, true);
  add("font-weight", typography?.fontWeight);
  add("line-height", typography?.lineHeight);
  add("text-align", typography?.textAlign);
  add("letter-spacing", typography?.letterSpacing, true);
  add("text-decoration", typography?.textDecoration);
  add("word-break", typography?.wordBreak);
  add("white-space", typography?.whiteSpace);
  const border = value.border;
  add("border-width", border?.width, true);
  add("border-style", border?.style);
  add("border-color", border?.color);
  add("border-radius", border?.radius, true);
  add("border-left-width", border?.leftWidth, true);
  if (border?.leftWidth !== undefined) css["border-left-style"] = "solid";
  add("border-left-color", border?.leftColor);
  const background = value.background;
  add("background-color", background?.color);
  if (background?.gradient) {
    const stops = background.gradient.stops
      .map((stop) => `${resolveStyleValue(stop.color, context.dsl.tokens)} ${stop.offset}%`)
      .join(",");
    css["background-image"] =
      background.gradient.type === "linear"
        ? `linear-gradient(${background.gradient.angle ?? 180}deg,${stops})`
        : `radial-gradient(${stops})`;
  }
  if (background?.image) {
    const assetId = background.image.assetId ?? context.bindings[background.image.slotId ?? ""];
    if (!assetId || !context.assets.has(assetId)) throw new Error("背景图片没有可用素材绑定");
    context.contentAssetIds.add(assetId);
    css["background-image"] =
      `${css["background-image"] ? `${css["background-image"]},` : ""}url('${articleAssetUri(assetId)}')`;
    add("background-size", background.image.size);
    add("background-position", background.image.position);
    add("background-repeat", background.image.repeat);
  }
  add("box-shadow", value.shadow);
  add("opacity", value.opacity);
  const transforms: string[] = [];
  if (value.transform?.translateX !== undefined)
    transforms.push(
      `translateX(${resolveStyleValue(value.transform.translateX, context.dsl.tokens, true)})`,
    );
  if (value.transform?.translateY !== undefined)
    transforms.push(
      `translateY(${resolveStyleValue(value.transform.translateY, context.dsl.tokens, true)})`,
    );
  if (value.transform?.scale !== undefined) transforms.push(`scale(${value.transform.scale})`);
  if (value.transform?.rotate !== undefined)
    transforms.push(`rotate(${value.transform.rotate}deg)`);
  if (transforms.length) css.transform = transforms.join(" ");
  add("position", value.position?.type);
  add("top", value.position?.top, true);
  add("right", value.position?.right, true);
  add("bottom", value.position?.bottom, true);
  add("left", value.position?.left, true);
  add("z-index", value.position?.zIndex);
  return Object.entries(css)
    .map(([key, item]) => `${key}:${item}`)
    .join(";");
}

function resolveStyleValue(
  value: unknown,
  tokens: WeixinLayoutDsl["tokens"],
  numberAsPx = false,
): string {
  if (typeof value === "number") return numberAsPx ? `${value}px` : String(value);
  if (typeof value !== "string") throw new Error("样式值格式无效");
  return value.replace(
    /\$([a-zA-Z]+)\.([a-zA-Z0-9_-]+)/g,
    (_match, group: keyof WeixinLayoutDsl["tokens"], key: string) => {
      const record = tokens[group] as Record<string, string | number> | undefined;
      const token = record?.[key];
      if (token === undefined) throw new Error(`样式引用了未知 token $${group}.${key}`);
      return typeof token === "number" && numberAsPx ? `${token}px` : String(token);
    },
  );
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

function extractAssetIds(html: string): string[] {
  return [
    ...new Set(
      [...html.matchAll(/asset:\/\/([^"'\s<)]+)/g)].map((match) =>
        decodeURIComponent(match[1] ?? ""),
      ),
    ),
  ].filter(Boolean);
}

function assertCompiledHtml(html: string): void {
  if (/<\/?(?:script|style|iframe|form|object|embed)\b/i.test(html))
    throw new Error("编译结果包含微信禁止标签");
  if (/\son[a-z]+\s*=/i.test(html) || /(?:href|src)\s*=\s*["']\s*javascript:/i.test(html))
    throw new Error("编译结果包含不安全属性");
  if (/<link\b|@import/i.test(html)) throw new Error("编译结果包含外部样式资源");
}

function safeHttpUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function isWeixinAllowedLink(value: string): boolean {
  const host = new URL(value).hostname.toLowerCase();
  return host === "mp.weixin.qq.com" || host.endsWith(".weixin.qq.com");
}

function inlineText(nodes: DocumentInline[]): string {
  return nodes
    .map((node) => {
      if (node.type === "text" || node.type === "inline-code") return node.text;
      if ("children" in node && Array.isArray(node.children)) return inlineText(node.children);
      if (node.type === "citation") return node.label;
      return "";
    })
    .join("");
}

function isObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function decodeHtmlText(value: string): string {
  return value.replace(/&(?:#x[\da-f]+|#\d+|amp|apos|quot|lt|gt|nbsp);/gi, (entity) => {
    const named: Record<string, string> = {
      "&amp;": "&",
      "&apos;": "'",
      "&quot;": '"',
      "&lt;": "<",
      "&gt;": ">",
      "&nbsp;": " ",
    };
    const normalized = entity.toLowerCase();
    if (normalized in named) return named[normalized]!;
    const hex = normalized.match(/^&#x([\da-f]+);$/i)?.[1];
    const decimal = normalized.match(/^&#(\d+);$/)?.[1];
    const codePoint = Number.parseInt(hex ?? decimal ?? "", hex ? 16 : 10);
    return Number.isSafeInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
      ? String.fromCodePoint(codePoint)
      : entity;
  });
}

function escapePointer(value: string): string {
  return value.replaceAll("~", "~0").replaceAll("/", "~1");
}
