import { encodeContentDataUri } from "#article";
import { ChatCapability, ImageCapability, type ConnectorClientResolver } from "#connectors";
import {
  ChannelId,
  ChatArtifactPreviewStage,
  PublicationLayoutMode,
  type ChatArtifactPreviewProgress,
  type ContentPackage,
} from "@trendpublish/contracts";
import { WeixinArticlePreparationAgent, type ResolvedPublicationLayout } from "#publishing";
import { MemoryTaskStore, RuntimeEventHub, TaskRunner } from "#runtime";
import { parseObjectStorageUri, type ObjectStorage } from "#storage";
import type { parseArtifactPayload } from "./weixin-template-artifact.ts";

export async function resolveProfileModel(
  connectionFor: (capability: string, priorities: string[]) => Promise<{ id: string } | undefined>,
  connectors: ConnectorClientResolver,
) {
  const connection = await connectionFor("chat", ["openai-compatible", "gemini"]);
  if (!connection) throw new Error("没有可用的 ChatBot 模型连接");
  return await connectors.get(connection.id, ChatCapability);
}

export async function resolveProfileImage(
  connectionFor: (capability: string, priorities: string[]) => Promise<{ id: string } | undefined>,
  connectors: ConnectorClientResolver,
) {
  const connection = await connectionFor("image", ["openai-compatible"]);
  return connection ? await connectors.get(connection.id, ImageCapability) : undefined;
}

export async function compilePreview(input: {
  contentPackage: ContentPackage;
  payload: ReturnType<typeof parseArtifactPayload>;
  checksum: string;
  key: string;
  model: Awaited<ReturnType<typeof resolveProfileModel>>;
  image?: Awaited<ReturnType<typeof resolveProfileImage>>;
  objectStorage?: ObjectStorage;
  fetcher?: typeof fetch;
  signal?: AbortSignal;
  onProgress?(progress: ChatArtifactPreviewProgress): void;
}) {
  const destinationId = `chat-template-preview:${input.key}`;
  const layout: ResolvedPublicationLayout = {
    selection: { mode: PublicationLayoutMode.Template },
    source: "content-plan",
    outputMode: input.payload.outputMode,
    prompt: input.payload.prompt,
    ...(input.payload.dsl ? { dsl: input.payload.dsl } : {}),
    templateChecksum: input.checksum,
    templateName: "ChatBot 候选预览",
    templateVersion: 1,
  };
  const jobId = `chat-template-preview:${input.key}`;
  const events = new RuntimeEventHub({ capacity: 100 });
  const unsubscribe = events.subscribe(
    (event) => {
      const progress = weixinPreviewProgressForTask(event.type, event.taskId);
      if (progress) input.onProgress?.(progress);
    },
    { jobId },
  );
  const task = new TaskRunner(new MemoryTaskStore(), {
    events,
    ...(input.signal ? { createSignal: () => input.signal! } : {}),
  }).forJob(jobId);
  let prepared: Awaited<ReturnType<WeixinArticlePreparationAgent["prepare"]>>;
  try {
    prepared = await new WeixinArticlePreparationAgent({
      model: input.model,
      image: input.image,
      task,
      objectStorage: input.objectStorage,
      fetcher: input.fetcher,
    }).prepare({
      contentPackage: input.contentPackage,
      destination: {
        id: destinationId,
        channel: ChannelId.WeixinOfficialAccount,
        accountId: "chat-template-preview",
        publicationType: "article",
      },
      account: {
        id: "chat-template-preview",
        channel: ChannelId.WeixinOfficialAccount,
        name: "模板预览",
        connectionId: "preview",
        revision: 1,
      },
      layout,
    });
  } finally {
    unsubscribe();
  }
  const render = prepared.render;
  input.onProgress?.({
    stage: ChatArtifactPreviewStage.PreparingAssets,
    label: "正在整理正文图片和手机端预览",
  });
  const previewAssets = await Promise.all(
    [...input.contentPackage.assets, ...prepared.templateAssets, ...prepared.generatedAssets].map(
      async (asset) => ({
        id: asset.id,
        mediaType: asset.mediaType,
        mimeType: asset.mimeType,
        alt: asset.alt,
        source: await safePreviewSource(asset.source.uri, asset.mimeType, input.objectStorage),
      }),
    ),
  );
  let html = render.html;
  for (const asset of previewAssets) {
    if (asset.source) {
      html = html
        .split(`asset://${encodeURIComponent(asset.id)}`)
        .join(asset.source.replaceAll("&", "&amp;").replaceAll('"', "&quot;"));
    }
  }
  return {
    renderId: render.renderId,
    html,
    diagnostics: render.diagnostics,
    componentUsage: render.componentUsage,
    layoutPlan: render.layoutPlan ?? null,
    coverAssetId: prepared.payload.coverAssetId,
    assets: previewAssets.filter((asset) => asset.source),
  };
}

export function weixinPreviewProgressForTask(
  eventType: string,
  taskId: string | undefined,
): ChatArtifactPreviewProgress | null {
  if (eventType !== "task.started" || !taskId) return null;
  if (taskId.includes("get_weixin_html_spec"))
    return {
      stage: ChatArtifactPreviewStage.ReadingHtmlSpec,
      label: "正在读取微信公众号 HTML 规范",
    };
  if (taskId.includes("inspect_weixin_template"))
    return {
      stage: ChatArtifactPreviewStage.ReadingTemplate,
      label: "正在读取固定 DSL 模板",
    };
  if (taskId.includes("create_layout_asset"))
    return {
      stage: ChatArtifactPreviewStage.GeneratingLayoutAsset,
      label: "正在生成排版图片素材",
    };
  if (taskId.includes("checkpoint_weixin_html"))
    return {
      stage: ChatArtifactPreviewStage.RenderingHtml,
      label: "正在检查并冻结微信 HTML",
    };
  if (taskId.includes("render_weixin_template"))
    return {
      stage: ChatArtifactPreviewStage.RenderingDsl,
      label: "正在校验并编译固定 DSL 布局",
    };
  if (taskId.includes("create_cover_asset"))
    return {
      stage: ChatArtifactPreviewStage.GeneratingCover,
      label: "正在生成文章封面",
    };
  if (taskId.includes("agent/submission/"))
    return {
      stage: ChatArtifactPreviewStage.ValidatingArticle,
      label: "正在校验标题、摘要和素材引用",
    };
  if (taskId.includes("agent/turn/"))
    return {
      stage: ChatArtifactPreviewStage.Planning,
      label: "正在分析文章并规划微信排版",
    };
  return null;
}

async function safePreviewSource(
  uri: string,
  mimeType: string | undefined,
  objects?: ObjectStorage,
): Promise<string | null> {
  if (uri.startsWith("data:") || /^https?:\/\//i.test(uri)) return uri;
  const key = parseObjectStorageUri(uri);
  if (!key || !objects) return null;
  const stored = await objects.get(key);
  if (!stored) return null;
  return encodeContentDataUri(
    stored.body,
    stored.contentType ?? mimeType ?? "application/octet-stream",
  );
}
