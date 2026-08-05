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

export const WEIXIN_LAYOUT_SCHEMA_VERSION = "weixin-html-layout.v1" as const;
export const WEIXIN_LAYOUT_COMPILER_VERSION = "1" as const;
export const WEIXIN_LAYOUT_TEMPLATE_KIND = "weixin-html-layout" as const;
export const WEIXIN_TEMPLATE_AUTHORING_PROMPT_VERSION = "weixin-layout-authoring.v1" as const;

const componentKinds = [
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
  "caption",
  "divider",
  "references",
] as const;
export type WeixinLayoutComponentKind = (typeof componentKinds)[number];

const componentVariants = {
  title: ["plain", "band"],
  lead: ["plain", "muted"],
  paragraph: ["plain", "spacious"],
  heading: ["plain", "accent-bar", "numbered"],
  highlight: ["soft", "outline"],
  quote: ["soft", "line"],
  list: ["plain", "accent-marker"],
  code: ["dark", "light"],
  table: ["grid", "striped"],
  image: ["full", "inset"],
  caption: ["plain"],
  divider: ["line", "dots"],
  references: ["numbered"],
} as const satisfies Record<WeixinLayoutComponentKind, readonly string[]>;

export interface WeixinLayoutDsl {
  schemaVersion: typeof WEIXIN_LAYOUT_SCHEMA_VERSION;
  tokens: {
    colors: { text: string; muted: string; accent: string; surface: string; border: string };
    fontSizes: { body: number; title: number; heading: number; small: number };
    lineHeight: number;
    spacing: { block: number; section: number };
    borderWidth: number;
    radius: number;
  };
  components: Record<string, { kind: WeixinLayoutComponentKind; variant: string }>;
  rules: Array<{
    role:
      | "title"
      | "lead"
      | "paragraph"
      | "heading"
      | "quote"
      | "list"
      | "code"
      | "table"
      | "image"
      | "divider"
      | "references";
    componentId: string;
    position?: "first" | "last";
  }>;
  constraints: {
    externalLinks: "references";
    wideTableColumns: number;
    wideTableCharacters: number;
  };
}

export interface WeixinLayoutPlan {
  blocks: Array<{ nodeId: string; componentId: string }>;
}

export interface WeixinLayoutDiagnostic {
  pointer: string;
  message: string;
}

export interface WeixinLayoutRender {
  renderId: string;
  html: string;
  contentAssetIds: string[];
  diagnostics: WeixinLayoutDiagnostic[];
  componentUsage: Record<string, number>;
  layoutPlan: WeixinLayoutPlan;
  templateChecksum: string;
  compilerVersion: typeof WEIXIN_LAYOUT_COMPILER_VERSION;
}

export const BUILT_IN_WEIXIN_LAYOUT: WeixinLayoutDsl = {
  schemaVersion: WEIXIN_LAYOUT_SCHEMA_VERSION,
  tokens: {
    colors: {
      text: "#202124",
      muted: "#687076",
      accent: "#176b4d",
      surface: "#f4f7f5",
      border: "#d8dfdc",
    },
    fontSizes: { body: 16, title: 28, heading: 21, small: 13 },
    lineHeight: 1.75,
    spacing: { block: 14, section: 26 },
    borderWidth: 1,
    radius: 6,
  },
  components: {
    title: { kind: "title", variant: "plain" },
    lead: { kind: "lead", variant: "muted" },
    paragraph: { kind: "paragraph", variant: "spacious" },
    heading: { kind: "heading", variant: "accent-bar" },
    highlight: { kind: "highlight", variant: "soft" },
    quote: { kind: "quote", variant: "line" },
    list: { kind: "list", variant: "accent-marker" },
    code: { kind: "code", variant: "dark" },
    table: { kind: "table", variant: "striped" },
    image: { kind: "image", variant: "full" },
    caption: { kind: "caption", variant: "plain" },
    divider: { kind: "divider", variant: "line" },
    references: { kind: "references", variant: "numbered" },
  },
  rules: [
    { role: "title", componentId: "title" },
    { role: "lead", componentId: "lead" },
    { role: "paragraph", componentId: "paragraph" },
    { role: "heading", componentId: "heading" },
    { role: "quote", componentId: "quote" },
    { role: "list", componentId: "list" },
    { role: "code", componentId: "code" },
    { role: "table", componentId: "table" },
    { role: "image", componentId: "image" },
    { role: "divider", componentId: "divider" },
    { role: "references", componentId: "references" },
  ],
  constraints: {
    externalLinks: "references",
    wideTableColumns: 3,
    wideTableCharacters: 180,
  },
};

export const WEIXIN_LAYOUT_DSL_SCHEMA: JsonObject = {
  type: "object",
  additionalProperties: false,
  required: ["schemaVersion", "tokens", "components", "rules", "constraints"],
  properties: {
    schemaVersion: { const: WEIXIN_LAYOUT_SCHEMA_VERSION },
    tokens: { type: "object", description: "受约束的颜色、字号、行高、间距、边框与圆角" },
    components: { type: "object", description: "键为组件 ID，值只能引用已登记的 kind 和 variant" },
    rules: { type: "array", description: "语义角色和文章位置到组件 ID 的有限映射" },
    constraints: { type: "object", description: "微信外链和移动端表格限制" },
  },
};

export const WEIXIN_LAYOUT_COMPONENT_CATALOG = Object.entries(componentVariants).map(
  ([kind, variants]) => ({ kind, variants: [...variants] }),
);

export function parseWeixinLayoutDsl(value: unknown): WeixinLayoutDsl {
  const diagnostics = validateWeixinLayoutDsl(value);
  if (diagnostics.length) {
    throw new Error(diagnostics.map((item) => `${item.pointer}: ${item.message}`).join("；"));
  }
  return structuredClone(value) as WeixinLayoutDsl;
}

export function validateWeixinLayoutDsl(value: unknown): WeixinLayoutDiagnostic[] {
  const diagnostics: WeixinLayoutDiagnostic[] = [];
  if (!isObject(value)) return [{ pointer: "", message: "DSL 必须是 JSON 对象" }];
  const allowedRoot = new Set(["schemaVersion", "tokens", "components", "rules", "constraints"]);
  rejectUnknownKeys(value, allowedRoot, "", diagnostics);
  if (value.schemaVersion !== WEIXIN_LAYOUT_SCHEMA_VERSION) {
    diagnostics.push({
      pointer: "/schemaVersion",
      message: `必须为 ${WEIXIN_LAYOUT_SCHEMA_VERSION}`,
    });
  }
  validateTokens(value.tokens, diagnostics);
  validateComponents(value.components, diagnostics);
  validateRules(value.rules, value.components, diagnostics);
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
  const nodes = contentPackage.document.root.children;
  return {
    blocks: nodes.map((node, index) => ({
      nodeId: node.id,
      componentId: resolveRuleComponent(dsl, roleForNode(node), index, nodes.length),
    })),
  };
}

export async function compileWeixinLayout(input: {
  contentPackage: ContentPackage;
  destinationId: string;
  strategy: PublicationLayoutSelection;
  dsl: WeixinLayoutDsl;
  templateChecksum: string;
  layoutPlan: WeixinLayoutPlan;
}): Promise<WeixinLayoutRender> {
  const dsl = parseWeixinLayoutDsl(input.dsl);
  validateLayoutPlan(input.contentPackage, dsl, input.layoutPlan);
  const context = createRenderContext(input.contentPackage, dsl);
  const nodes = new Map(input.contentPackage.document.root.children.map((node) => [node.id, node]));
  const body = [
    renderDocumentHeader(
      input.contentPackage.document.title,
      input.contentPackage.document.digest,
      context,
    ),
    ...input.layoutPlan.blocks.map((entry) => {
      const node = nodes.get(entry.nodeId)!;
      const component = dsl.components[entry.componentId]!;
      context.componentUsage[entry.componentId] =
        (context.componentUsage[entry.componentId] ?? 0) + 1;
      return renderBlock(node, component, context);
    }),
  ];
  if (context.references.length) body.push(renderReferences(context));
  const html = `<section style="${style({ color: dsl.tokens.colors.text, fontSize: `${dsl.tokens.fontSizes.body}px`, lineHeight: String(dsl.tokens.lineHeight), wordBreak: "break-word" })}">${body.join("\n")}</section>`;
  assertCompiledHtml(html);
  const renderPayload = {
    packageChecksum: input.contentPackage.checksum,
    destinationId: input.destinationId,
    strategy: input.strategy,
    templateChecksum: input.templateChecksum,
    layoutPlan: input.layoutPlan,
    compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
  };
  const checksum = await fingerprint(renderPayload);
  return {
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

export async function builtInWeixinTemplateChecksum(): Promise<string> {
  return await fingerprint(BUILT_IN_WEIXIN_LAYOUT);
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

/** Synthetic fixture used only to prove template component coverage before saving a version. */
export function createWeixinLayoutCoveragePackage(): ContentPackage {
  const longTitle = "一份覆盖长标题、引用、列表、代码、宽表格与多图场景的微信公众号排版样稿";
  return {
    schemaVersion: "content-package.v5",
    id: "weixin-layout-coverage",
    checksum: "coverage-fixture-v1",
    source: {
      format: "article-markdown.v1",
      title: longTitle,
      digest: "用于验证微信模板在移动端常见结构下的确定性输出。",
      bodyMarkdown: "synthetic coverage fixture",
    },
    document: {
      schemaVersion: "article-document.v1",
      title: longTitle,
      digest: "用于验证微信模板在移动端常见结构下的确定性输出。",
      root: {
        id: "coverage-root",
        type: "root",
        children: [
          {
            id: "coverage-heading",
            type: "heading",
            depth: 2,
            children: [{ id: "coverage-heading-text", type: "text", text: longTitle }],
          },
          {
            id: "coverage-lead",
            type: "paragraph",
            children: [
              {
                id: "coverage-lead-text",
                type: "text",
                text: "这是一段较长的导语，用来观察中文正文在窄屏中的行高、段间距与重点层级。",
              },
            ],
          },
          {
            id: "coverage-quote",
            type: "blockquote",
            children: [
              {
                id: "coverage-quote-paragraph",
                type: "paragraph",
                children: [
                  {
                    id: "coverage-quote-text",
                    type: "text",
                    text: "好的排版不改变内容，只让结构更容易被读者理解。",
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
                id: "coverage-list-1",
                children: [
                  {
                    id: "coverage-list-p1",
                    type: "paragraph",
                    children: [{ id: "coverage-list-t1", type: "text", text: "列表项目一" }],
                  },
                ],
              },
              {
                id: "coverage-list-2",
                children: [
                  {
                    id: "coverage-list-p2",
                    type: "paragraph",
                    children: [{ id: "coverage-list-t2", type: "text", text: "列表项目二" }],
                  },
                ],
              },
            ],
          },
          {
            id: "coverage-code",
            type: "code",
            language: "ts",
            text: "const render = compileLayout(document, template);",
          },
          {
            id: "coverage-table",
            type: "table",
            header: [
              [{ id: "coverage-th1", type: "text", text: "维度" }],
              [{ id: "coverage-th2", type: "text", text: "说明" }],
              [{ id: "coverage-th3", type: "text", text: "约束" }],
              [{ id: "coverage-th4", type: "text", text: "移动端处理" }],
            ],
            rows: [
              [
                [{ id: "coverage-td1", type: "text", text: "内容完整性" }],
                [{ id: "coverage-td2", type: "text", text: "所有节点恰好出现一次" }],
                [{ id: "coverage-td3", type: "text", text: "不改写正文" }],
                [{ id: "coverage-td4", type: "text", text: "纵向信息组" }],
              ],
            ],
            align: ["left", "left", "left", "left"],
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
                caption: "图片说明一",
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
                caption: "图片说明二",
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
    build: { sourceHash: "coverage", compilerVersion: "1" },
    quality: { reportId: "coverage", policyVersion: "1", warnings: [] },
    origin: { jobId: "coverage", planId: "coverage", planRevision: 1 },
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

type DocumentBlock = ArticleBlockNode<ArticleAssetNode>;
type DocumentInline = ArticleInlineNode<ArticleAssetNode>;

interface RenderContext {
  dsl: WeixinLayoutDsl;
  assets: Map<string, ContentAsset>;
  evidence: Map<string, EvidenceUnit>;
  materials: Map<string, MaterialReference>;
  contentAssetIds: Set<string>;
  references: Array<{ url: string; label: string }>;
  referenceNumbers: Map<string, number>;
  diagnostics: WeixinLayoutDiagnostic[];
  componentUsage: Record<string, number>;
}

function renderDocumentHeader(title: string, digest: string, context: RenderContext): string {
  const titleId = resolveRuleComponent(context.dsl, "title", 0, 1);
  const leadId = resolveRuleComponent(context.dsl, "lead", 0, 1);
  const titleComponent = context.dsl.components[titleId]!;
  const leadComponent = context.dsl.components[leadId]!;
  context.componentUsage[titleId] = (context.componentUsage[titleId] ?? 0) + 1;
  context.componentUsage[leadId] = (context.componentUsage[leadId] ?? 0) + 1;
  const { tokens } = context.dsl;
  return `<header style="${style({ marginBottom: `${tokens.spacing.section}px` })}"><h1 style="${style({ margin: "0", padding: titleComponent.variant === "band" ? "12px 14px" : "0", color: titleComponent.variant === "band" ? "#ffffff" : tokens.colors.text, backgroundColor: titleComponent.variant === "band" ? tokens.colors.accent : "transparent", borderRadius: titleComponent.variant === "band" ? `${tokens.radius}px` : "0", fontSize: `${tokens.fontSizes.title}px`, lineHeight: "1.35", fontWeight: "700" })}">${escapeHtml(decodeHtmlText(title))}</h1><p style="${style({ margin: `${tokens.spacing.block}px 0 0`, color: leadComponent.variant === "muted" ? tokens.colors.muted : tokens.colors.text, fontSize: `${tokens.fontSizes.body}px`, lineHeight: String(tokens.lineHeight) })}">${escapeHtml(decodeHtmlText(digest))}</p></header>`;
}

function createRenderContext(contentPackage: ContentPackage, dsl: WeixinLayoutDsl): RenderContext {
  return {
    dsl,
    assets: new Map(contentPackage.assets.map((asset) => [asset.id, asset])),
    evidence: new Map(contentPackage.evidence.map((item) => [item.id, item])),
    materials: new Map(contentPackage.materials.map((item) => [item.id, item])),
    contentAssetIds: new Set(),
    references: [],
    referenceNumbers: new Map(),
    diagnostics: [],
    componentUsage: {},
  };
}

function renderBlock(
  node: DocumentBlock,
  component: WeixinLayoutDsl["components"][string],
  context: RenderContext,
): string {
  const { tokens } = context.dsl;
  const blockMargin = `0 0 ${tokens.spacing.block}px`;
  switch (node.type) {
    case "heading": {
      const content = renderInlines(node.children, context);
      const headingStyle = {
        margin: `${tokens.spacing.section}px 0 ${tokens.spacing.block}px`,
        color: tokens.colors.text,
        fontSize: `${Math.max(tokens.fontSizes.heading - Math.max(0, node.depth - 2) * 2, tokens.fontSizes.body)}px`,
        lineHeight: "1.4",
        fontWeight: "700",
        ...(component.variant === "accent-bar"
          ? { borderLeft: `3px solid ${tokens.colors.accent}`, paddingLeft: "10px" }
          : {}),
      };
      return `<h${Math.min(4, Math.max(2, node.depth))} style="${style(headingStyle)}">${content}</h${Math.min(4, Math.max(2, node.depth))}>`;
    }
    case "paragraph": {
      if (node.children.length === 1 && node.children[0]?.type === "asset") {
        return renderImage(node.children[0], component, context);
      }
      const paragraphStyle = {
        margin: blockMargin,
        color: tokens.colors.text,
        textAlign: "justify",
        ...(component.kind === "highlight"
          ? {
              padding: "12px 14px",
              backgroundColor: tokens.colors.surface,
              border:
                component.variant === "outline"
                  ? `${tokens.borderWidth}px solid ${tokens.colors.border}`
                  : "none",
              borderRadius: `${tokens.radius}px`,
            }
          : {}),
      };
      return `<p style="${style(paragraphStyle)}">${renderInlines(node.children, context)}</p>`;
    }
    case "blockquote":
      return `<blockquote style="${style({ margin: blockMargin, padding: "10px 14px", color: tokens.colors.muted, backgroundColor: component.variant === "soft" ? tokens.colors.surface : "transparent", borderLeft: `3px solid ${tokens.colors.accent}` })}">${node.children.map((child) => renderNestedBlock(child, context)).join("\n")}</blockquote>`;
    case "list": {
      const tag = node.ordered ? "ol" : "ul";
      const items = node.items
        .map(
          (item) =>
            `<li style="${style({ marginBottom: "6px", paddingLeft: "2px" })}">${item.children.map((child) => renderNestedBlock(child, context)).join("\n")}</li>`,
        )
        .join("");
      return `<${tag} style="${style({ margin: blockMargin, paddingLeft: "24px", color: tokens.colors.text })}">${items}</${tag}>`;
    }
    case "code":
      return `<pre style="${style({ margin: blockMargin, padding: "14px", overflowWrap: "anywhere", whiteSpace: "pre-wrap", color: component.variant === "dark" ? "#f3f5f4" : tokens.colors.text, backgroundColor: component.variant === "dark" ? "#202624" : tokens.colors.surface, borderRadius: `${tokens.radius}px`, fontSize: `${tokens.fontSizes.small}px`, lineHeight: "1.6" })}"><code>${escapeHtml(node.text)}</code></pre>`;
    case "table":
      return renderTable(node, component, context);
    case "thematic-break":
      return component.variant === "dots"
        ? `<p style="${style({ margin: `${tokens.spacing.section}px 0`, color: tokens.colors.muted, textAlign: "center", letterSpacing: "8px" })}">•••</p>`
        : `<hr style="${style({ margin: `${tokens.spacing.section}px 0`, border: "0", borderTop: `${tokens.borderWidth}px solid ${tokens.colors.border}` })}">`;
    case "html":
      throw new Error(`微信排版不接受原始 HTML 节点 ${node.id}`);
  }
}

function renderNestedBlock(node: DocumentBlock, context: RenderContext): string {
  const componentId = resolveRuleComponent(context.dsl, roleForNode(node), 0, 1);
  return renderBlock(node, context.dsl.components[componentId]!, context);
}

function renderTable(
  node: Extract<DocumentBlock, { type: "table" }>,
  component: WeixinLayoutDsl["components"][string],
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
          `<section style="${style({ margin: `0 0 ${context.dsl.tokens.spacing.block}px`, padding: "10px 12px", backgroundColor: context.dsl.tokens.colors.surface, borderRadius: `${context.dsl.tokens.radius}px` })}">${row
            .map(
              (cell, index) =>
                `<p style="${style({ margin: index ? "8px 0 0" : "0", color: context.dsl.tokens.colors.text })}"><strong>${renderInlines(node.header[index] ?? [], context)}：</strong>${renderInlines(cell, context)}</p>`,
            )
            .join("")}</section>`,
      )
      .join("\n");
  }
  const border = `${context.dsl.tokens.borderWidth}px solid ${context.dsl.tokens.colors.border}`;
  const header = node.header
    .map(
      (cell) =>
        `<th style="${style({ padding: "8px", border, backgroundColor: context.dsl.tokens.colors.surface, textAlign: "left" })}">${renderInlines(cell, context)}</th>`,
    )
    .join("");
  const rows = node.rows
    .map(
      (row, rowIndex) =>
        `<tr>${row.map((cell) => `<td style="${style({ padding: "8px", border, backgroundColor: component.variant === "striped" && rowIndex % 2 ? context.dsl.tokens.colors.surface : "transparent", verticalAlign: "top" })}">${renderInlines(cell, context)}</td>`).join("")}</tr>`,
    )
    .join("");
  return `<table style="${style({ width: "100%", margin: `0 0 ${context.dsl.tokens.spacing.block}px`, borderCollapse: "collapse", fontSize: `${context.dsl.tokens.fontSizes.small}px` })}"><thead><tr>${header}</tr></thead><tbody>${rows}</tbody></table>`;
}

function renderImage(
  node: ArticleAssetNode,
  component: WeixinLayoutDsl["components"][string],
  context: RenderContext,
): string {
  const asset = context.assets.get(node.assetId);
  if (!asset) throw new Error(`文章引用了不存在的资源 ${node.assetId}`);
  if (asset.mediaType !== "image") throw new Error(`微信正文暂不支持内嵌 ${asset.mediaType} 资源`);
  context.contentAssetIds.add(asset.id);
  const caption = node.caption || asset.caption;
  const inset = component.variant === "inset" ? "12px" : "0";
  return `<figure style="${style({ margin: `0 ${inset} ${context.dsl.tokens.spacing.block}px` })}"><img src="${escapeHtmlAttribute(articleAssetUri(asset.id))}" alt="${escapeHtmlAttribute(node.alt || asset.alt || "")}" style="${style({ display: "block", width: "100%", height: "auto", borderRadius: `${context.dsl.tokens.radius}px` })}">${caption ? `<figcaption style="${style({ marginTop: "6px", color: context.dsl.tokens.colors.muted, fontSize: `${context.dsl.tokens.fontSizes.small}px`, textAlign: "center" })}">${escapeHtml(caption)}</figcaption>` : ""}</figure>`;
}

function renderInlines(nodes: DocumentInline[], context: RenderContext): string {
  return nodes.map((node) => renderInline(node, context)).join("");
}

function renderInline(node: DocumentInline, context: RenderContext): string {
  switch (node.type) {
    case "text":
      return escapeHtml(decodeHtmlText(node.text));
    case "emphasis":
      return `<em>${renderInlines(node.children, context)}</em>`;
    case "strong":
      return `<strong style="${style({ color: context.dsl.tokens.colors.accent, fontWeight: "700" })}">${renderInlines(node.children, context)}</strong>`;
    case "strikethrough":
      return `<s>${renderInlines(node.children, context)}</s>`;
    case "inline-code":
      return `<code style="${style({ padding: "1px 4px", backgroundColor: context.dsl.tokens.colors.surface, borderRadius: "3px", fontSize: `${context.dsl.tokens.fontSizes.small}px` })}">${escapeHtml(node.text)}</code>`;
    case "line-break":
      return "<br>";
    case "link": {
      const label = renderInlines(node.children, context);
      const url = safeHttpUrl(node.href);
      if (!url) return label;
      if (isWeixinAllowedLink(url)) return `<a href="${escapeHtmlAttribute(url)}">${label}</a>`;
      return `${label}${referenceMarker(url, inlineText(node.children), context)}`;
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
      throw new Error(`微信排版不接受远程图片节点 ${node.id}`);
  }
}

function referenceMarker(url: string, label: string, context: RenderContext): string {
  let number = context.referenceNumbers.get(url);
  if (!number) {
    number = context.references.length + 1;
    context.referenceNumbers.set(url, number);
    context.references.push({ url, label: label || url });
  }
  return `<sup style="${style({ color: context.dsl.tokens.colors.accent, fontSize: "10px" })}">[${number}]</sup>`;
}

function renderReferences(context: RenderContext): string {
  const componentId = resolveRuleComponent(context.dsl, "references", 0, 1);
  context.componentUsage[componentId] = (context.componentUsage[componentId] ?? 0) + 1;
  const { tokens } = context.dsl;
  return `<section style="${style({ marginTop: `${tokens.spacing.section}px`, paddingTop: `${tokens.spacing.block}px`, borderTop: `${tokens.borderWidth}px solid ${tokens.colors.border}` })}"><h3 style="${style({ margin: `0 0 ${tokens.spacing.block}px`, color: tokens.colors.text, fontSize: `${tokens.fontSizes.heading}px` })}">参考资料</h3>${context.references.map((reference, index) => `<p style="${style({ margin: "0 0 8px", color: tokens.colors.muted, fontSize: `${tokens.fontSizes.small}px`, overflowWrap: "anywhere" })}">[${index + 1}] ${escapeHtml(reference.label)}<br><span>${escapeHtml(reference.url)}</span></p>`).join("")}</section>`;
}

function validateLayoutPlan(
  contentPackage: Pick<ContentPackage, "document">,
  dsl: WeixinLayoutDsl,
  plan: WeixinLayoutPlan,
): void {
  if (!isObject(plan) || !Array.isArray(plan.blocks)) throw new Error("布局计划必须包含 blocks");
  const expected = contentPackage.document.root.children.map((node) => node.id);
  const actual = plan.blocks.map((entry) => entry.nodeId);
  const missing = expected.filter((id) => !actual.includes(id));
  const duplicate = actual.filter((id, index) => actual.indexOf(id) !== index);
  const unknown = actual.filter((id) => !expected.includes(id));
  if (missing.length) throw new Error(`布局计划缺少正文节点：${missing.join("、")}`);
  if (duplicate.length)
    throw new Error(`布局计划重复使用正文节点：${[...new Set(duplicate)].join("、")}`);
  if (unknown.length)
    throw new Error(`布局计划包含未知正文节点：${[...new Set(unknown)].join("、")}`);
  for (const [index, entry] of plan.blocks.entries()) {
    const component = dsl.components[entry.componentId];
    if (!component)
      throw new Error(`布局计划 /blocks/${index} 引用了未知组件 ${entry.componentId}`);
    const node = contentPackage.document.root.children.find((item) => item.id === entry.nodeId)!;
    const role = roleForNode(node);
    if (!componentSupportsRole(component.kind, role)) {
      throw new Error(`布局计划 /blocks/${index} 的 ${component.kind} 组件不支持 ${role} 节点`);
    }
  }
}

function resolveRuleComponent(
  dsl: WeixinLayoutDsl,
  role: WeixinLayoutDsl["rules"][number]["role"],
  index: number,
  count: number,
): string {
  const positioned = dsl.rules.find(
    (rule) =>
      rule.role === role &&
      ((rule.position === "first" && index === 0) ||
        (rule.position === "last" && index === count - 1)),
  );
  const fallback = dsl.rules.find((rule) => rule.role === role && !rule.position);
  const componentId = positioned?.componentId ?? fallback?.componentId;
  if (!componentId) throw new Error(`模板没有为 ${role} 配置组件`);
  return componentId;
}

function roleForNode(node: DocumentBlock): WeixinLayoutDsl["rules"][number]["role"] {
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

function validateTokens(value: unknown, diagnostics: WeixinLayoutDiagnostic[]): void {
  if (!isObject(value)) {
    diagnostics.push({ pointer: "/tokens", message: "必须是对象" });
    return;
  }
  rejectUnknownKeys(
    value,
    new Set(["colors", "fontSizes", "lineHeight", "spacing", "borderWidth", "radius"]),
    "/tokens",
    diagnostics,
  );
  if (!isObject(value.colors))
    diagnostics.push({ pointer: "/tokens/colors", message: "必须是对象" });
  else {
    rejectUnknownKeys(
      value.colors,
      new Set(["text", "muted", "accent", "surface", "border"]),
      "/tokens/colors",
      diagnostics,
    );
    for (const key of ["text", "muted", "accent", "surface", "border"] as const) {
      if (!isSafeColor(value.colors[key]))
        diagnostics.push({ pointer: `/tokens/colors/${key}`, message: "只允许 #RRGGBB 颜色" });
    }
  }
  if (!isObject(value.fontSizes))
    diagnostics.push({ pointer: "/tokens/fontSizes", message: "必须是对象" });
  else {
    rejectUnknownKeys(
      value.fontSizes,
      new Set(["body", "title", "heading", "small"]),
      "/tokens/fontSizes",
      diagnostics,
    );
    boundedNumber(value.fontSizes.body, 14, 18, "/tokens/fontSizes/body", diagnostics);
    boundedNumber(value.fontSizes.title, 22, 34, "/tokens/fontSizes/title", diagnostics);
    boundedNumber(value.fontSizes.heading, 17, 26, "/tokens/fontSizes/heading", diagnostics);
    boundedNumber(value.fontSizes.small, 11, 14, "/tokens/fontSizes/small", diagnostics);
  }
  boundedNumber(value.lineHeight, 1.5, 2, "/tokens/lineHeight", diagnostics);
  if (!isObject(value.spacing))
    diagnostics.push({ pointer: "/tokens/spacing", message: "必须是对象" });
  else {
    rejectUnknownKeys(value.spacing, new Set(["block", "section"]), "/tokens/spacing", diagnostics);
    boundedNumber(value.spacing.block, 8, 24, "/tokens/spacing/block", diagnostics);
    boundedNumber(value.spacing.section, 16, 40, "/tokens/spacing/section", diagnostics);
  }
  boundedNumber(value.borderWidth, 0, 2, "/tokens/borderWidth", diagnostics);
  boundedNumber(value.radius, 0, 12, "/tokens/radius", diagnostics);
}

function validateComponents(value: unknown, diagnostics: WeixinLayoutDiagnostic[]): void {
  if (!isObject(value) || !Object.keys(value).length) {
    diagnostics.push({ pointer: "/components", message: "至少需要一个组件" });
    return;
  }
  for (const [id, component] of Object.entries(value)) {
    const pointer = `/components/${escapePointer(id)}`;
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(id))
      diagnostics.push({ pointer, message: "组件 ID 只允许小写字母、数字和连字符" });
    if (!isObject(component)) {
      diagnostics.push({ pointer, message: "组件必须是对象" });
      continue;
    }
    rejectUnknownKeys(component, new Set(["kind", "variant"]), pointer, diagnostics);
    if (!componentKinds.includes(component.kind as WeixinLayoutComponentKind)) {
      diagnostics.push({ pointer: `${pointer}/kind`, message: "组件类型未登记" });
      continue;
    }
    const kind = component.kind as WeixinLayoutComponentKind;
    if (!componentVariants[kind].includes(component.variant as never)) {
      diagnostics.push({ pointer: `${pointer}/variant`, message: `不支持的 ${kind} 变体` });
    }
  }
}

function validateRules(
  value: unknown,
  components: unknown,
  diagnostics: WeixinLayoutDiagnostic[],
): void {
  if (!Array.isArray(value)) {
    diagnostics.push({ pointer: "/rules", message: "必须是数组" });
    return;
  }
  const requiredRoles = [
    "title",
    "lead",
    "paragraph",
    "heading",
    "quote",
    "list",
    "code",
    "table",
    "image",
    "divider",
    "references",
  ];
  for (const [index, rule] of value.entries()) {
    const pointer = `/rules/${index}`;
    if (!isObject(rule)) {
      diagnostics.push({ pointer, message: "规则必须是对象" });
      continue;
    }
    rejectUnknownKeys(rule, new Set(["role", "componentId", "position"]), pointer, diagnostics);
    if (typeof rule.role !== "string" || !requiredRoles.includes(rule.role))
      diagnostics.push({ pointer: `${pointer}/role`, message: "语义角色未登记" });
    const referencedComponent =
      typeof rule.componentId === "string" && isObject(components)
        ? components[rule.componentId]
        : undefined;
    if (!isObject(referencedComponent))
      diagnostics.push({ pointer: `${pointer}/componentId`, message: "必须引用已登记组件" });
    else if (
      typeof rule.role === "string" &&
      !componentSupportsRole(
        referencedComponent.kind as WeixinLayoutComponentKind,
        rule.role as WeixinLayoutDsl["rules"][number]["role"],
      )
    )
      diagnostics.push({ pointer: `${pointer}/componentId`, message: "组件类型与语义角色不兼容" });
    if (rule.position !== undefined && rule.position !== "first" && rule.position !== "last")
      diagnostics.push({ pointer: `${pointer}/position`, message: "只允许 first 或 last" });
  }
  for (const role of requiredRoles) {
    if (!value.some((rule) => isObject(rule) && rule.role === role && rule.position === undefined))
      diagnostics.push({ pointer: "/rules", message: `缺少 ${role} 的默认规则` });
  }
}

function componentSupportsRole(
  kind: WeixinLayoutComponentKind,
  role: WeixinLayoutDsl["rules"][number]["role"],
): boolean {
  const allowed: Record<WeixinLayoutDsl["rules"][number]["role"], WeixinLayoutComponentKind[]> = {
    title: ["title"],
    lead: ["lead"],
    paragraph: ["paragraph", "highlight"],
    heading: ["heading"],
    quote: ["quote"],
    list: ["list"],
    code: ["code"],
    table: ["table"],
    image: ["image"],
    divider: ["divider"],
    references: ["references"],
  };
  return allowed[role]?.includes(kind) ?? false;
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
  boundedNumber(value.wideTableColumns, 2, 5, "/constraints/wideTableColumns", diagnostics, true);
  boundedNumber(
    value.wideTableCharacters,
    80,
    500,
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
  for (const key of Object.keys(value)) {
    if (!allowed.has(key))
      diagnostics.push({ pointer: `${pointer}/${escapePointer(key)}`, message: "不允许的字段" });
  }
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

function isObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isSafeColor(value: unknown): boolean {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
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

function style(values: Record<string, string>): string {
  return Object.entries(values)
    .filter(([, value]) => value !== "")
    .map(
      ([key, value]) => `${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}:${value}`,
    )
    .join(";");
}

function assertCompiledHtml(html: string): void {
  if (/<\/?(?:script|style|iframe|form|object|embed)\b/i.test(html))
    throw new Error("编译结果包含微信禁止标签");
  if (/\son[a-z]+\s*=/i.test(html) || /(?:href|src)\s*=\s*["']\s*javascript:/i.test(html))
    throw new Error("编译结果包含不安全属性");
  if (/<link\b|@import|url\s*\(/i.test(html)) throw new Error("编译结果包含外部样式资源");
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
