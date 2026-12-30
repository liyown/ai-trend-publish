import type { Token, Tokens } from "marked";
import type { ArticleAssetRequestNode, ArticleBlockNode, ArticleInlineNode } from "./domain.ts";

export function blockNodes(
  tokens: Token[],
  path: string,
): ArticleBlockNode<ArticleAssetRequestNode>[] {
  const result: ArticleBlockNode<ArticleAssetRequestNode>[] = [];
  for (const [index, token] of tokens.entries()) {
    const id = `${path}:${index}`;
    switch (token.type) {
      case "space":
      case "def":
        break;
      case "heading":
        result.push({
          id,
          type: "heading",
          depth: token.depth ?? 1,
          children: inlineNodes(token.tokens ?? textToken(token.text), `${id}:inline`),
        });
        break;
      case "paragraph":
      case "text":
        result.push({
          id,
          type: "paragraph",
          children: inlineNodes(
            ("tokens" in token ? token.tokens : undefined) ?? textToken(token.text),
            `${id}:inline`,
          ),
        });
        break;
      case "blockquote":
        result.push({
          id,
          type: "blockquote",
          children: blockNodes(token.tokens ?? [], `${id}:quote`),
        });
        break;
      case "list": {
        const list = token as Tokens.List;
        result.push({
          id,
          type: "list",
          ordered: Boolean(list.ordered),
          ...(typeof list.start === "number" ? { start: list.start } : {}),
          items: (list.items ?? []).map((item, itemIndex) => ({
            id: `${id}:item:${itemIndex}`,
            ...(typeof item.checked === "boolean" ? { checked: item.checked } : {}),
            children: blockNodes(item.tokens ?? [], `${id}:item:${itemIndex}`),
          })),
        });
        break;
      }
      case "code":
        result.push({
          id,
          type: "code",
          ...(token.lang?.trim() ? { language: token.lang.trim() } : {}),
          text: token.text ?? "",
        });
        break;
      case "table": {
        const table = token as Tokens.Table;
        result.push({
          id,
          type: "table",
          header: (table.header ?? []).map((cell, cellIndex) =>
            inlineNodes(cell.tokens ?? textToken(cell.text), `${id}:header:${cellIndex}`),
          ),
          rows: (table.rows ?? []).map((row, rowIndex) =>
            row.map((cell, cellIndex) =>
              inlineNodes(
                cell.tokens ?? textToken(cell.text),
                `${id}:row:${rowIndex}:${cellIndex}`,
              ),
            ),
          ),
          align: table.align ?? [],
        });
        break;
      }
      case "hr":
        result.push({ id, type: "thematic-break" });
        break;
      case "html":
        result.push({ id, type: "html", html: token.text ?? token.raw ?? "" });
        break;
      default:
        result.push({
          id,
          type: "paragraph",
          children: [
            {
              id: `${id}:inline:0`,
              type: "text",
              text: ("text" in token ? token.text : undefined) ?? token.raw ?? "",
            },
          ],
        });
    }
  }
  return result;
}

export function inlineNodes(
  tokens: Token[],
  path: string,
): ArticleInlineNode<ArticleAssetRequestNode>[] {
  return tokens.flatMap((token, index): ArticleInlineNode<ArticleAssetRequestNode>[] => {
    const id = `${path}:${index}`;
    switch (token.type) {
      case "text":
      case "escape":
        return [{ id, type: "text", text: decodeHtmlText(token.text ?? token.raw ?? "") }];
      case "strong":
        return [
          {
            id,
            type: "strong",
            children: inlineNodes(token.tokens ?? textToken(token.text), `${id}:strong`),
          },
        ];
      case "em":
        return [
          {
            id,
            type: "emphasis",
            children: inlineNodes(token.tokens ?? textToken(token.text), `${id}:emphasis`),
          },
        ];
      case "del":
        return [
          {
            id,
            type: "strikethrough",
            children: inlineNodes(token.tokens ?? textToken(token.text), `${id}:delete`),
          },
        ];
      case "codespan":
        return [{ id, type: "inline-code", text: token.text ?? "" }];
      case "br":
        return [{ id, type: "line-break" }];
      case "link": {
        const href = token.href ?? "";
        const labelNodes = inlineNodes(token.tokens ?? textToken(token.text), `${id}:link`);
        if (href.startsWith("evidence://")) {
          return [
            {
              id,
              type: "citation",
              evidenceId: referenceId(href, "evidence://"),
              label: inlineText(labelNodes) || "来源",
            },
          ];
        }
        if (href.startsWith("asset-request://")) {
          return [
            {
              id,
              type: "asset-request",
              requestId: referenceId(href, "asset-request://"),
              alt: inlineText(labelNodes),
              ...(token.title ? { title: token.title } : {}),
            },
          ];
        }
        return [
          {
            id,
            type: "link",
            href,
            ...(token.title ? { title: token.title } : {}),
            children: labelNodes,
          },
        ];
      }
      case "image": {
        const href = token.href ?? "";
        if (href.startsWith("asset-request://")) {
          return [
            {
              id,
              type: "asset-request",
              requestId: referenceId(href, "asset-request://"),
              alt: decodeHtmlText(token.text ?? ""),
              ...(token.title ? { title: decodeHtmlText(token.title) } : {}),
            },
          ];
        }
        return [
          {
            id,
            type: "remote-image",
            sourceUrl: href,
            alt: decodeHtmlText(token.text ?? ""),
            ...(token.title ? { title: decodeHtmlText(token.title) } : {}),
          },
        ];
      }
      default:
        return [
          { id, type: "text", text: ("text" in token ? token.text : undefined) ?? token.raw ?? "" },
        ];
    }
  });
}

/**
 * Marked 4 misparses adjacent strong spans wrapped in ASCII quotes, especially in CJK prose.
 * Curly quotes preserve the author-visible content while producing stable inline tokens.
 */
export function normalizeMarkdownTypography(value: string): string {
  return value
    .replace(/\*\*(?:&quot;|")([^\n]*?)(?:&quot;|")\*\*/g, "**“$1”**")
    .replace(/\*\*'([^\n]*?)'\*\*/g, "**‘$1’**");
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
    const hexadecimal = normalized.match(/^&#x([\da-f]+);$/i)?.[1];
    const decimal = normalized.match(/^&#(\d+);$/)?.[1];
    const codePoint = Number.parseInt(hexadecimal ?? decimal ?? "", hexadecimal ? 16 : 10);
    return Number.isSafeInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
      ? String.fromCodePoint(codePoint)
      : entity;
  });
}

export function containsRawHtml(tokens: Token[]): boolean {
  for (const token of tokens) {
    if (token.type === "html") return true;
    if ("tokens" in token && token.tokens && containsRawHtml(token.tokens)) return true;
    if ("items" in token && token.items && containsRawHtml(token.items)) return true;
    if ("header" in token) {
      for (const cell of token.header ?? []) {
        if (cell.tokens && containsRawHtml(cell.tokens)) return true;
      }
    }
    if ("rows" in token) {
      for (const row of token.rows ?? []) {
        for (const cell of row) {
          if (cell.tokens && containsRawHtml(cell.tokens)) return true;
        }
      }
    }
  }
  return false;
}

function textToken(value?: string): Token[] {
  return value ? [{ type: "text", raw: value, text: value }] : [];
}

function inlineText(nodes: ArticleInlineNode<ArticleAssetRequestNode>[]): string {
  return nodes
    .map((node) => {
      if (node.type === "text" || node.type === "inline-code") return node.text;
      if (
        node.type === "emphasis" ||
        node.type === "strong" ||
        node.type === "strikethrough" ||
        node.type === "link"
      ) {
        return inlineText(node.children);
      }
      return "";
    })
    .join("");
}

function referenceId(href: string, scheme: string): string {
  const encoded = href.slice(scheme.length).split(/[?#]/, 1)[0] ?? "";
  try {
    return decodeURIComponent(encoded).trim();
  } catch {
    return encoded.trim();
  }
}
