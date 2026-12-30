import {
  verifyContentAssetChecksum,
  type ArticleAssetNode,
  type ArticleBlockNode,
  type ArticleInlineNode,
  type ContentAsset,
  type ContentPackage,
} from "#article";
import { ConnectorError, ConnectorOutcome } from "#connectors";
import type { JsonObject, PublicationTypeProfileDefinition } from "@trendpublish/contracts";
import { UnknownTaskOutcomeError } from "#runtime";
import {
  articleAssetUri,
  escapeHtmlAttribute,
  renderArticleDocumentHtml,
} from "../rendering/article-html-renderer.ts";
import type { PublicationTypeProfile } from "../profile.ts";
import {
  DEFAULT_IMAGE_DELIVERY_SPEC,
  prepareImageForDelivery,
  type ImageDeliverySpec,
} from "../image-delivery.ts";
import type { LoadedAsset, PublicationAssetLoader } from "./weixin.ts";

type DocumentBlock = ArticleBlockNode<ArticleAssetNode>;
type DocumentInline = ArticleInlineNode<ArticleAssetNode>;

export async function callExternalEffect<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof ConnectorError && error.outcome === ConnectorOutcome.Unknown) {
      throw new UnknownTaskOutcomeError(error.message, { cause: error });
    }
    throw error;
  }
}

export async function loadVerifiedAsset(
  loader: PublicationAssetLoader,
  asset: ContentAsset,
  signal: AbortSignal,
  specOrMaxBytes: ImageDeliverySpec | number = DEFAULT_IMAGE_DELIVERY_SPEC,
): Promise<LoadedAsset & { sourceUrl?: string }> {
  const loaded = await loader.load(asset, signal);
  if (!(await verifyContentAssetChecksum(loaded.bytes, asset.checksum))) {
    throw new Error(`资源 ${asset.id} 的 SHA-256 校验失败，已拒绝上传`);
  }
  const spec: ImageDeliverySpec =
    typeof specOrMaxBytes === "number"
      ? { ...DEFAULT_IMAGE_DELIVERY_SPEC, maxBytes: specOrMaxBytes }
      : specOrMaxBytes;
  const prepared = await prepareImageForDelivery(loaded, spec, signal);
  return {
    ...prepared.asset,
    sourceUrl:
      !prepared.transformed && asset.source.uri.startsWith("http") ? asset.source.uri : undefined,
  };
}

export function pickCoverAsset(contentPackage: ContentPackage): ContentAsset | undefined {
  return (
    contentPackage.assets.find(
      (asset) => asset.mediaType === "image" && asset.metadata?.["role"] === "cover",
    ) ?? contentPackage.assets.find((asset) => asset.mediaType === "image")
  );
}

export function renderPackageHtml(contentPackage: ContentPackage): {
  html: string;
  contentAssetIds: string[];
} {
  return renderArticleDocumentHtml(contentPackage);
}

export function replaceHtmlAssetUris(
  html: string,
  replacements: ReadonlyMap<string, string>,
): string {
  let result = html;
  for (const [assetId, url] of replacements) {
    result = result.split(articleAssetUri(assetId)).join(escapeHtmlAttribute(url));
  }
  return result;
}

export function renderPackageMarkdown(
  contentPackage: ContentPackage,
  assetUrlMap?: ReadonlyMap<string, string>,
): string {
  const blocks = contentPackage.document.root.children;
  if (!blocks.length) return contentPackage.source.bodyMarkdown;
  const assetById = new Map(contentPackage.assets.map((asset) => [asset.id, asset]));
  return blocks
    .map((block) => renderMarkdownBlock(block, assetById, assetUrlMap))
    .filter((chunk) => chunk.trim().length > 0)
    .join("\n\n");
}

export function renderPackagePlainText(contentPackage: ContentPackage): string {
  const blocks = contentPackage.document.root.children;
  return blocks
    .map((block) => renderPlainBlock(block))
    .filter((chunk) => chunk.trim().length > 0)
    .join("\n\n");
}

export function renderTelegramHtml(contentPackage: ContentPackage): string {
  const lines: string[] = [`<b>${escapeTelegramHtml(contentPackage.document.title)}</b>`];
  if (contentPackage.document.digest.trim()) {
    lines.push(`<i>${escapeTelegramHtml(contentPackage.document.digest.trim())}</i>`);
  }
  for (const block of contentPackage.document.root.children) {
    const rendered = renderTelegramBlock(block);
    if (rendered.trim()) lines.push(rendered);
  }
  return lines.join("\n\n");
}

interface HtmlChunkToken {
  kind: "open" | "close" | "entity" | "text";
  raw: string;
  name?: string;
  void?: boolean;
}

const VOID_HTML_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

function tokenizeHtmlChunks(text: string): HtmlChunkToken[] {
  const tokens: HtmlChunkToken[] = [];
  let index = 0;
  while (index < text.length) {
    const rest = text.slice(index);
    if (rest.startsWith("<")) {
      const close = /^<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>/.exec(rest);
      if (close) {
        tokens.push({ kind: "close", raw: close[0], name: close[1]!.toLowerCase() });
        index += close[0].length;
        continue;
      }
      const open = /^<([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*?)?)(\/?)>/.exec(rest);
      if (open) {
        const name = open[1]!.toLowerCase();
        tokens.push({
          kind: "open",
          raw: open[0],
          name,
          void: open[3] === "/" || VOID_HTML_TAGS.has(name),
        });
        index += open[0].length;
        continue;
      }
      const comment = /^<!--[\s\S]*?-->/.exec(rest);
      if (comment) {
        tokens.push({ kind: "text", raw: comment[0] });
        index += comment[0].length;
        continue;
      }
    }
    if (rest.startsWith("&")) {
      const entity = /^&(?:#\d{1,7}|#x[0-9a-fA-F]{1,6}|[a-zA-Z][a-zA-Z0-9]{1,31});/.exec(rest);
      if (entity) {
        tokens.push({ kind: "entity", raw: entity[0] });
        index += entity[0].length;
        continue;
      }
    }
    const codePoint = text.codePointAt(index)!;
    const raw = String.fromCodePoint(codePoint);
    tokens.push({ kind: "text", raw });
    index += raw.length;
  }
  return tokens;
}

interface OpenHtmlTag {
  name: string;
  open: string;
}

function applyChunkToken(stack: OpenHtmlTag[], token: HtmlChunkToken): OpenHtmlTag[] {
  if (token.kind === "open" && !token.void) {
    return [...stack, { name: token.name!, open: token.raw }];
  }
  if (token.kind === "close") {
    for (let index = stack.length - 1; index >= 0; index -= 1) {
      if (stack[index]!.name === token.name) return stack.slice(0, index);
    }
  }
  return stack;
}

function closingTagsFor(stack: OpenHtmlTag[]): string {
  return stack
    .slice()
    .reverse()
    .map((tag) => `</${tag.name}>`)
    .join("");
}

function plainTextChunks(tokens: HtmlChunkToken[], limit: number): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const token of tokens) {
    if (token.kind === "open" || token.kind === "close") continue;
    if (token.raw.length > limit) {
      if (current) {
        chunks.push(current);
        current = "";
      }
      let piece = "";
      for (const char of token.raw) {
        if (piece.length + char.length > limit) {
          chunks.push(piece);
          piece = "";
        }
        piece += char;
      }
      current = piece;
      continue;
    }
    if (current.length + token.raw.length > limit) {
      if (current) chunks.push(current);
      current = token.raw;
    } else {
      current += token.raw;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * Splits text into chunks no longer than `maxLength` without cutting HTML tags or entities.
 * Open tags are closed at chunk boundaries and reopened in the next chunk; if a tag-heavy input
 * cannot fit, the remaining text falls back to tag-free chunks.
 */
export function splitTextChunks(text: string, maxLength: number): string[] {
  const normalized = text.trim();
  if (!normalized) return [];
  if (normalized.length <= maxLength) return [normalized];
  const limit = Math.max(1, maxLength);
  const tokens = tokenizeHtmlChunks(normalized);
  const chunks: string[] = [];
  let current = "";
  let stack: OpenHtmlTag[] = [];
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index]!;
    const nextStack = applyChunkToken(stack, token);
    const projected = current.length + token.raw.length + closingTagsFor(nextStack).length;
    if (projected <= limit) {
      current += token.raw;
      stack = nextStack;
      index += 1;
      continue;
    }
    if (current.length > 0) {
      chunks.push(current + closingTagsFor(stack));
      const prefix = stack.map((tag) => tag.open).join("");
      const reopenedStack = applyChunkToken(stack, token);
      const freshProjected =
        prefix.length + token.raw.length + closingTagsFor(reopenedStack).length;
      if (freshProjected <= limit) {
        current = prefix + token.raw;
        stack = reopenedStack;
        index += 1;
        continue;
      }
      chunks.push(...plainTextChunks(tokens.slice(index), limit));
      return chunks.filter((chunk) => chunk.length > 0);
    }
    chunks.push(...plainTextChunks(tokens.slice(index), limit));
    return chunks.filter((chunk) => chunk.length > 0);
  }
  if (current.length > 0) chunks.push(current + closingTagsFor(stack));
  return chunks.filter((chunk) => chunk.length > 0);
}

function truncateEscapedTelegramText(raw: string, maxEscapedLength: number): string {
  if (maxEscapedLength <= 0) return "";
  let result = "";
  let used = 0;
  for (const char of raw) {
    const escaped = escapeTelegramHtml(char);
    if (used + escaped.length > maxEscapedLength) break;
    result += escaped;
    used += escaped.length;
  }
  return result;
}

/** Builds a Telegram photo caption within `maxLength` by truncating text before wrapping tags. */
export function buildTelegramCaptionHtml(title: string, digest: string, maxLength = 1024): string {
  const safeTitle = title.trim();
  const safeDigest = digest.trim();
  const full = `<b>${escapeTelegramHtml(safeTitle)}</b>${
    safeDigest ? `\n\n<i>${escapeTelegramHtml(safeDigest)}</i>` : ""
  }`;
  if (full.length <= maxLength) return full;
  const titleBudget = Math.max(0, maxLength - "<b></b>".length);
  const titleHtml = `<b>${truncateEscapedTelegramText(safeTitle, titleBudget)}</b>`;
  if (!safeDigest || titleHtml.length >= maxLength) return titleHtml;
  const remaining = maxLength - titleHtml.length - "\n\n<i></i>".length;
  if (remaining <= 0) return titleHtml;
  const digestHtml = truncateEscapedTelegramText(safeDigest, remaining);
  return digestHtml ? `${titleHtml}\n\n<i>${digestHtml}</i>` : titleHtml;
}

export function renderNotionBlocks(contentPackage: ContentPackage): JsonObject[] {
  const assetById = new Map(contentPackage.assets.map((asset) => [asset.id, asset]));
  const blocks: JsonObject[] = [];
  for (const node of contentPackage.document.root.children) {
    blocks.push(...notionBlocksFromNode(node, assetById));
  }
  return blocks;
}

export function slugifyTitle(title: string, fallbackSeed: string): string {
  const ascii = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  const hash = fallbackSeed.slice(0, 8).toLowerCase();
  return ascii ? `${ascii}-${hash}` : `post-${hash}`;
}

export function buildYamlFrontmatter(
  preset: "standard" | "astro" | "hugo",
  input: {
    title: string;
    digest: string;
    publishedAt: string;
    coverUrl?: string;
    slug: string;
  },
): string {
  const dateOnly = input.publishedAt.slice(0, 10);
  const lines = ["---"];
  lines.push(`title: ${yamlString(input.title)}`);
  if (preset === "astro") {
    lines.push(`description: ${yamlString(input.digest)}`);
    lines.push(`pubDate: ${yamlString(dateOnly)}`);
    if (input.coverUrl) lines.push(`heroImage: ${yamlString(input.coverUrl)}`);
  } else if (preset === "hugo") {
    lines.push(`summary: ${yamlString(input.digest)}`);
    lines.push(`date: ${yamlString(input.publishedAt)}`);
    lines.push(`slug: ${yamlString(input.slug)}`);
    lines.push("draft: false");
    if (input.coverUrl) lines.push(`cover: ${yamlString(input.coverUrl)}`);
  } else {
    lines.push(`description: ${yamlString(input.digest)}`);
    lines.push(`date: ${yamlString(dateOnly)}`);
    lines.push(`slug: ${yamlString(input.slug)}`);
    if (input.coverUrl) lines.push(`cover: ${yamlString(input.coverUrl)}`);
  }
  lines.push("---");
  return lines.join("\n");
}

export function createSimpleProfile(
  definition: PublicationTypeProfileDefinition,
  instructions: string,
): PublicationTypeProfile<JsonObject> {
  return {
    definition,
    instructions,
    outputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["title", "digest"],
      properties: {
        title: { type: "string", minLength: 1 },
        digest: { type: "string" },
      },
    },
    parse(value) {
      return value;
    },
  };
}

export function extensionForMimeType(mimeType: string): string {
  const normalized = mimeType.toLowerCase();
  if (normalized.includes("png")) return "png";
  if (normalized.includes("webp")) return "webp";
  if (normalized.includes("gif")) return "gif";
  if (normalized.includes("svg")) return "svg";
  return "jpg";
}

function renderMarkdownBlock(
  node: DocumentBlock,
  assetById: Map<string, ContentAsset>,
  assetUrlMap?: ReadonlyMap<string, string>,
): string {
  switch (node.type) {
    case "heading":
      return `${"#".repeat(Math.min(6, Math.max(1, node.depth)))} ${renderMarkdownInlines(node.children, assetById, assetUrlMap)}`;
    case "paragraph":
      return renderMarkdownInlines(node.children, assetById, assetUrlMap);
    case "blockquote":
      return node.children
        .map((child) => renderMarkdownBlock(child, assetById, assetUrlMap))
        .join("\n")
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n");
    case "list":
      return node.items
        .map((item, idx) => {
          const marker = node.ordered ? `${(node.start ?? 1) + idx}.` : "-";
          const checkbox = item.checked === undefined ? "" : item.checked ? "[x] " : "[ ] ";
          const body = item.children
            .map((child) => renderMarkdownBlock(child, assetById, assetUrlMap))
            .join("\n  ");
          return `${marker} ${checkbox}${body}`;
        })
        .join("\n");
    case "code":
      return `\`\`\`${node.language ?? ""}\n${node.text}\n\`\`\``;
    case "table": {
      const header = `| ${node.header.map((cell) => renderMarkdownInlines(cell, assetById, assetUrlMap)).join(" | ")} |`;
      const divider = `| ${node.header.map(() => "---").join(" | ")} |`;
      const rows = node.rows.map(
        (row) =>
          `| ${row.map((cell) => renderMarkdownInlines(cell, assetById, assetUrlMap)).join(" | ")} |`,
      );
      return [header, divider, ...rows].join("\n");
    }
    case "thematic-break":
      return "---";
    case "html":
      return "";
  }
}

function renderMarkdownInlines(
  nodes: DocumentInline[],
  assetById: Map<string, ContentAsset>,
  assetUrlMap?: ReadonlyMap<string, string>,
): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case "text":
          return node.text;
        case "strong":
          return `**${renderMarkdownInlines(node.children, assetById, assetUrlMap)}**`;
        case "emphasis":
          return `*${renderMarkdownInlines(node.children, assetById, assetUrlMap)}*`;
        case "strikethrough":
          return `~~${renderMarkdownInlines(node.children, assetById, assetUrlMap)}~~`;
        case "inline-code":
          return `\`${node.text}\``;
        case "link":
          return `[${renderMarkdownInlines(node.children, assetById, assetUrlMap)}](${node.href})`;
        case "line-break":
          return "  \n";
        case "remote-image":
          return `![${node.alt}](${node.sourceUrl})`;
        case "citation":
          return "";
        case "asset": {
          const asset = assetById.get(node.assetId);
          const url =
            assetUrlMap?.get(node.assetId) ??
            (asset?.source.uri.startsWith("http")
              ? asset.source.uri
              : articleAssetUri(node.assetId));
          const alt = node.alt ?? asset?.alt ?? "image";
          return `![${alt}](${url})`;
        }
      }
    })
    .join("");
}

function renderPlainBlock(node: DocumentBlock): string {
  switch (node.type) {
    case "heading":
    case "paragraph":
      return renderPlainInlines(node.children);
    case "blockquote":
      return node.children.map((child) => renderPlainBlock(child)).join("\n");
    case "list":
      return node.items
        .map((item, idx) => {
          const prefix = node.ordered ? `${(node.start ?? 1) + idx}. ` : "• ";
          return `${prefix}${item.children.map((child) => renderPlainBlock(child)).join(" ")}`;
        })
        .join("\n");
    case "code":
      return node.text;
    case "table":
      return [
        node.header.map(renderPlainInlines).join(" | "),
        ...node.rows.map((row) => row.map(renderPlainInlines).join(" | ")),
      ].join("\n");
    case "thematic-break":
      return "———";
    case "html":
      return "";
  }
}

function renderPlainInlines(nodes: DocumentInline[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case "text":
        case "inline-code":
          return node.text;
        case "strong":
        case "emphasis":
        case "strikethrough":
          return renderPlainInlines(node.children);
        case "link":
          return `${renderPlainInlines(node.children)} (${node.href})`;
        case "line-break":
          return "\n";
        case "remote-image":
        case "citation":
        case "asset":
          return "";
      }
    })
    .join("");
}

function renderTelegramBlock(node: DocumentBlock): string {
  switch (node.type) {
    case "heading":
      return `<b>${renderTelegramInlines(node.children)}</b>`;
    case "paragraph":
      return renderTelegramInlines(node.children);
    case "blockquote":
      return `<blockquote>${node.children.map(renderTelegramBlock).join("\n")}</blockquote>`;
    case "list":
      return node.items
        .map((item, idx) => {
          const prefix = node.ordered ? `${(node.start ?? 1) + idx}. ` : "• ";
          return `${prefix}${item.children.map(renderTelegramBlock).join(" ")}`;
        })
        .join("\n");
    case "code":
      return `<pre><code>${escapeTelegramHtml(node.text)}</code></pre>`;
    case "table":
      return `<pre>${escapeTelegramHtml(renderPlainBlock(node))}</pre>`;
    case "thematic-break":
      return "────────";
    case "html":
      return "";
  }
}

function renderTelegramInlines(nodes: DocumentInline[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case "text":
          return escapeTelegramHtml(node.text);
        case "strong":
          return `<b>${renderTelegramInlines(node.children)}</b>`;
        case "emphasis":
          return `<i>${renderTelegramInlines(node.children)}</i>`;
        case "strikethrough":
          return `<s>${renderTelegramInlines(node.children)}</s>`;
        case "inline-code":
          return `<code>${escapeTelegramHtml(node.text)}</code>`;
        case "link":
          return `<a href="${escapeHtmlAttribute(node.href)}">${renderTelegramInlines(node.children)}</a>`;
        case "line-break":
          return "\n";
        case "remote-image":
        case "citation":
        case "asset":
          return "";
      }
    })
    .join("");
}

function escapeTelegramHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function notionBlocksFromNode(
  node: DocumentBlock,
  assetById: Map<string, ContentAsset>,
): JsonObject[] {
  switch (node.type) {
    case "heading": {
      const level = node.depth <= 1 ? "heading_1" : node.depth === 2 ? "heading_2" : "heading_3";
      return [
        { object: "block", type: level, [level]: { rich_text: notionRichText(node.children) } },
      ];
    }
    case "paragraph": {
      if (node.children.length === 1 && node.children[0]?.type === "asset") {
        const asset = assetById.get(node.children[0].assetId);
        if (asset?.source.uri.startsWith("https://")) {
          return [
            {
              object: "block",
              type: "image",
              image: { type: "external", external: { url: asset.source.uri } },
            },
          ];
        }
        return [];
      }
      if (node.children.length === 1 && node.children[0]?.type === "remote-image") {
        if (node.children[0].sourceUrl.startsWith("https://")) {
          return [
            {
              object: "block",
              type: "image",
              image: { type: "external", external: { url: node.children[0].sourceUrl } },
            },
          ];
        }
        return [];
      }
      const rich = notionRichText(node.children);
      return rich.length
        ? [{ object: "block", type: "paragraph", paragraph: { rich_text: rich } }]
        : [];
    }
    case "blockquote": {
      const text = node.children.map(renderPlainBlock).join("\n").slice(0, 1900);
      return text
        ? [
            {
              object: "block",
              type: "quote",
              quote: { rich_text: [{ type: "text", text: { content: text } }] },
            },
          ]
        : [];
    }
    case "list": {
      const blockType = node.ordered ? "numbered_list_item" : "bulleted_list_item";
      return node.items
        .map((item) => {
          const text = item.children.map(renderPlainBlock).join(" ").slice(0, 1900);
          return text
            ? ({
                object: "block",
                type: blockType,
                [blockType]: { rich_text: [{ type: "text", text: { content: text } }] },
              } as JsonObject)
            : undefined;
        })
        .filter((item): item is JsonObject => Boolean(item));
    }
    case "code":
      return [
        {
          object: "block",
          type: "code",
          code: {
            language: normalizeNotionCodeLanguage(node.language),
            rich_text: [{ type: "text", text: { content: node.text.slice(0, 1900) } }],
          },
        },
      ];
    case "table": {
      const fallback = renderPlainBlock(node).slice(0, 1900);
      return fallback
        ? [
            {
              object: "block",
              type: "code",
              code: {
                language: "markdown",
                rich_text: [{ type: "text", text: { content: fallback } }],
              },
            },
          ]
        : [];
    }
    case "thematic-break":
      return [{ object: "block", type: "divider", divider: {} }];
    case "html":
      return [];
  }
}

function notionRichText(
  nodes: DocumentInline[],
  annotations: { bold?: boolean; italic?: boolean; strikethrough?: boolean; code?: boolean } = {},
  linkUrl?: string,
): JsonObject[] {
  const result: JsonObject[] = [];
  for (const node of nodes) {
    switch (node.type) {
      case "text":
        if (node.text) {
          for (let offset = 0; offset < node.text.length; offset += 1900) {
            result.push({
              type: "text",
              text: {
                content: node.text.slice(offset, offset + 1900),
                ...(linkUrl ? { link: { url: linkUrl } } : {}),
              },
              ...(Object.keys(annotations).length ? { annotations } : {}),
            });
          }
        }
        break;
      case "inline-code":
        result.push({
          type: "text",
          text: {
            content: node.text.slice(0, 1900),
            ...(linkUrl ? { link: { url: linkUrl } } : {}),
          },
          annotations: { ...annotations, code: true },
        });
        break;
      case "strong":
        result.push(...notionRichText(node.children, { ...annotations, bold: true }, linkUrl));
        break;
      case "emphasis":
        result.push(...notionRichText(node.children, { ...annotations, italic: true }, linkUrl));
        break;
      case "strikethrough":
        result.push(
          ...notionRichText(node.children, { ...annotations, strikethrough: true }, linkUrl),
        );
        break;
      case "link":
        result.push(...notionRichText(node.children, annotations, node.href));
        break;
      case "line-break":
        result.push({ type: "text", text: { content: "\n" } });
        break;
      case "remote-image":
      case "citation":
      case "asset":
        break;
    }
  }
  return result;
}

function normalizeNotionCodeLanguage(language?: string): string {
  const normalized = (language ?? "").trim().toLowerCase();
  const supported = new Set([
    "bash",
    "c",
    "cpp",
    "css",
    "go",
    "html",
    "java",
    "javascript",
    "json",
    "markdown",
    "python",
    "rust",
    "shell",
    "sql",
    "typescript",
    "yaml",
  ]);
  if (normalized === "ts") return "typescript";
  if (normalized === "js") return "javascript";
  if (normalized === "sh") return "shell";
  if (normalized === "yml") return "yaml";
  return supported.has(normalized) ? normalized : "plain text";
}

function yamlString(value: string): string {
  return JSON.stringify(value);
}
