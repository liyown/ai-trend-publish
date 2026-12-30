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

function normalizeNode(node: HtmlNode, preserveWhitespace: boolean): void {
  if (node.nodeName === "#text") {
    if (!preserveWhitespace && node.value && !node.value.trim() && /[\r\n]/.test(node.value)) {
      // Indentation/newlines between tags are invisible on mobile (and can become &nbsp; or
      // inline-block gaps on some readers); strip them so every platform sees the same DOM.
      node.value = "";
    }
    return;
  }
  const tag = (node.tagName ?? node.nodeName ?? "").toLowerCase();
  const preserve = preserveWhitespace || PRESERVE_WHITESPACE_TAGS.has(tag);
  if (tag && node.attrs) {
    normalizeAttributes(tag, node.attrs);
  }
  for (const child of node.childNodes ?? []) normalizeNode(child, preserve);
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
  const declarations = parseDeclarations(style);
  const present = new Set(declarations.map(([property]) => property));
  let changed = false;
  for (const [property, value] of Object.entries(defaults)) {
    if (present.has(property)) continue;
    declarations.push([property, value]);
    changed = true;
  }
  if (!changed) return style;
  return declarations.map(([property, value]) => `${property}:${value}`).join(";");
}

function parseDeclarations(style: string): Array<[string, string]> {
  const declarations: Array<[string, string]> = [];
  for (const raw of style.split(";")) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const separator = trimmed.indexOf(":");
    if (separator <= 0) continue;
    const property = trimmed.slice(0, separator).trim().toLowerCase();
    const value = trimmed.slice(separator + 1).trim();
    if (property && value) declarations.push([property, value]);
  }
  return declarations;
}
