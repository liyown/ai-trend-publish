export const WEIXIN_LAYOUT_SCHEMA_VERSION = "weixin-html-layout.v2" as const;
export const WEIXIN_LAYOUT_COMPILER_VERSION = "2" as const;
export const WEIXIN_LAYOUT_TEMPLATE_KIND = "weixin-html-layout" as const;
export const WEIXIN_TEMPLATE_AUTHORING_PROMPT_VERSION = "weixin-layout-authoring.v2" as const;
export const WEIXIN_HTML_SPEC_VERSION = "weixin-html-spec.v2" as const;
export const WEIXIN_HTML_MAX_BYTES = 2 * 1024 * 1024;

export const componentKinds = [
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
export const weixinLayoutIdRegex = new RegExp(WEIXIN_LAYOUT_ID_PATTERN);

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

export const enumeratedStyleValues: Record<string, readonly string[]> = {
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
