import { parse, type DefaultTreeAdapterTypes } from "parse5";
import type { SourceTimeRange } from "@trendpublish/contracts";
import type { SourceCandidate } from "../types.ts";

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;
type TextNode = DefaultTreeAdapterTypes.TextNode;

const IGNORED_TAGS = new Set([
  "script",
  "style",
  "noscript",
  "svg",
  "canvas",
  "iframe",
  "template",
  "head",
  "meta",
  "link",
  "button",
  "input",
  "select",
  "textarea",
  "form",
]);

const CHROME_TAGS = new Set(["nav", "header", "footer", "aside"]);

const BLOCK_TAGS = new Set([
  "p",
  "div",
  "section",
  "article",
  "main",
  "blockquote",
  "pre",
  "ul",
  "ol",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "tr",
  "hr",
  "br",
]);

export interface ReadableHtmlResult {
  title: string;
  content: string;
  author?: string;
  publishedAt?: string;
  excerpt?: string;
}

export interface ParsedFeedEntry {
  title: string;
  url: string;
  summary: string;
  content: string;
  publishedAt?: string;
  author?: string;
  enclosureUrl?: string;
  enclosureType?: string;
}

function isElement(node: Node): node is Element {
  return "tagName" in node;
}

function isText(node: Node): node is TextNode {
  return node.nodeName === "#text";
}

function getAttr(el: Element, name: string): string | undefined {
  return el.attrs.find((attr) => attr.name.toLowerCase() === name.toLowerCase())?.value;
}

function collectElements(
  root: Node,
  predicate: (el: Element) => boolean,
  out: Element[] = [],
): Element[] {
  if (isElement(root)) {
    if (predicate(root)) out.push(root);
    for (const child of root.childNodes) {
      collectElements(child, predicate, out);
    }
  } else if ("childNodes" in root && Array.isArray(root.childNodes)) {
    for (const child of root.childNodes) {
      collectElements(child, predicate, out);
    }
  }
  return out;
}

function extractPlainText(node: Node): string {
  if (isText(node)) return node.value;
  if (isElement(node)) {
    if (IGNORED_TAGS.has(node.tagName)) return "";
    return node.childNodes.map(extractPlainText).join(" ");
  }
  if ("childNodes" in node && Array.isArray(node.childNodes)) {
    return node.childNodes.map(extractPlainText).join(" ");
  }
  return "";
}

function renderMarkdownNode(node: Node, baseUrl?: string): string {
  if (isText(node)) {
    return node.value.replace(/\s+/g, " ");
  }
  if (!isElement(node)) {
    if ("childNodes" in node && Array.isArray(node.childNodes)) {
      return node.childNodes.map((child) => renderMarkdownNode(child, baseUrl)).join("");
    }
    return "";
  }
  const tag = node.tagName.toLowerCase();
  if (IGNORED_TAGS.has(tag)) return "";
  if (CHROME_TAGS.has(tag)) return "";

  const childrenText = () =>
    node.childNodes.map((child) => renderMarkdownNode(child, baseUrl)).join("");

  if (tag === "br") return "\n";
  if (tag === "hr") return "\n\n---\n\n";
  if (/^h[1-6]$/.test(tag)) {
    const level = Number(tag.slice(1));
    const text = childrenText().trim();
    return text ? `\n\n${"#".repeat(level)} ${text}\n\n` : "";
  }
  if (tag === "pre") {
    const code = extractPlainText(node).trim();
    return code ? `\n\n\`\`\`\n${code}\n\`\`\`\n\n` : "";
  }
  if (tag === "blockquote") {
    const inner = childrenText().trim();
    if (!inner) return "";
    const quoted = inner
      .split(/\n+/)
      .map((line) => `> ${line.trim()}`)
      .join("\n");
    return `\n\n${quoted}\n\n`;
  }
  if (tag === "li") {
    const inner = childrenText().trim();
    return inner ? `\n- ${inner}` : "";
  }
  if (tag === "a") {
    const label = childrenText().trim();
    const href = getAttr(node, "href")?.trim();
    if (!label) return "";
    if (!href || href.startsWith("#") || href.startsWith("javascript:")) return label;
    try {
      const absolute = baseUrl ? new URL(href, baseUrl).toString() : href;
      return `[${label}](${absolute})`;
    } catch {
      return label;
    }
  }
  if (BLOCK_TAGS.has(tag)) {
    const inner = childrenText().trim();
    return inner ? `\n\n${inner}\n\n` : "";
  }
  return childrenText();
}

function pickContentRoot(doc: DefaultTreeAdapterTypes.Document): Node {
  const articles = collectElements(doc, (el) => el.tagName === "article");
  const scoredArticles = articles
    .map((el) => ({ el, len: extractPlainText(el).trim().length }))
    .sort((a, b) => b.len - a.len);
  if (scoredArticles[0] && scoredArticles[0].len >= 120) {
    return scoredArticles[0].el;
  }

  const mains = collectElements(
    doc,
    (el) => el.tagName === "main" || getAttr(el, "role") === "main",
  );
  const scoredMains = mains
    .map((el) => ({ el, len: extractPlainText(el).trim().length }))
    .sort((a, b) => b.len - a.len);
  if (scoredMains[0] && scoredMains[0].len >= 120) {
    return scoredMains[0].el;
  }

  const body = collectElements(doc, (el) => el.tagName === "body")[0];
  return body ?? doc;
}

/**
 * Extracts readable Markdown title, metadata, and main body content from raw HTML
 * using `parse5` without external native dependencies.
 */
export function extractReadableHtml(html: string, url?: string): ReadableHtmlResult {
  const doc = parse(html);
  const metas = collectElements(doc, (el) => el.tagName === "meta");
  const findMeta = (keys: string[]) => {
    for (const meta of metas) {
      const name = (getAttr(meta, "name") ?? getAttr(meta, "property") ?? "").toLowerCase();
      if (keys.includes(name)) {
        const content = getAttr(meta, "content")?.trim();
        if (content) return content;
      }
    }
    return undefined;
  };

  const titleEl = collectElements(doc, (el) => el.tagName === "title")[0];
  const h1El = collectElements(doc, (el) => el.tagName === "h1")[0];
  const title =
    findMeta(["og:title", "twitter:title"]) ||
    (titleEl ? extractPlainText(titleEl).trim() : "") ||
    (h1El ? extractPlainText(h1El).trim() : "") ||
    url ||
    "Untitled";

  const author = findMeta(["author", "article:author", "twitter:creator"]);
  const publishedAt = findMeta([
    "article:published_time",
    "og:published_time",
    "pubdate",
    "date",
    "dc.date.issued",
  ]);
  const excerpt = findMeta(["description", "og:description", "twitter:description"]);

  const root = pickContentRoot(doc);
  const markdown = renderMarkdownNode(root, url)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return {
    title: title.replace(/\s+/g, " ").trim(),
    content: markdown || excerpt || "",
    ...(author ? { author } : {}),
    ...(publishedAt ? { publishedAt } : {}),
    ...(excerpt ? { excerpt } : {}),
  };
}

export function decodeXmlEntities(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function stripTagsToText(value: string): string {
  return decodeXmlEntities(value)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function readTag(block: string, names: string[]): string {
  for (const name of names) {
    const escaped = name.replace(":", "\\:");
    const regex = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, "i");
    const match = regex.exec(block);
    if (match?.[1]?.trim()) {
      return match[1].trim();
    }
  }
  return "";
}

function readAtomLink(block: string): string {
  const alternate = /<link\b[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(
    block,
  );
  if (alternate?.[1]) return decodeXmlEntities(alternate[1]).trim();
  const hrefFirst = /<link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']alternate["'][^>]*\/?>/i.exec(
    block,
  );
  if (hrefFirst?.[1]) return decodeXmlEntities(hrefFirst[1]).trim();
  const anyHref = /<link\b[^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(block);
  if (anyHref?.[1]) return decodeXmlEntities(anyHref[1]).trim();
  const textLink = readTag(block, ["link", "guid"]);
  return decodeXmlEntities(textLink).trim();
}

function normalizeDateIso(raw: string): string | undefined {
  if (!raw.trim()) return undefined;
  const parsed = Date.parse(raw.trim());
  if (!Number.isFinite(parsed)) return undefined;
  return new Date(parsed).toISOString();
}

/**
 * Parses RSS 2.0, Atom 1.0, and RDF feeds into normalized structured entries
 * with decoded titles, canonical links, clean text content, timestamps, and podcast enclosures.
 */
export function parseFeedXml(xml: string, feedUrl?: string): ParsedFeedEntry[] {
  const isAtom = /<feed[\s>]/i.test(xml) && /<entry[\s>]/i.test(xml);
  const itemMatches = isAtom
    ? [...xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)]
    : [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)];

  const entries: ParsedFeedEntry[] = [];
  for (const match of itemMatches) {
    const block = match[1] ?? "";
    const rawTitle = readTag(block, ["title"]);
    const rawLink = isAtom
      ? readAtomLink(block)
      : decodeXmlEntities(readTag(block, ["link", "guid"]));
    let resolvedUrl = rawLink.trim();
    if (resolvedUrl && feedUrl) {
      try {
        resolvedUrl = new URL(resolvedUrl, feedUrl).toString();
      } catch {
        // Keep raw URL if resolution fails.
      }
    }
    const rawContent = readTag(block, ["content:encoded", "content", "description", "summary"]);
    const rawSummary = readTag(block, ["summary", "description"]) || rawContent;
    const contentText = looksLikeHtmlSnippet(rawContent)
      ? extractReadableHtml(decodeXmlEntities(rawContent), resolvedUrl || feedUrl).content
      : stripTagsToText(rawContent);
    const summaryText = stripTagsToText(rawSummary).slice(0, 400);
    const title = stripTagsToText(rawTitle) || resolvedUrl || "Untitled";
    const publishedAt = normalizeDateIso(
      stripTagsToText(readTag(block, ["pubDate", "published", "updated", "dc:date"])),
    );
    const authorBlock = readTag(block, ["dc:creator", "author", "creator"]);
    const author = stripTagsToText(readTag(authorBlock, ["name"]) || authorBlock) || undefined;

    const enclosureTag = /<enclosure\b([^>]+)\/?>/i.exec(block)?.[1];
    const enclosureUrl = enclosureTag ? /url=["']([^"']+)["']/i.exec(enclosureTag)?.[1] : undefined;
    const enclosureType = enclosureTag
      ? /type=["']([^"']+)["']/i.exec(enclosureTag)?.[1]
      : undefined;

    if (!resolvedUrl && !enclosureUrl) continue;
    entries.push({
      title,
      url: resolvedUrl || enclosureUrl!,
      summary: summaryText,
      content: contentText || summaryText,
      ...(publishedAt ? { publishedAt } : {}),
      ...(author ? { author } : {}),
      ...(enclosureUrl ? { enclosureUrl: decodeXmlEntities(enclosureUrl) } : {}),
      ...(enclosureType ? { enclosureType } : {}),
    });
  }
  return entries;
}

function looksLikeHtmlSnippet(value: string): boolean {
  const decoded = decodeXmlEntities(value);
  return /<(?:p|div|article|h[1-6]|ul|ol|li|blockquote|pre|br|a\s)/i.test(decoded);
}

export function timeRangeToMs(timeRange?: SourceTimeRange): number | undefined {
  switch (timeRange) {
    case "24h":
      return 24 * 60 * 60 * 1000;
    case "72h":
      return 72 * 60 * 60 * 1000;
    case "7d":
      return 7 * 24 * 60 * 60 * 1000;
    case "30d":
      return 30 * 24 * 60 * 60 * 1000;
    default:
      return undefined;
  }
}

export function timeRangeToDays(timeRange?: SourceTimeRange): number | undefined {
  const ms = timeRangeToMs(timeRange);
  return ms ? Math.ceil(ms / (24 * 60 * 60 * 1000)) : undefined;
}

export function filterCandidatesByTimeRange(
  candidates: SourceCandidate[],
  timeRange?: SourceTimeRange,
  now = new Date(),
): SourceCandidate[] {
  const windowMs = timeRangeToMs(timeRange);
  if (!windowMs) return candidates;
  const cutoff = now.getTime() - windowMs;
  return candidates.filter((candidate) => {
    if (!candidate.publishedAt) return true;
    const parsed = Date.parse(candidate.publishedAt);
    if (!Number.isFinite(parsed)) return true;
    return parsed >= cutoff;
  });
}

export function filterCandidatesByDomains(
  candidates: SourceCandidate[],
  includeDomains?: string[],
): SourceCandidate[] {
  if (!includeDomains?.length) return candidates;
  const normalized = includeDomains
    .map((d) =>
      d
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, "")
        .replace(/\/.*$/, ""),
    )
    .filter(Boolean);
  if (!normalized.length) return candidates;
  return candidates.filter((candidate) => {
    try {
      const host = new URL(candidate.url).hostname.toLowerCase();
      return normalized.some((domain) => host === domain || host.endsWith(`.${domain}`));
    } catch {
      return false;
    }
  });
}
