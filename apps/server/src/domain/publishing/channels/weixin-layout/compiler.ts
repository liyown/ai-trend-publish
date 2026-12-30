import type {
  ArticleAssetNode,
  ArticleBlockNode,
  ArticleInlineNode,
  ContentAsset,
  ContentPackage,
  EvidenceUnit,
  MaterialReference,
  PublicationLayoutSelection,
} from "@trendpublish/contracts";
import { parseFragment } from "parse5";
import { fingerprint } from "#runtime";
import { articleAssetUri, escapeHtmlAttribute } from "../../rendering/article-html-renderer.ts";
import {
  WEIXIN_HTML_MAX_BYTES,
  WEIXIN_LAYOUT_COMPILER_VERSION,
  WEIXIN_LAYOUT_SCHEMA_VERSION,
  type WeixinLayoutComponentKind,
  type WeixinLayoutDiagnostic,
  type WeixinLayoutDsl,
  type WeixinLayoutNode,
  type WeixinLayoutPlan,
  type WeixinLayoutRender,
  type WeixinStructuredStyle,
  type WeixinTemplateAsset,
} from "./types.ts";
import { isObject, parseWeixinLayoutDsl } from "./validator.ts";
import { normalizeWeixinHtml } from "./html-compat.ts";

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
  html = normalizeWeixinHtml(html);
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
  const normalizedHtml = normalizeWeixinHtml(input.contentHtml);
  const bytes = new TextEncoder().encode(normalizedHtml).byteLength;
  if (bytes > WEIXIN_HTML_MAX_BYTES) throw new Error("微信 HTML 超过 2MB 体积边界");
  // 动态 HTML 允许自由重排样式，但必须保留源文章正文；防止模型整段丢弃/替换正文。
  assertWeixinHtmlBodyCoverage(input.contentPackage, normalizedHtml);
  // 真机质量护栏：拦截微信 CSS 兼容硬伤与模板化 AI 排版（内部引用徽标、重复大标题、浅字叠背景图）。
  assertWeixinHtmlQuality(normalizedHtml);
  const contentAssetIds = extractAssetIds(normalizedHtml);
  const checksum = await fingerprint({
    packageChecksum: input.contentPackage.checksum,
    destinationId: input.destinationId,
    strategy: input.strategy,
    templateChecksum: input.templateChecksum,
    html: normalizedHtml,
    contentAssetIds,
    compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
  });
  return {
    mode: "prompt_only",
    renderId: `render_${checksum.slice(0, 32)}`,
    html: normalizedHtml,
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
    const slotId = background.image.slotId;
    const assetId = background.image.assetId ?? (slotId ? context.bindings[slotId] : undefined);
    if (assetId && context.assets.has(assetId)) {
      context.contentAssetIds.add(assetId);
      css["background-image"] =
        `${css["background-image"] ? `${css["background-image"]},` : ""}url('${articleAssetUri(assetId)}')`;
      add("background-size", background.image.size);
      add("background-position", background.image.position);
      add("background-repeat", background.image.repeat);
    } else if (
      background.image.assetId ||
      (slotId && context.dsl.assetSlots.some((slot) => slot.id === slotId && slot.required))
    ) {
      throw new Error("背景图片没有可用素材绑定");
    }
    // An unbound optional dynamic slot simply omits the background image and keeps other styles.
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

function extractAssetIds(html: string): string[] {
  return [
    ...new Set(
      [...html.matchAll(/asset:\/\/([^"'\s<)]+)/g)].map((match) =>
        decodeURIComponent(match[1] ?? ""),
      ),
    ),
  ].filter(Boolean);
}

const ALLOWED_WEIXIN_TAGS = new Set([
  "a",
  "abbr",
  "article",
  "aside",
  "b",
  "blockquote",
  "br",
  "caption",
  "code",
  "col",
  "colgroup",
  "dd",
  "del",
  "div",
  "dl",
  "dt",
  "em",
  "figcaption",
  "figure",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "i",
  "img",
  "ins",
  "kbd",
  "li",
  "main",
  "mark",
  "nav",
  "ol",
  "p",
  "pre",
  "q",
  "s",
  "samp",
  "section",
  "small",
  "span",
  "strike",
  "strong",
  "sub",
  "sup",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "time",
  "tr",
  "u",
  "ul",
  "var",
]);

const GLOBAL_ALLOWED_ATTRIBUTES = new Set([
  "class",
  "dir",
  "id",
  "lang",
  "role",
  "slot",
  "style",
  "title",
]);

const TAG_ALLOWED_ATTRIBUTES: Record<string, ReadonlySet<string>> = {
  a: new Set(["href", "hreflang", "name", "referrerpolicy", "rel", "target"]),
  blockquote: new Set(["cite"]),
  col: new Set(["span", "width"]),
  colgroup: new Set(["span", "width"]),
  del: new Set(["cite", "datetime"]),
  img: new Set(["alt", "decoding", "height", "loading", "src", "width"]),
  ins: new Set(["cite", "datetime"]),
  li: new Set(["value"]),
  ol: new Set(["reversed", "start", "type"]),
  q: new Set(["cite"]),
  table: new Set(["align", "border", "cellpadding", "cellspacing", "summary", "width"]),
  td: new Set([
    "abbr",
    "align",
    "colspan",
    "headers",
    "height",
    "rowspan",
    "scope",
    "valign",
    "width",
  ]),
  th: new Set([
    "abbr",
    "align",
    "colspan",
    "headers",
    "height",
    "rowspan",
    "scope",
    "valign",
    "width",
  ]),
  time: new Set(["datetime"]),
  ul: new Set(["type"]),
};

const HREF_ALLOWED_SCHEMES = new Set(["http", "https", "mailto", "tel"]);
const SRC_ALLOWED_SCHEMES = new Set(["asset", "http", "https"]);
const UNSAFE_INLINE_STYLE =
  /javascript\s*:|vbscript\s*:|data\s*:\s*text\/html|expression\s*\(|@import|-moz-binding|\bbehavior\s*:/i;

interface ParsedHtmlNode {
  tagName?: string;
  attrs?: Array<{ name: string; value: string }>;
  childNodes?: ParsedHtmlNode[];
  content?: ParsedHtmlNode;
}

function assertCompiledHtml(html: string): void {
  if (/@import/i.test(html)) throw new Error("编译结果包含外部样式资源");
  const fragment = parseFragment(html) as unknown as ParsedHtmlNode;
  const stack: ParsedHtmlNode[] = [fragment];
  while (stack.length) {
    const node = stack.pop()!;
    if (node.tagName) {
      const tag = node.tagName.toLowerCase();
      if (!ALLOWED_WEIXIN_TAGS.has(tag)) {
        throw new Error(`编译结果包含微信禁止标签：<${tag}>`);
      }
      for (const attribute of node.attrs ?? []) {
        const name = attribute.name.toLowerCase();
        if (name.startsWith("on")) {
          throw new Error(`编译结果包含不安全属性：${name}`);
        }
        if (name === "href" || name === "src") {
          if (!isSafeHtmlUrl(attribute.value, name)) {
            throw new Error(`编译结果包含不安全属性：${name}="${attribute.value.slice(0, 120)}"`);
          }
        }
        if (name === "style" && UNSAFE_INLINE_STYLE.test(attribute.value)) {
          throw new Error("编译结果包含不安全样式属性");
        }
        if (!isAllowedCompiledAttribute(tag, name)) {
          throw new Error(`编译结果包含不安全属性：${name}`);
        }
      }
    }
    if (node.content) stack.push(node.content);
    for (const child of node.childNodes ?? []) stack.push(child);
  }
}

function isAllowedCompiledAttribute(tag: string, name: string): boolean {
  if (GLOBAL_ALLOWED_ATTRIBUTES.has(name)) return true;
  if (name.startsWith("aria-") || name.startsWith("data-")) return true;
  return TAG_ALLOWED_ATTRIBUTES[tag]?.has(name) ?? false;
}

function isSafeHtmlUrl(value: string, attribute: "href" | "src"): boolean {
  const normalized = value
    .replace(/[\s\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202f\u2060\ufeff]/g, "")
    .toLowerCase();
  if (!normalized) return true;
  const scheme = /^([a-z][a-z0-9+.-]*):/.exec(normalized)?.[1];
  if (!scheme) return true;
  return (attribute === "href" ? HREF_ALLOWED_SCHEMES : SRC_ALLOWED_SCHEMES).has(scheme);
}

/**
 * 动态 HTML 真机质量护栏。拦截微信手机端/网页端/电脑端渲染不一致或会失效的问题：
 * 内部证据链接/徽标外泄、正文重复大标题、浅色文字叠背景图、禁止标签，以及
 * position / grid / float / calc() / flex gap 等在各端支持不一致的 CSS。
 */
function assertWeixinHtmlQuality(html: string): void {
  assertCompiledHtml(html);
  if (/evidence:\/\//i.test(html)) {
    throw new Error("微信 HTML 不得包含内部证据链接 evidence://，请去除引用标记后重新生成");
  }
  if (/>\s*来源\s*</.test(html) || /\[来源\]/.test(html)) {
    throw new Error("微信 HTML 不得把 [来源] 渲染成正文徽标；引用请去除或在文末自然交代");
  }
  if (/<h1\b/i.test(html)) {
    throw new Error("微信正文不要重复大标题（公众号已原生显示标题），小节请改用 h2/h3");
  }
  if (hasLightTextOnBackgroundImage(html)) {
    throw new Error("微信会过滤背景图简写，浅色文字叠背景图会在真机隐身；文字容器请改用纯色深底");
  }
  assertWeixinCrossPlatformStyles(html);
}

const WEIXIN_RISKY_STYLE_RULES: Array<{ pattern: RegExp; message: string }> = [
  {
    pattern: /(?:^|;)\s*position\s*:\s*(?!static\b)/i,
    message:
      "微信网页端与客户端会过滤或表现不一致的 position 定位；请改用文档流布局（block / inline-block / flex）",
  },
  {
    pattern: /(?:^|;)\s*display\s*:\s*(?:inline-)?grid\b/i,
    message:
      "微信部分客户端不支持 grid 布局（网页端与手机端表现不一致）；请改用 block / inline-block / flex",
  },
  {
    pattern: /(?:^|;)\s*float\s*:/i,
    message: "微信排版不支持可靠的 float 浮动布局；请改用 block / inline-block / flex",
  },
  {
    pattern: /calc\s*\(/i,
    message:
      "微信会过滤包含 calc() 的整条样式声明，导致网页端与手机端不一致；请改用固定 px 或百分比",
  },
  {
    pattern: /(?:^|;)\s*(?:row-|column-)?gap\s*:/i,
    message: "微信网页端/旧客户端对 flex gap 支持不一致；请改用 margin 设置元素间距",
  },
];

function assertWeixinCrossPlatformStyles(html: string): void {
  for (const match of html.matchAll(/style\s*=\s*"([^"]*)"/gi)) {
    const style = match[1] ?? "";
    const issue = WEIXIN_RISKY_STYLE_RULES.find((rule) => rule.pattern.test(style));
    if (issue) throw new Error(issue.message);
  }
}

/** 检测「浅色文字 + 背景图」组合：微信常过滤 background-image，导致浅字落在浅底上隐身。 */
function hasLightTextOnBackgroundImage(html: string): boolean {
  for (const match of html.matchAll(/style\s*=\s*"([^"]*)"/gi)) {
    const style = match[1] ?? "";
    const hasBackgroundImage =
      /background-image\s*:/i.test(style) || /background\s*:[^;]*url\(/i.test(style);
    if (!hasBackgroundImage) continue;
    const color = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(style)?.[1]?.trim();
    if (color && isLightColor(color)) return true;
  }
  return false;
}

function isLightColor(value: string): boolean {
  const color = value.toLowerCase().trim();
  if (color === "white" || color === "#fff" || color === "#ffffff") return true;
  const hex = /^#([0-9a-f]{6}|[0-9a-f]{3})$/.exec(color)?.[1];
  if (hex) {
    const full =
      hex.length === 3
        ? hex
            .split("")
            .map((c) => c + c)
            .join("")
        : hex;
    const r = Number.parseInt(full.slice(0, 2), 16);
    const g = Number.parseInt(full.slice(2, 4), 16);
    const b = Number.parseInt(full.slice(4, 6), 16);
    return relativeLuminance(r, g, b) > 0.75;
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(color);
  if (rgb) {
    return relativeLuminance(Number(rgb[1]), Number(rgb[2]), Number(rgb[3])) > 0.75;
  }
  return false;
}

function relativeLuminance(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/** 动态 HTML 正文覆盖下限：允许少量重排/拆分，但整段丢弃正文必须被拦截。 */
const WEIXIN_HTML_BODY_COVERAGE_MIN = 0.8;
const WEIXIN_HTML_BODY_MIN_CHARS = 6;

function assertWeixinHtmlBodyCoverage(contentPackage: ContentPackage, html: string): void {
  const htmlText = normalizeCoverageText(stripHtmlTags(html));
  const units = contentPackage.document.root.children
    .flatMap((node) => coverageUnits(node))
    .map((text) => normalizeCoverageText(text))
    .filter((text) => text.length >= WEIXIN_HTML_BODY_MIN_CHARS);
  if (units.length === 0) return;
  const missing = units.filter((text) => !htmlText.includes(text));
  const coverage = (units.length - missing.length) / units.length;
  if (coverage < WEIXIN_HTML_BODY_COVERAGE_MIN) {
    throw new Error(
      `微信动态 HTML 正文覆盖不足（${Math.round(coverage * 100)}%），缺少源文章正文段落；请保留正文内容后重新生成`,
    );
  }
}

function stripHtmlTags(html: string): string {
  return decodeHtmlText(
    html.replace(/<(script|style|sup)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " "),
  );
}

function normalizeCoverageText(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function coverageUnits(node: DocumentBlock): string[] {
  switch (node.type) {
    case "heading":
      return [coverageInlineText(node.children)];
    case "paragraph":
      return splitCoverageClauses(coverageInlineText(node.children));
    case "blockquote":
      return node.children.flatMap(coverageUnits);
    case "list":
      return node.items.flatMap((item) => item.children.flatMap(coverageUnits));
    case "code":
      return [node.text];
    case "table":
      return [...node.header, ...node.rows.flat()].map(coverageInlineText);
    case "thematic-break":
    case "html":
      return [];
  }
}

function splitCoverageClauses(text: string): string[] {
  const clauses = text
    .split(/[。！？；\n]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return clauses.length > 0 ? clauses : [text];
}

function coverageInlineText(nodes: DocumentInline[]): string {
  return nodes
    .map((node) => {
      if (node.type === "text" || node.type === "inline-code") return node.text;
      if ("children" in node && Array.isArray(node.children)) {
        return coverageInlineText(node.children);
      }
      // Citations are evidence annotations (e.g. "[来源]") that WeChat HTML intentionally strips.
      return "";
    })
    .join("");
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
