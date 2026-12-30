import {
  computeContentAssetChecksum,
  decodeContentDataUri,
  encodeContentDataUri,
  type ContentAsset,
  type ContentPackage,
} from "#article";
import { ReactAgent, type AgentTool } from "#agent";
import {
  environmentAwareFetch,
  safePublicFetch,
  type ChatClient,
  type HostLookup,
  type ImageClient,
} from "#connectors";
import { ContentAssetMediaType, type JsonObject, type JsonValue } from "@trendpublish/contracts";
import { TaskEffect, type TaskContext } from "#runtime";
import { objectStorageUri, type ObjectStorage } from "#storage";
import { optionalText, requiredText } from "#shared/validation";
import type { ChannelAccount, PublicationDestination } from "../domain.ts";
import { generateImageWithPolling } from "../image-asset.ts";
import type { ResolvedPublicationLayout } from "../layout-policy.ts";
import { createDefaultWeixinCoverAsset } from "./weixin-default-cover.ts";
import { WEIXIN_ARTICLE_PROFILE, type WeixinArticleVariantPayload } from "./weixin-profile.ts";
import {
  WEIXIN_HTML_MAX_BYTES,
  WEIXIN_HTML_SPEC_VERSION,
  WEIXIN_LAYOUT_COMPILER_VERSION,
  checkpointWeixinHtml,
  compileWeixinLayout,
  templateAssetToContentAsset,
  type WeixinLayoutNode,
  type WeixinLayoutPlan,
  type WeixinLayoutRender,
} from "./weixin-layout/index.ts";

const GENERATED_IMAGE_MAX_BYTES = 25 * 1024 * 1024;

export interface WeixinArticlePreparationAgentOptions {
  model: ChatClient;
  image?: ImageClient;
  task: TaskContext;
  fetcher?: typeof fetch;
  objectStorage?: ObjectStorage;
  /** DNS resolver override for safe public image fetches (tests). */
  lookup?: HostLookup;
  maxTurns?: number;
}

export interface WeixinArticlePreparationInput {
  contentPackage: ContentPackage;
  destination: PublicationDestination;
  account: ChannelAccount;
  layout: ResolvedPublicationLayout;
}

export interface WeixinArticlePreparationResult {
  payload: WeixinArticleVariantPayload;
  render: WeixinLayoutRender;
  generatedAssets: ContentAsset[];
  templateAssets: ContentAsset[];
}

/** Shared content-preparation runtime used by real publication and template previews. */
export class WeixinArticlePreparationAgent {
  constructor(private readonly options: WeixinArticlePreparationAgentOptions) {}

  toolNames(layout: ResolvedPublicationLayout): string[] {
    return layout.outputMode === "prompt_only"
      ? [
          "get_weixin_html_spec",
          "create_layout_asset",
          "checkpoint_weixin_html",
          "create_cover_asset",
          "submit_weixin_article",
        ]
      : [
          "inspect_weixin_template",
          "create_layout_asset",
          "render_weixin_template",
          "create_cover_asset",
          "submit_weixin_article",
        ];
  }

  async prepare(input: WeixinArticlePreparationInput): Promise<WeixinArticlePreparationResult> {
    const { contentPackage, destination, account, layout } = input;
    const generatedAssets = new Map<string, ContentAsset>();
    const renders = new Map<string, WeixinLayoutRender>();
    const templateAssets = layout.dsl?.assets.map(templateAssetToContentAsset) ?? [];
    let defaultCoverAsset: ContentAsset | undefined;
    const ensureDefaultCover = async (
      signal?: AbortSignal,
      alt?: string,
    ): Promise<ContentAsset> => {
      if (!defaultCoverAsset) {
        defaultCoverAsset = await createDefaultWeixinCoverAsset({
          title: contentPackage.document.title,
          digest: contentPackage.document.digest,
          alt,
          objectStorage: this.options.objectStorage,
          signal,
        });
      }
      generatedAssets.set(defaultCoverAsset.id, defaultCoverAsset);
      return defaultCoverAsset;
    };
    const hasPackageImage = contentPackage.assets.some(
      (asset) => asset.mediaType === ContentAssetMediaType.Image,
    );
    if (!this.options.image && !hasPackageImage) {
      await ensureDefaultCover();
    }
    const availableAssets = () => [
      ...contentPackage.assets,
      ...templateAssets,
      ...generatedAssets.values(),
    ];
    const createAssetTool = (name: "create_layout_asset" | "create_cover_asset"): AgentTool => ({
      name,
      version: "2",
      effect: TaskEffect.Unsafe,
      description:
        name === "create_cover_asset"
          ? this.options.image
            ? "生成并冻结本次微信图文封面。返回的 assetId 必须原样提交。"
            : "获取并冻结内置默认微信图文封面（当前未配置生图连接）。返回的 assetId 必须原样提交。"
          : "为当前布局生成并冻结背景、纹理、插图或装饰素材。DSL 模式可将 assetId 绑定到动态槽位；动态 HTML 模式可在 HTML 中使用对应 asset:// URI。",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["prompt", "alt"],
        properties: {
          prompt: { type: "string", minLength: 1, maxLength: 4_000 },
          alt: { type: "string", minLength: 1, maxLength: 500 },
          aspectRatio: { type: "string", maxLength: 30 },
          slotId: { type: "string", maxLength: 64 },
        },
      },
      execute: async (value, toolContext) => {
        const asset =
          name === "create_cover_asset" && !this.options.image
            ? await ensureDefaultCover(toolContext.signal, optionalText(value.alt))
            : await createWeixinGeneratedAsset({
                image: this.options.image,
                prompt: requiredText(value.prompt, "图片提示词"),
                alt: requiredText(value.alt, "图片替代文本"),
                aspectRatio:
                  optionalText(value.aspectRatio) ??
                  (name === "create_cover_asset" ? "16:9" : "1:1"),
                signal: toolContext.signal,
                traceId: toolContext.task.jobId,
                taskId: toolContext.task.taskId,
                task: toolContext.task,
                fetcher: this.options.fetcher ?? environmentAwareFetch,
                objectStorage: this.options.objectStorage,
                lookup: this.options.lookup,
                source: name,
              });
        return {
          assetId: asset.id,
          assetUri: `asset://${encodeURIComponent(asset.id)}`,
          mimeType: asset.mimeType ?? "image/png",
          slotId: optionalText(value.slotId) ?? null,
          asset: asset as unknown as JsonValue,
        } as JsonValue;
      },
      observe: (value) => {
        if (!isJsonObject(value) || !isContentAsset(value.asset)) {
          throw new Error("图片生成检查点损坏");
        }
        generatedAssets.set(value.asset.id, value.asset);
      },
      observation: (value) =>
        isJsonObject(value)
          ? {
              assetId: value.assetId ?? null,
              assetUri: value.assetUri ?? null,
              mimeType: value.mimeType ?? null,
              slotId: value.slotId ?? null,
            }
          : value,
    });

    const modeTools: AgentTool[] =
      layout.outputMode === "prompt_only"
        ? [
            {
              name: "get_weixin_html_spec",
              version: WEIXIN_HTML_SPEC_VERSION,
              description:
                "读取微信公众号动态 HTML 的标签、内联样式、素材 URI、体积和提交字段规范。生成完整 HTML 前调用。",
              inputSchema: { type: "object", additionalProperties: false, properties: {} },
              execute: async () => weixinHtmlSpec(),
            },
            {
              name: "checkpoint_weixin_html",
              version: WEIXIN_LAYOUT_COMPILER_VERSION,
              description:
                "冻结模型直接生成的完整微信 contentHtml 并返回 renderId。不经过 DSL，也不检查正文顺序或样式 Schema，但会校验源文章正文段落覆盖；HTML 必须非空、不超过 2MB 且保留正文内容。",
              inputSchema: {
                type: "object",
                additionalProperties: false,
                required: ["contentHtml"],
                properties: {
                  contentHtml: {
                    type: "string",
                    minLength: 1,
                    maxLength: WEIXIN_HTML_MAX_BYTES,
                  },
                },
              },
              execute: async (value) =>
                (await checkpointWeixinHtml({
                  contentPackage,
                  destinationId: destination.id,
                  strategy: layout.selection,
                  templateChecksum: layout.templateChecksum,
                  contentHtml: requiredText(value.contentHtml, "微信 HTML"),
                  availableAssets: availableAssets(),
                })) as unknown as JsonValue,
              observe: (value) => {
                const render = parseStoredRender(value);
                renders.set(render.renderId, render);
              },
              observation: renderObservation,
            },
          ]
        : [
            {
              name: "inspect_weixin_template",
              version: WEIXIN_LAYOUT_COMPILER_VERSION,
              description:
                "读取本次固定 DSL v2 的组件、结构化样式、固定素材和动态素材槽位。生成布局树前调用。",
              inputSchema: { type: "object", additionalProperties: false, properties: {} },
              execute: async () => ({
                compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
                templateName: layout.templateName ?? null,
                templateVersion: layout.templateVersion ?? null,
                prompt: layout.prompt,
                dsl: layout.dsl as unknown as JsonValue,
              }),
              observation: (value) => value,
            },
            {
              name: "render_weixin_template",
              version: WEIXIN_LAYOUT_COMPILER_VERSION,
              description:
                "用固定 DSL v2 编译递归布局树。展平后的正文 nodeId 必须完整、唯一且与文章顺序完全一致；assetBindings 绑定动态素材槽位。",
              inputSchema: {
                type: "object",
                additionalProperties: false,
                required: ["root", "assetBindings"],
                properties: {
                  root: { type: "object", description: "递归 group/content 布局树" },
                  assetBindings: {
                    type: "object",
                    additionalProperties: { type: "string", minLength: 1 },
                  },
                },
              },
              execute: async (value) =>
                (await compileWeixinLayout({
                  contentPackage,
                  destinationId: destination.id,
                  strategy: layout.selection,
                  dsl: layout.dsl!,
                  templateChecksum: layout.templateChecksum,
                  layoutPlan: parseLayoutPlan(value),
                  additionalAssets: [...generatedAssets.values()],
                })) as unknown as JsonValue,
              observe: (value) => {
                const render = parseStoredRender(value);
                renders.set(render.renderId, render);
              },
              observation: renderObservation,
            },
          ];

    const payload = await new ReactAgent(this.options.model).run({
      system: buildSystemPrompt(layout, Boolean(this.options.image)),
      user: JSON.stringify({
        identity: contentPackage.identity,
        article: {
          title: contentPackage.document.title,
          digest: contentPackage.document.digest,
          document: contentPackage.document,
          source: contentPackage.source,
        },
        assets: availableAssets().map((asset) => ({
          id: asset.id,
          uri: `asset://${encodeURIComponent(asset.id)}`,
          mediaType: asset.mediaType,
          mimeType: asset.mimeType,
          alt: asset.alt,
          caption: asset.caption,
          templateAsset: asset.metadata?.templateAsset === true,
          defaultCover: asset.metadata?.fallback === true,
        })),
        destination: {
          id: destination.id,
          publicationType: destination.publicationType,
          options: destination.options,
        },
        account: { id: account.id, name: account.name },
        layout: {
          outputMode: layout.outputMode,
          prompt: layout.prompt,
          source: layout.source,
          templateName: layout.templateName,
          templateVersion: layout.templateVersion,
          nodeOrder: contentPackage.document.root.children.map((node) => ({
            id: node.id,
            type: node.type,
          })),
        },
      }),
      tools: [
        modeTools[0]!,
        createAssetTool("create_layout_asset"),
        modeTools[1]!,
        createAssetTool("create_cover_asset"),
      ],
      terminal: {
        name: "submit_weixin_article",
        description:
          "提交标题、摘要、当前会话已冻结的 renderId、封面和微信发布字段。不得直接提交任意 HTML 或布局树。",
        inputSchema: WEIXIN_ARTICLE_PROFILE.outputSchema,
        parse: (value: JsonObject) => {
          const article = WEIXIN_ARTICLE_PROFILE.parse(value);
          const render = renders.get(article.renderId);
          if (!render)
            throw new Error("renderId 不属于当前准备会话，请先完成 HTML 或 DSL 渲染检查点");
          const assetIds = new Set(availableAssets().map((asset) => asset.id));
          if (!assetIds.has(article.coverAssetId))
            throw new Error("微信渠道稿引用了不存在的封面资源");
          for (const assetId of render.contentAssetIds) {
            if (!assetIds.has(assetId))
              throw new Error(`微信渠道稿引用了不存在的正文资源 ${assetId}`);
          }
          return { payload: article, render };
        },
      },
      task: this.options.task.scope("weixin-preparation-agent"),
      budget: { maxTurns: this.options.maxTurns ?? 10 },
    });
    return {
      ...payload,
      generatedAssets: [...generatedAssets.values()],
      templateAssets,
    };
  }
}

function buildSystemPrompt(layout: ResolvedPublicationLayout, hasImageClient: boolean): string {
  const mode =
    layout.outputMode === "prompt_only"
      ? [
          "当前是动态 HTML 模式。先读取 HTML 规范（含 qualityRules 与 wechatCss），再根据完整文章与固定 Prompt 直接生成完整 contentHtml，并调用 checkpoint_weixin_html。",
          "该模式允许你自由重排和组织 HTML 样式；系统不会用 DSL 替你兜底，但会校验正文段落覆盖与真机质量护栏，必须保留源文章正文内容。",
          "默认审美：白底深色正文、克制耐看，像真人编辑排版而非 AI 模板。禁止整页米黄底、通篇圆角卡片、「关键数字」KPI 卡片、正文重复大标题、[来源] 徽标。",
          "微信兼容：文字容器只用纯色背景，切勿把浅色文字叠在 background-image 上（微信会过滤背景图导致真机隐身）。",
          "跨端一致（网页端 / 电脑端 / 手机端）：只用 block / inline-block / flex（flex 间距用 margin，不要用 gap）布局；禁止 position、float、grid、calc()、伪元素和标签间换行缩进占位，否则网页端与手机端会排版不一致。",
        ]
      : [
          "当前是固定 DSL 模式。先读取模板，再生成递归布局树和素材绑定并调用 render_weixin_template。",
          "不得改写正文；展平后的正文节点必须完整、唯一且顺序不变。",
        ];
  const assetGuidance = hasImageClient
    ? "背景、纹理或装饰需要新素材时调用 create_layout_asset；缺少封面时调用 create_cover_asset。"
    : "当前发布账号未配置图片生成连接：系统已提供内置默认封面素材（标记 defaultCover: true；若调用 create_cover_asset 也会返回默认封面），请直接使用默认封面或文章已有图片作为 coverAssetId，不要调用 create_layout_asset。";
  return [
    "你是独立的微信公众号内容准备 ReAct Agent。只准备当前目的地，不执行外部上传或真实发布。",
    ...mode,
    `固定排版约束：${layout.prompt}`,
    assetGuidance,
    "完成渲染后必须调用 submit_weixin_article，且只能提交 renderId、标题、摘要、封面和发布字段。",
    "没有内置模板或 HTML 回退；任一必要步骤失败时如实失败。",
  ].join("\n");
}

function weixinHtmlSpec(): JsonValue {
  return {
    specVersion: WEIXIN_HTML_SPEC_VERSION,
    contentHtml: {
      maxBytes: WEIXIN_HTML_MAX_BYTES,
      preferredTags: [
        "section",
        "header",
        "p",
        "h1",
        "h2",
        "h3",
        "blockquote",
        "strong",
        "em",
        "ul",
        "ol",
        "li",
        "table",
        "thead",
        "tbody",
        "tr",
        "th",
        "td",
        "pre",
        "code",
        "figure",
        "figcaption",
        "img",
        "hr",
        "a",
      ],
      styleMode: "inline",
      assetUri: "asset://<encoded assetId>",
      qualityRules: [
        "默认干净耐看：白底深色正文（如 #333），不要整页米黄底/灰底，不要通篇圆角白卡片堆叠。",
        "公众号已原生显示标题，正文禁止再用 h1 或头图卡片重复大标题；小节用 h2/h3。",
        "禁止把内部引用渲染成 [来源] 徽标或灰框，禁止出现 evidence:// 链接；引用要么去除，要么在文末用一段自然文字交代。",
        "禁止模板化 AI 排版：不要「关键数字/摘要」KPI 指标卡片、不要满屏分栏卡片、不要无意义的装饰色块。",
        "段落以文字为主，行高 1.6-1.9、正文字号 15-17px、段间距自然；重点用 strong，少用色块。",
      ],
      wechatCss: [
        "微信会过滤 background 简写中的背景图：文字容器只用纯色 background-color，不要把浅色文字叠在 background-image 上（真机会隐身）。",
        "背景图只用于独立的 img/figure 或纯装饰容器，且深色底上的浅字必须改用纯色深底保证对比。",
        "只用内联 style，禁止 <style>、<link>、@import、class 选择器与外部字体。",
        "跨端一致（公众号网页端 / 电脑端 / 手机端）：布局只用 block / inline-block / flex；flex 的子元素间距用 margin，禁止 gap、position、float、display:grid、calc()、伪元素与 font-size 使用 rem/em；所有容器显式使用 box-sizing:border-box 与不超过 100% 的宽度，图片使用 max-width:100%;height:auto。",
        "不要依赖 HTML 标签之间的换行或缩进制造间距；多列卡片必须使用 expand 可换行或纵向堆叠，避免在较宽的网页端与较窄的手机端折行结果不同。",
      ],
      note: "系统会确定性归一化跨端兼容样式（box-sizing / max-width / 图片自适应 / 去标签间换行），并检查非空、体积、素材引用、正文段落覆盖与质量护栏（内部引用外泄/重复大标题/浅字叠背景图/禁止标签/position/grid/float/calc/gap）。",
    },
    submit: {
      fields: ["renderId", "title", "digest", "coverAssetId"],
      contentHtmlForbidden: true,
    },
  };
}

export async function createWeixinGeneratedAsset(input: {
  image?: ImageClient;
  prompt: string;
  alt: string;
  aspectRatio: string;
  signal: AbortSignal;
  traceId: string;
  taskId?: string;
  task?: TaskContext;
  fetcher: typeof fetch;
  objectStorage?: ObjectStorage;
  lookup?: HostLookup;
  source: string;
}): Promise<ContentAsset> {
  if (!input.image) throw new Error("发布器未配置可用的图片生成连接");
  const output = await generateImageWithPolling({
    image: input.image,
    request: { prompt: input.prompt, aspect_ratio: input.aspectRatio },
    signal: input.signal,
    traceId: input.traceId,
    taskId: input.taskId,
    task: input.task,
  });
  const first = output.images[0];
  if (!first) throw new Error("图片连接没有返回素材");
  let bytes: Uint8Array;
  let mimeType: string;
  if (first.base64) {
    mimeType = first.mimeType ?? "image/png";
    bytes = decodeContentDataUri(`data:${mimeType};base64,${first.base64}`).bytes;
  } else if (first.url) {
    const fetched = await safePublicFetch(first.url, {
      fetcher: input.fetcher,
      signal: input.signal,
      lookup: input.lookup,
      maxBytes: GENERATED_IMAGE_MAX_BYTES,
      resourceLabel: "图片资源",
    });
    bytes = fetched.bytes;
    mimeType = fetched.contentType || first.mimeType || "image/jpeg";
  } else {
    throw new Error("图片连接返回的素材没有 URL 或 Base64 内容");
  }
  if (!bytes.byteLength) throw new Error("图片连接返回了空素材");
  const checksum = await computeContentAssetChecksum(bytes);
  const sourceUri = input.objectStorage
    ? await storeGeneratedAsset(input.objectStorage, bytes, mimeType, checksum, input.source)
    : encodeContentDataUri(bytes, mimeType);
  return {
    id: `asset-${checksum.slice(0, 20)}`,
    mediaType: ContentAssetMediaType.Image,
    source: { uri: sourceUri },
    mimeType,
    checksum,
    alt: input.alt,
    metadata: { generatedBy: input.source },
  };
}

async function storeGeneratedAsset(
  objects: ObjectStorage,
  bytes: Uint8Array,
  mimeType: string,
  checksum: string,
  source: string,
): Promise<string> {
  const extension =
    mimeType === "image/png"
      ? "png"
      : mimeType === "image/webp"
        ? "webp"
        : mimeType === "image/gif"
          ? "gif"
          : "jpg";
  const key = `assets/${checksum}.${extension}`;
  await objects.put({ key, body: bytes, contentType: mimeType, metadata: { checksum, source } });
  return objectStorageUri(key);
}

function parseLayoutPlan(value: JsonObject): WeixinLayoutPlan {
  if (!isJsonObject(value.root)) throw new Error("微信布局计划必须包含 root");
  if (!isJsonObject(value.assetBindings)) throw new Error("微信布局计划必须包含 assetBindings");
  const bindings: Record<string, string> = {};
  for (const [key, item] of Object.entries(value.assetBindings)) {
    bindings[requiredText(key, "素材槽位 ID")] = requiredText(item, `素材槽位 ${key}`);
  }
  return { root: parseLayoutNode(value.root), assetBindings: bindings };
}

function parseLayoutNode(value: JsonObject): WeixinLayoutNode {
  const parsed = new Map<JsonObject, WeixinLayoutNode>();
  const stack: Array<{ value: JsonObject; visited: boolean }> = [{ value, visited: false }];
  const active = new Set<JsonObject>();
  while (stack.length) {
    const frame = stack.pop()!;
    if (!frame.visited) {
      if (active.has(frame.value)) throw new Error("微信布局树不能包含循环引用");
      active.add(frame.value);
      if (frame.value.type === "content") {
        parsed.set(frame.value, {
          type: "content",
          nodeId: requiredText(frame.value.nodeId, "正文节点 ID"),
          componentId: requiredText(frame.value.componentId, "正文组件 ID"),
        });
        active.delete(frame.value);
        continue;
      }
      if (frame.value.type !== "group" || !Array.isArray(frame.value.children)) {
        throw new Error("布局节点必须是 group 或 content");
      }
      stack.push({ value: frame.value, visited: true });
      for (let index = frame.value.children.length - 1; index >= 0; index -= 1) {
        const child = frame.value.children[index];
        if (!isJsonObject(child)) throw new Error(`布局子节点 ${index} 必须是对象`);
        stack.push({ value: child, visited: false });
      }
      continue;
    }
    parsed.set(frame.value, {
      type: "group",
      componentId: requiredText(frame.value.componentId, "容器组件 ID"),
      children: (frame.value.children as JsonValue[]).map((child) =>
        parsed.get(child as JsonObject)!,
      ),
    });
    active.delete(frame.value);
  }
  return parsed.get(value)!;
}

function parseStoredRender(value: JsonValue): WeixinLayoutRender {
  if (
    !isJsonObject(value) ||
    (value.mode !== "prompt_only" && value.mode !== "prompt_with_dsl") ||
    typeof value.renderId !== "string" ||
    typeof value.html !== "string" ||
    !Array.isArray(value.contentAssetIds) ||
    !Array.isArray(value.diagnostics) ||
    !isJsonObject(value.componentUsage) ||
    typeof value.templateChecksum !== "string" ||
    value.compilerVersion !== WEIXIN_LAYOUT_COMPILER_VERSION
  ) {
    throw new Error("微信渲染检查点损坏");
  }
  return structuredClone(value) as unknown as WeixinLayoutRender;
}

function renderObservation(value: JsonValue): JsonValue {
  const render = parseStoredRender(value);
  return {
    mode: render.mode,
    renderId: render.renderId,
    diagnostics: render.diagnostics,
    componentUsage: render.componentUsage,
    contentAssetIds: render.contentAssetIds,
  } as unknown as JsonValue;
}

function isContentAsset(value: unknown): value is ContentAsset {
  return Boolean(
    isJsonObject(value) &&
    typeof value.id === "string" &&
    typeof value.mediaType === "string" &&
    isJsonObject(value.source) &&
    typeof value.source.uri === "string" &&
    typeof value.checksum === "string",
  );
}

function isJsonObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
