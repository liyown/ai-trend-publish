import { expect, test } from "vite-plus/test";
import type { ContentPackage } from "@trendpublish/article";
import { ConnectorError, type ChatClient, type WeixinClient } from "@trendpublish/connectors";
import { MemoryTaskStore, TaskNeedsAttentionError, TaskRunner } from "@trendpublish/runtime";
import type { ChannelAccount, PreparedPublication, PublicationDestination } from "../domain.ts";
import { FetchPublicationAssetLoader, WeixinChannelAdapter } from "./weixin.ts";
import { WeixinArticlePreparationAgent } from "./weixin-preparation-agent.ts";
import { WEIXIN_LAYOUT_SPEC_EXAMPLE } from "./weixin-layout.ts";
import { MemoryObjectStorage, parseObjectStorageUri } from "@trendpublish/storage";

test("weixin preparation agent exposes only mode-specific tools", () => {
  const agent = new WeixinArticlePreparationAgent({
    model: channelModel(),
    task: new TaskRunner(new MemoryTaskStore()).forJob("tool-catalog"),
  });
  const base = {
    selection: { mode: "adaptive" as const },
    source: "channel" as const,
    prompt: "动态排版",
    templateChecksum: "checksum",
  };
  expect(agent.toolNames({ ...base, outputMode: "prompt_only" })).toEqual([
    "get_weixin_html_spec",
    "create_layout_asset",
    "checkpoint_weixin_html",
    "create_cover_asset",
    "submit_weixin_article",
  ]);
  expect(
    agent.toolNames({
      ...base,
      outputMode: "prompt_with_dsl",
      dsl: WEIXIN_LAYOUT_SPEC_EXAMPLE,
    }),
  ).toEqual([
    "inspect_weixin_template",
    "create_layout_asset",
    "render_weixin_template",
    "create_cover_asset",
    "submit_weixin_article",
  ]);
});

test("weixin adapter checkpoints uploads and draft creation independently", async () => {
  const calls = { cover: 0, content: 0, draft: 0 };
  const adapter = adapterWithClient(client(calls));
  const account = channelAccount();
  const destination = publicationDestination();
  const input = await adapter.prepare(contentPackage(), destination, account, {
    task: new TaskRunner(new MemoryTaskStore()).forJob("prepare"),
    now: fixedNow,
  });
  const prepared = preparedPublication(input);
  const task = new TaskRunner(new MemoryTaskStore()).forJob("publish");
  const receipt = await adapter.publish(prepared, account, {
    task,
    idempotencyKey: "publish-key",
    now: fixedNow,
  });

  expect(receipt.status).toBe("succeeded");
  expect(calls.cover).toBe(1);
  expect(calls.content).toBe(1);
  expect(calls.draft).toBe(1);
});

test("weixin ReAct creates its required cover inside the publication session", async () => {
  let modelCalls = 0;
  const objects = new MemoryObjectStorage();
  const adapter = new WeixinChannelAdapter({
    resolveClient: async () => client({ cover: 0, content: 0, draft: 0 }),
    assetLoader: {
      async load() {
        throw new Error("prepare should not upload assets");
      },
    },
    model: {
      async complete(input) {
        modelCalls += 1;
        if (modelCalls === 1) {
          expect(input.tools?.map((tool) => tool.name)).toContain("create_cover_asset");
          return {
            content: "",
            toolCalls: [
              {
                id: "create-cover",
                name: "create_cover_asset",
                arguments: JSON.stringify({ prompt: "克制的科技编辑封面", alt: "文章封面" }),
              },
            ],
          };
        }
        const coverObservation = input.messages.find(
          (message) => message.role === "tool" && message.toolCallId === "create-cover",
        );
        const coverResult = JSON.parse(coverObservation?.content ?? "{}") as {
          result?: { assetId?: string };
        };
        const specObservation = input.messages.find(
          (message) => message.role === "tool" && message.toolCallId === "html-spec",
        );
        if (!specObservation) {
          return {
            content: "",
            toolCalls: [
              {
                id: "html-spec",
                name: "get_weixin_html_spec",
                arguments: "{}",
              },
            ],
          };
        }
        const renderObservation = input.messages.find(
          (message) => message.role === "tool" && message.toolCallId === "checkpoint-html",
        );
        if (!renderObservation) {
          return {
            content: "",
            toolCalls: [
              {
                id: "checkpoint-html",
                name: "checkpoint_weixin_html",
                arguments: JSON.stringify({ contentHtml: "<section><p>正文</p></section>" }),
              },
            ],
          };
        }
        const renderResult = JSON.parse(renderObservation.content ?? "{}") as {
          result?: { renderId?: string };
        };
        return {
          content: "",
          toolCalls: [
            {
              id: "submit-weixin",
              name: "submit_weixin_article",
              arguments: JSON.stringify({
                title: "标题",
                digest: "摘要",
                renderId: renderResult.result?.renderId,
                coverAssetId: coverResult.result?.assetId,
              }),
            },
          ],
        };
      },
    },
    objectStorage: objects,
  });

  const prepared = await adapter.prepare(
    contentPackageWithoutAssets(),
    publicationDestination(),
    channelAccount(),
    {
      task: new TaskRunner(new MemoryTaskStore()).forJob("prepare-channel-cover"),
      image: {
        async generate() {
          return {
            images: [
              {
                base64: btoa("generated-cover"),
                mimeType: "image/jpeg",
              },
            ],
          };
        },
      },
      now: fixedNow,
    },
  );

  expect(modelCalls).toBe(4);
  expect(prepared.assets).toHaveLength(1);
  expect(prepared.assets[0]?.metadata?.fallback).toBeUndefined();
  const objectKey = parseObjectStorageUri(prepared.assets[0]!.source.uri);
  expect(objectKey).toMatch(/^assets\/[a-f0-9]{64}\.jpg$/);
  expect(new TextDecoder().decode((await objects.get(objectKey!))!.body)).toBe("generated-cover");
  expect(prepared.metadata?.coverAssetId).toBe(prepared.assets[0]?.id);
});

test("publication asset loader reads internal object URIs", async () => {
  const objects = new MemoryObjectStorage();
  await objects.put({
    key: "assets/cover.jpg",
    body: new TextEncoder().encode("cover-bytes"),
    contentType: "image/jpeg",
  });
  const loaded = await new FetchPublicationAssetLoader({ objects }).load(
    {
      id: "cover",
      mediaType: "image",
      source: { uri: "object://assets/cover.jpg" },
      mimeType: "image/jpeg",
      checksum: "0".repeat(64),
      alt: "封面",
    },
    new AbortController().signal,
  );
  expect(new TextDecoder().decode(loaded.bytes)).toBe("cover-bytes");
  expect(loaded.filename).toBe("cover.jpg");
});

test("weixin unknown network outcome becomes needs attention and is not retried", async () => {
  let calls = 0;
  const broken = client({ cover: 0, content: 0, draft: 0 });
  broken.createDraft = async () => {
    calls += 1;
    throw new ConnectorError({
      kind: "timeout",
      message: "response lost",
      outcome: "unknown",
    });
  };
  const adapter = adapterWithClient(broken);
  const store = new MemoryTaskStore();
  const task = new TaskRunner(store).forJob("publish-unknown");
  const prepared = preparedPublication(
    await adapter.prepare(contentPackage(), publicationDestination(), channelAccount(), {
      task: task.scope("prepare"),
      now: fixedNow,
    }),
  );

  await expect(
    adapter.publish(prepared, channelAccount(), {
      task: task.scope("publish"),
      idempotencyKey: "key",
      now: fixedNow,
    }),
  ).rejects.toBeInstanceOf(TaskNeedsAttentionError);
  await expect(
    adapter.publish(prepared, channelAccount(), {
      task: task.scope("publish"),
      idempotencyKey: "key",
      now: fixedNow,
    }),
  ).rejects.toBeInstanceOf(TaskNeedsAttentionError);
  expect(calls).toBe(1);
});

test("weixin refuses to upload asset bytes that do not match the package checksum", async () => {
  const calls = { cover: 0, content: 0, draft: 0 };
  const adapter = new WeixinChannelAdapter({
    resolveClient: async () => client(calls),
    assetLoader: {
      async load(asset) {
        return {
          bytes: new TextEncoder().encode(`tampered-${asset.id}`),
          mimeType: "image/jpeg",
          filename: `${asset.id}.jpg`,
        };
      },
    },
    model: channelModel(),
  });
  const prepared = preparedPublication(
    await adapter.prepare(contentPackage(), publicationDestination(), channelAccount(), {
      task: new TaskRunner(new MemoryTaskStore()).forJob("prepare-tampered"),
      now: fixedNow,
    }),
  );

  await expect(
    adapter.publish(prepared, channelAccount(), {
      task: new TaskRunner(new MemoryTaskStore()).forJob("publish-tampered"),
      idempotencyKey: "tampered-key",
      now: fixedNow,
    }),
  ).rejects.toThrow(/资源 cover 的 SHA-256 校验失败/);
  expect(calls.cover).toBe(0);
  expect(calls.content).toBe(0);
  expect(calls.draft).toBe(0);
});

function adapterWithClient(weixin: WeixinClient): WeixinChannelAdapter {
  return new WeixinChannelAdapter({
    resolveClient: async () => weixin,
    assetLoader: {
      async load(asset) {
        return {
          bytes: new TextEncoder().encode(asset.id),
          mimeType: "image/jpeg",
          filename: `${asset.id}.jpg`,
        };
      },
    },
    model: channelModel(),
  });
}

function channelModel(): ChatClient {
  return {
    async complete(input) {
      const renderObservation = input.messages.find(
        (message) => message.role === "tool" && message.toolCallId === "checkpoint-html",
      );
      if (!renderObservation) {
        return {
          content: "",
          toolCalls: [
            {
              id: "checkpoint-html",
              name: "checkpoint_weixin_html",
              arguments: JSON.stringify({
                contentHtml:
                  '<section><p>正文</p><img src="asset://body-image" alt="配图"></section>',
              }),
            },
          ],
        };
      }
      const renderResult = JSON.parse(renderObservation.content ?? "{}") as {
        result?: { renderId?: string };
      };
      return {
        content: "",
        toolCalls: [
          {
            id: "submit-weixin",
            name: "submit_weixin_article",
            arguments: JSON.stringify({
              title: "标题",
              digest: "摘要",
              renderId: renderResult.result?.renderId,
              coverAssetId: "cover",
            }),
          },
        ],
      };
    },
  };
}

function client(calls: { cover: number; content: number; draft: number }): WeixinClient {
  return {
    async check() {
      return "ok";
    },
    async uploadCover() {
      calls.cover += 1;
      return "cover-media";
    },
    async uploadContentImage() {
      calls.content += 1;
      return "https://weixin.example/content.jpg";
    },
    async createDraft(input) {
      calls.draft += 1;
      expect(input.contentHtml.includes("https://weixin.example/content.jpg")).toBe(true);
      return { mediaId: "draft-media" };
    },
  };
}

function channelAccount(): ChannelAccount {
  return {
    id: "account-1",
    channel: "weixin-official-account",
    name: "公众号",
    connectionId: "weixin-connection",
    revision: 1,
  };
}

function publicationDestination(): PublicationDestination {
  return {
    id: "target-1",
    channel: "weixin-official-account",
    accountId: "account-1",
    publicationType: "article",
  };
}

function contentPackage(): ContentPackage {
  return {
    schemaVersion: "content-package.v5",
    id: "content-1",
    checksum: "package-checksum",
    source: {
      format: "article-markdown.v1",
      title: "标题",
      digest: "摘要",
      bodyMarkdown: "正文\n\n![配图](asset-request://body-image)",
    },
    document: {
      schemaVersion: "article-document.v1",
      title: "标题",
      digest: "摘要",
      coverAssetId: "cover",
      root: {
        id: "root",
        type: "root",
        children: [
          {
            id: "body",
            type: "paragraph",
            children: [{ id: "body-text", type: "text", text: "正文" }],
          },
          {
            id: "image-paragraph",
            type: "paragraph",
            children: [{ id: "image", type: "asset", assetId: "body-image", alt: "配图" }],
          },
        ],
      },
    },
    evidence: [],
    assets: [
      {
        id: "cover",
        mediaType: "image",
        source: { uri: "memory://cover" },
        checksum: "3fa405a8301ace34d11cf44a816080b8f0e49a48fbd048b8aef1543a8c58bdb6",
      },
      {
        id: "body-image",
        mediaType: "image",
        source: { uri: "memory://body-image" },
        checksum: "2e9fbfd6839f18eb205674e5ed7573f63bd1f8ee6f2ece807a2651e048c02d6b",
      },
    ],
    materials: [],
    identity: {
      id: "identity-tech",
      name: "科技",
      positioning: "技术解释",
      audience: "开发者",
      tone: "清晰",
      revision: 1,
    },
    build: { sourceHash: "source-hash", compilerVersion: "1" },
    quality: { reportId: "quality-1", policyVersion: "1", warnings: [] },
    origin: { jobId: "job-1", planId: "plan-1", planRevision: 1 },
    createdAt: "2026-07-14T00:00:00.000Z",
  };
}

function contentPackageWithoutAssets(): ContentPackage {
  const value = contentPackage();
  return {
    ...value,
    source: { ...value.source, bodyMarkdown: "正文" },
    document: {
      ...value.document,
      coverAssetId: undefined,
      root: {
        id: "root",
        type: "root",
        children: [
          {
            id: "body",
            type: "paragraph",
            children: [{ id: "body-text", type: "text", text: "正文" }],
          },
        ],
      },
    },
    assets: [],
  };
}

function preparedPublication(
  input: Awaited<ReturnType<WeixinChannelAdapter["prepare"]>>,
): PreparedPublication {
  return {
    ...input,
    id: "prepared-1",
    checksum: "prepared-checksum",
    packageId: "content-1",
    packageChecksum: "package-checksum",
    destinationId: "target-1",
    accountId: "account-1",
    accountRevision: 1,
    adapterId: "weixin-official-account",
    adapterVersion: "3",
    createdAt: "2026-07-14T00:00:00.000Z",
  };
}

function fixedNow(): Date {
  return new Date("2026-07-14T00:00:00.000Z");
}
