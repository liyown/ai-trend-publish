import { parseFragment } from "parse5";
import { fingerprint } from "@trendpublish/runtime";

export interface WeixinHistoricalStyle {
  title?: string;
  contentHash: string;
  features: string[];
}

/** Extracts design facts only. The source HTML is never returned or retained. */
export async function extractWeixinHistoricalStyle(html: string): Promise<WeixinHistoricalStyle> {
  if (!html.trim()) throw new Error("历史文章 HTML 不能为空");
  if (html.length > 2_000_000) throw new Error("单篇历史文章 HTML 不能超过 2MB");
  const document = parseFragment(html) as unknown as TreeNode;
  const tagCounts = new Map<string, number>();
  const styleCounts = new Map<string, Map<string, number>>();
  let title: string | undefined;
  walk(document, (node) => {
    if (!node.tagName) return;
    tagCounts.set(node.tagName, (tagCounts.get(node.tagName) ?? 0) + 1);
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
    ...[...styleCounts.entries()].flatMap(([property, values]) =>
      [...values.entries()]
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
        .slice(0, 3)
        .map(([value, count]) => `${property} 常用值 ${value}（${count} 处）`),
    ),
  ].slice(0, 40);
  return { title, contentHash: await fingerprint(html), features };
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
  "font-size",
  "font-weight",
  "line-height",
  "text-align",
  "border-color",
  "border-radius",
  "padding",
  "margin",
]);

function walk(node: TreeNode, visit: (node: TreeNode) => void): void {
  visit(node);
  for (const child of node.childNodes ?? []) walk(child, visit);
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
  };
  return Object.entries(labels).flatMap(([tag, label]) => {
    const count = counts.get(tag) ?? 0;
    return count ? [`${label} ${count} 处`] : [];
  });
}
