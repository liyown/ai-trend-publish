import { parseFragment } from "parse5";
import { fingerprint } from "@trendpublish/runtime";

export interface WeixinHistoricalStyle {
  title?: string;
  contentHash: string;
  features: string[];
  sourceFormat: "html" | "markdown";
  diagnostics: string[];
}

/** Extracts design facts only. Source content is never returned or retained. */
export async function extractWeixinHistoricalStyle(
  source: string | { html?: string; markdown?: string },
): Promise<WeixinHistoricalStyle> {
  const html = typeof source === "string" ? source : source.html?.trim();
  if (!html) {
    const markdown = typeof source === "string" ? undefined : source.markdown?.trim();
    if (!markdown) throw new Error("历史文章内容不能为空");
    if (markdown.length > 2_000_000) throw new Error("单篇历史文章内容不能超过 2MB");
    return {
      title: markdownTitle(markdown),
      contentHash: await fingerprint(markdown),
      features: markdownStructureFeatures(markdown),
      sourceFormat: "markdown",
      diagnostics: ["抓取连接未返回原始 HTML，仅提取了正文结构，无法可靠分析颜色、字号和间距"],
    };
  }
  if (html.length > 16_000_000) throw new Error("单篇历史文章原始 HTML 不能超过 16MB");
  const analysisHtml = prepareHtmlForStyleAnalysis(html);
  if (analysisHtml.length > 4_000_000) {
    throw new Error("历史文章移除脚本后仍超过 4MB，无法安全分析排版");
  }
  const document = parseFragment(analysisHtml) as unknown as TreeNode;
  const tagCounts = new Map<string, number>();
  const styleCounts = new Map<string, Map<string, number>>();
  const containerShapes = new Map<string, number>();
  let maximumDepth = 0;
  let title: string | undefined;
  walk(document, (node, depth) => {
    maximumDepth = Math.max(maximumDepth, depth);
    if (!node.tagName) return;
    tagCounts.set(node.tagName, (tagCounts.get(node.tagName) ?? 0) + 1);
    if (["section", "div", "article", "aside", "header"].includes(node.tagName)) {
      const shape = (node.childNodes ?? [])
        .map((child) => child.tagName)
        .filter(Boolean)
        .join(">");
      if (shape) containerShapes.set(shape, (containerShapes.get(shape) ?? 0) + 1);
    }
    if (!title && (node.tagName === "h1" || node.tagName === "title")) {
      title = textContent(node).replace(/\s+/g, " ").trim().slice(0, 200) || undefined;
    }
    const inlineStyle = node.attrs?.find((attribute) => attribute.name === "style")?.value;
    if (!inlineStyle) return;
    for (const declaration of inlineStyle.split(";")) {
      const separator = declaration.indexOf(":");
      if (separator < 1) continue;
      const property = declaration.slice(0, separator).trim().toLowerCase();
      const value = declaration
        .slice(separator + 1)
        .trim()
        .toLowerCase();
      if (!safeStyleProperties.has(property) || !safeStyleValue(value)) continue;
      const values = styleCounts.get(property) ?? new Map<string, number>();
      values.set(value, (values.get(value) ?? 0) + 1);
      styleCounts.set(property, values);
    }
  });
  const features = [
    ...structureFeatures(tagCounts),
    ...(maximumDepth > 0 ? [`内容最大嵌套层级 ${maximumDepth}`] : []),
    ...[...containerShapes.entries()]
      .filter(([, count]) => count > 1)
      .sort((left, right) => right[1] - left[1])
      .slice(0, 5)
      .map(([shape, count]) => `重复容器结构 ${shape}（${count} 处）`),
    ...[...styleCounts.entries()].flatMap(([property, values]) =>
      [...values.entries()]
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
        .slice(0, 3)
        .map(([value, count]) => `${property} 常用值 ${value}（${count} 处）`),
    ),
  ].slice(0, 40);
  return {
    title,
    contentHash: await fingerprint(html),
    features,
    sourceFormat: "html",
    diagnostics: features.length ? [] : ["原始 HTML 中未识别到可复用的结构或内联样式"],
  };
}

function prepareHtmlForStyleAnalysis(html: string): string {
  return html
    .replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "");
}

interface TreeNode {
  tagName?: string;
  nodeName?: string;
  value?: string;
  attrs?: Array<{ name: string; value: string }>;
  childNodes?: TreeNode[];
}

const safeStyleProperties = new Set([
  "color",
  "background-color",
  "background",
  "background-image",
  "background-size",
  "background-position",
  "display",
  "flex-direction",
  "justify-content",
  "align-items",
  "gap",
  "font-size",
  "font-weight",
  "line-height",
  "text-align",
  "border-color",
  "border-width",
  "border-style",
  "border-radius",
  "box-shadow",
  "opacity",
  "position",
  "padding",
  "margin",
]);

function walk(node: TreeNode, visit: (node: TreeNode, depth: number) => void): void {
  const stack: Array<{ node: TreeNode; depth: number }> = [{ node, depth: 0 }];
  while (stack.length) {
    const current = stack.pop()!;
    visit(current.node, current.depth);
    const children = current.node.childNodes ?? [];
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push({ node: children[index]!, depth: current.depth + 1 });
    }
  }
}

function textContent(node: TreeNode): string {
  return [
    node.nodeName === "#text" ? (node.value ?? "") : "",
    ...(node.childNodes ?? []).map(textContent),
  ].join("");
}

function safeStyleValue(value: string): boolean {
  return (
    value.length <= 80 &&
    !/[{}<>]/.test(value) &&
    !/(?:url|expression|javascript|@import)\s*\(/i.test(value)
  );
}

function structureFeatures(counts: Map<string, number>): string[] {
  const labels: Record<string, string> = {
    h1: "一级标题",
    h2: "二级标题",
    h3: "三级标题",
    blockquote: "引用块",
    ul: "无序列表",
    ol: "有序列表",
    pre: "代码块",
    table: "表格",
    img: "图片",
    section: "分块容器",
    aside: "装饰或补充容器",
  };
  return Object.entries(labels).flatMap(([tag, label]) => {
    const count = counts.get(tag) ?? 0;
    return count ? [`${label} ${count} 处`] : [];
  });
}

function markdownTitle(markdown: string): string | undefined {
  const heading = markdown.match(/^#{1,6}\s+(.+)$/m)?.[1];
  return heading?.replace(/[*_`]/g, "").trim().slice(0, 200) || undefined;
}

function markdownStructureFeatures(markdown: string): string[] {
  const count = (pattern: RegExp) => [...markdown.matchAll(pattern)].length;
  const rows: Array<[string, number]> = [
    ["一级标题", count(/^#\s+.+$/gm)],
    ["二级标题", count(/^##\s+.+$/gm)],
    ["三级标题", count(/^###\s+.+$/gm)],
    ["引用块", count(/^>\s+.+$/gm)],
    ["列表项", count(/^\s*(?:[-*+] |\d+\. ).+$/gm)],
    ["代码块", Math.floor(count(/^```/gm) / 2)],
    ["图片", count(/!\[[^\]]*\]\([^)]+\)/g)],
  ];
  if (/^\|.+\|\s*\n\|(?:\s*:?-+:?\s*\|)+/m.test(markdown)) rows.push(["表格", 1]);
  return rows.flatMap(([label, amount]) => (amount ? [`${label} ${amount} 处`] : []));
}
