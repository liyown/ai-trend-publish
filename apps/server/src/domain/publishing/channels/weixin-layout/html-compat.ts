import { parseFragment, serialize } from "parse5";

/**
 * Deterministic cross-platform (WeChat web + desktop + mobile) HTML normalization.
 *
 * WeChat's mobile article renderer injects global `box-sizing:border-box` / `max-width:100%`
 * rules and shrinks/rewrites some markup, while the web/desktop readers and the official account
 * editor keep raw inline styles and whitespace. That makes width:100% + padding overflow, fixed
 * images overflow and newline-separated inline-block cards wrap differently on only one platform.
 * Serializing the parsed tree with explicit compatibility defaults keeps every reader identical.
 */
export function normalizeWeixinHtml(html: string): string {
  if (!html.trim()) return html;
  const fragment = parseFragment(html) as unknown as HtmlNode;
  normalizeNode(fragment, false);
  return serialize(fragment as never);
}

interface HtmlNode {
  nodeName?: string;
  tagName?: string;
  value?: string;
  attrs?: Array<{ name: string; value: string }>;
  childNodes?: HtmlNode[];
}

const PRESERVE_WHITESPACE_TAGS = new Set(["pre", "code"]);
const INLINE_TEXT_TAGS = new Set([
  "a",
  "abbr",
  "b",
  "br",
  "code",
  "del",
  "em",
  "hr",
  "i",
  "ins",
  "kbd",
  "mark",
  "q",
  "s",
  "samp",
  "small",
  "span",
  "strong",
  "sub",
  "sup",
  "time",
  "u",
  "var",
]);
const VOID_TAGS = new Set(["br", "hr", "img", "col", "source", "wbr"]);

const BLOCK_TAGS = new Set([
  "article",
  "aside",
  "blockquote",
  "caption",
  "dd",
  "div",
  "dl",
  "dt",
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
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "ul",
]);

function normalizeNode(node: HtmlNode, preserveWhitespace: boolean): void {
  if (node.nodeName === "#text" || !node.childNodes?.length) {
    if (node.tagName && node.attrs) {
      normalizeAttributes(node.tagName.toLowerCase(), node.attrs);
    }
    return;
  }
  const tag = (node.tagName ?? node.nodeName ?? "").toLowerCase();
  const preserve = preserveWhitespace || PRESERVE_WHITESPACE_TAGS.has(tag);
  if (tag && node.attrs) normalizeAttributes(tag, node.attrs);
  const children = node.childNodes;
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index]!;
    if (
      !preserve &&
      child.nodeName === "#text" &&
      child.value &&
      /^[\t\n\r ]+$/.test(child.value) &&
      /[\r\n]/.test(child.value)
    ) {
      // Strip indentation between block elements, but collapse to a single space between inline
      // siblings so words/links separated by a newline don't visually glue together. Full-width
      // spaces (U+3000) and NBSP are meaningful content and are never matched above.
      const previous = previousMeaningfulSibling(children, index);
      const next = nextMeaningfulSibling(children, index);
      child.value = isInlineSibling(previous) && isInlineSibling(next) ? " " : "";
      continue;
    }
    normalizeNode(child, preserve);
  }
}

function previousMeaningfulSibling(children: HtmlNode[], index: number): HtmlNode | undefined {
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const sibling = children[cursor]!;
    if (sibling.nodeName === "#text" && !sibling.value) continue;
    return sibling;
  }
  return undefined;
}

function nextMeaningfulSibling(children: HtmlNode[], index: number): HtmlNode | undefined {
  for (let cursor = index + 1; cursor < children.length; cursor += 1) {
    const sibling = children[cursor]!;
    if (sibling.nodeName === "#text" && !sibling.value) continue;
    return sibling;
  }
  return undefined;
}

function isInlineSibling(node: HtmlNode | undefined): boolean {
  if (!node) return false;
  if (node.nodeName === "#text") return Boolean(node.value?.trim());
  const tag = (node.tagName ?? "").toLowerCase();
  return Boolean(tag) && !BLOCK_TAGS.has(tag);
}

function normalizeAttributes(tag: string, attrs: Array<{ name: string; value: string }>): void {
  if (tag === "img") {
    const styleAttr = attrs.find((attr) => attr.name === "style");
    if (styleAttr) {
      styleAttr.value = ensureStyleDefaults(styleAttr.value, {
        "max-width": "100%",
        height: "auto",
      });
    } else {
      attrs.push({
        name: "style",
        value: "max-width:100%;height:auto",
      });
    }
    return;
  }
  if (INLINE_TEXT_TAGS.has(tag) || VOID_TAGS.has(tag)) return;
  const styleAttr = attrs.find((attr) => attr.name === "style");
  if (!styleAttr) {
    if (tag === "table") {
      attrs.push({ name: "style", value: "max-width:100%;box-sizing:border-box" });
    }
    return;
  }
  styleAttr.value = ensureStyleDefaults(styleAttr.value, {
    "box-sizing": "border-box",
    "max-width": "100%",
  });
}

function ensureStyleDefaults(style: string, defaults: Record<string, string>): string {
  const present = scanStyleProperties(style);
  const missing = Object.entries(defaults).filter(([property]) => !present.has(property));
  if (!missing.length) return style;
  // Preserve the original style text verbatim (values such as url(data:...;base64,...) contain
  // semicolons) and only append the missing declarations.
  const trimmed = style.trim().replace(/;+$/, "");
  const suffix = missing.map(([property, value]) => `${property}:${value}`).join(";");
  return trimmed ? `${trimmed};${suffix}` : suffix;
}

function scanStyleProperties(style: string): Set<string> {
  const properties = new Set<string>();
  let current = "";
  let depth = 0;
  let quote: string | undefined;
  const flush = () => {
    const separator = current.indexOf(":");
    if (separator > 0) {
      const property = current.slice(0, separator).trim().toLowerCase();
      if (property) properties.add(property);
    }
    current = "";
  };
  for (const character of style) {
    if (quote) {
      current += character;
      if (character === quote) quote = undefined;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      current += character;
      continue;
    }
    if (character === "(") depth += 1;
    if (character === ")") depth = Math.max(0, depth - 1);
    if (character === ";" && depth === 0) {
      flush();
      continue;
    }
    current += character;
  }
  flush();
  return properties;
}
