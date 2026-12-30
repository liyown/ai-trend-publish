import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { expect, test } from "vitest";
import { WorkspaceKind } from "@trendpublish/contracts";
import {
  computeContentAssetChecksum,
  computeContentPackageChecksum,
  type ContentPackage,
} from "#article";
import {
  ConnectorError,
  HttpResponse,
  createStandaloneConnectorClients,
  weixinOfficialAccountConnector,
  weixinRelayConnector,
  type ChatClient,
  type HttpTransport,
  type WeixinClient,
} from "#connectors";
import { MemoryJobStore, MemoryTaskStore, TaskNeedsAttentionError, TaskRunner } from "#runtime";
import { createWorkspaceEntity, MemoryWorkspaceRepository } from "#workspace";
import type { ChannelAccount, PreparedPublication, PublicationDestination } from "../domain.ts";
import { ChannelRegistry } from "../profile.ts";
import { PublicationRunner } from "../publication-runner.ts";
import { PublishingApplication } from "../publishing-application.ts";
import { FetchPublicationAssetLoader, WeixinChannelAdapter } from "./weixin.ts";
import { shortenWeixinNewspicTitle, WeixinNewspicAdapter } from "./weixin-newspic.ts";
import {
  createWeixinGeneratedAsset,
  WeixinArticlePreparationAgent,
} from "./weixin-preparation-agent.ts";
import { WEIXIN_LAYOUT_SPEC_EXAMPLE } from "./weixin-layout/index.ts";
import { MemoryObjectStorage, parseObjectStorageUri } from "#storage";
import { WEIXIN_ARTICLE_PROFILE, WEIXIN_CHANNEL_DEFINITION } from "./weixin-profile.ts";

const sampleImage = await sharp({
  create: { width: 40, height: 20, channels: 3, background: "orange" },
})
  .jpeg()
  .toBuffer();
const sampleImageChecksum = await computeContentAssetChecksum(sampleImage);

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

test.each(["direct", "relay"] as const)(
  "weixin %s uploads optimized AI and collected images, creates a draft, and reuses AI assets on retry",
  async (mode) => {
    const raw = { width: 900, height: 600, channels: 3 as const };
    const noise = randomBytes(raw.width * raw.height * raw.channels);
    const aiCover = await sharp(noise, { raw }).webp({ lossless: true }).toBuffer();
    const collectedBody = await sharp(noise, { raw }).png().toBuffer();
    expect(aiCover.byteLength).toBeGreaterThan(500 * 1024);
    expect(collectedBody.byteLength).toBeGreaterThan(1024 * 1024);
    const coverChecksum = await computeContentAssetChecksum(aiCover);
    const bodyChecksum = await computeContentAssetChecksum(collectedBody);
    const bodyUrl = "https://cdn.example.com/collected.png";
    const uploadedUrl = "https://mmbiz.qpic.cn/content.jpg";
    let bodyFetches = 0;
    let imageCalls = 0;
    let coverUploads = 0;
    let bodyUploads = 0;
    let drafts = 0;

    const transport: HttpTransport = {
      async send(request) {
        const path = new URL(request.url).pathname;
        if (path === "/cgi-bin/token") {
          return jsonResponse({ access_token: "mock-token", expires_in: 7200 });
        }
        if (path === "/cgi-bin/draft/get") {
          const payload = JSON.parse(request.body as string) as { media_id: string };
          return jsonResponse({
            media_id: payload.media_id,
            news_item: [{ title: "标题", content: "<p>正文</p>" }],
          });
        }
        if (path === "/api/weixin/draft") {
          const payload = JSON.parse(request.body as string) as {
            payload: { mediaId: string };
          };
          return jsonResponse({
            success: true,
            data: {
              mediaId: payload.payload.mediaId,
              titles: ["标题"],
              items: [{ title: "标题", content: "<p>正文</p>" }],
            },
          });
        }
        if (path === "/cgi-bin/draft/add" || path === "/api/weixin/publish") {
          drafts += 1;
          const body = JSON.parse(request.body as string);
          const article = mode === "direct" ? body.articles[0] : body.payload;
          expect(article.content).toContain(uploadedUrl);
          expect(article.content).not.toContain("asset://");
          expect(mode === "direct" ? article.thumb_media_id : article.coverMediaId).toBe(
            "cover-media",
          );
          return mode === "direct"
            ? jsonResponse({ media_id: "draft-media" })
            : jsonResponse({
                success: true,
                data: { mediaId: "draft-media", coverMediaId: "cover-media" },
              });
        }

        const cover =
          path === "/cgi-bin/material/add_material" || path === "/api/weixin/upload-image";
        if (cover) coverUploads += 1;
        else {
          expect(path).toBe(
            mode === "direct" ? "/cgi-bin/media/uploadimg" : "/api/weixin/upload-content-image",
          );
          bodyUploads += 1;
        }
        const limit = (cover ? 500 : 800) * 1024;
        if (mode === "direct") {
          const file = (request.body as FormData).get("media");
          expect(file).toBeInstanceOf(File);
          const image = file as File;
          expect(image.name).toMatch(/\.jpg$/);
          expect(image.type).toBe("image/jpeg");
          expect(image.size).toBeLessThanOrEqual(limit);
          expect(await sharp(await image.bytes()).metadata()).toMatchObject({ format: "jpeg" });
          return jsonResponse(cover ? { media_id: "cover-media" } : { url: uploadedUrl });
        }

        const { payload } = JSON.parse(request.body as string);
        const bytes = Buffer.from(payload.imageBufferBase64, "base64");
        const receivedChecksum = await computeContentAssetChecksum(bytes);
        expect(payload).toMatchObject({ mimeType: "image/jpeg", checksum: receivedChecksum });
        expect(payload.filename).toMatch(/\.jpg$/);
        expect(payload.imageUrl).toBeUndefined();
        expect(receivedChecksum).not.toBe(cover ? coverChecksum : bodyChecksum);
        expect(bytes.byteLength).toBeLessThanOrEqual(limit);
        expect(await sharp(bytes).metadata()).toMatchObject({ format: "jpeg" });
        return jsonResponse({
          success: true,
          data: {
            ...(cover ? { mediaId: "cover-media" } : { url: uploadedUrl }),
            receivedChecksum,
          },
        });
      },
    };
    const credentials = { appId: "wx-app", appSecret: "wx-secret" };
    const weixin =
      mode === "direct"
        ? createStandaloneConnectorClients(weixinOfficialAccountConnector, {
            id: "direct",
            settings: {},
            credentials,
            transport,
          }).weixin!
        : createStandaloneConnectorClients(weixinRelayConnector, {
            id: "relay",
            settings: { relayUrl: "https://relay.example.com" },
            credentials: { ...credentials, relayToken: "mock-relay-token" },
            transport,
          }).weixin!;
    const objects = new MemoryObjectStorage();
    const workspace = new MemoryWorkspaceRepository();
    const tasks = new MemoryTaskStore();
    const jobs = new MemoryJobStore();
    const adapter = new WeixinChannelAdapter({
      resolveClient: async () => weixin,
      objectStorage: objects,
      assetLoader: new FetchPublicationAssetLoader({
        objects,
        lookup: async () => ["93.184.216.34"],
        fetcher: async (input) => {
          expect(input).toBe(bodyUrl);
          bodyFetches += 1;
          if (bodyFetches === 1) return new Response(null, { status: 503 });
          return new Response(new Uint8Array(collectedBody), {
            headers: { "content-type": "application/octet-stream" },
          });
        },
      }),
    });
    const channels = new ChannelRegistry([
      {
        definition: WEIXIN_CHANNEL_DEFINITION,
        profiles: [WEIXIN_ARTICLE_PROFILE],
        adapters: [adapter],
      },
    ]);
    const { checksum: _checksum, ...templatePackage } = contentPackage();
    const articlePayload: Omit<ContentPackage, "checksum"> = {
      ...templatePackage,
      document: { ...templatePackage.document, coverAssetId: undefined },
      assets: [
        {
          ...templatePackage.assets[1]!,
          source: { uri: bodyUrl },
          mimeType: "image/png",
          checksum: bodyChecksum,
        },
      ],
    };
    const article = {
      ...articlePayload,
      checksum: await computeContentPackageChecksum(articlePayload),
    };
    await workspace.save(
      WorkspaceKind.ContentPackage,
      createWorkspaceEntity({
        id: article.id,
        jobId: article.origin.jobId,
        planId: article.origin.planId,
        contentPackage: article,
      }),
    );
    const account = channelAccount();
    await workspace.save(
      WorkspaceKind.ChannelAccount,
      createWorkspaceEntity({
        ...account,
        connectorId: WEIXIN_CHANNEL_DEFINITION.id,
        enabled: true,
        settings: {},
      }),
    );
    const app = new PublishingApplication({
      workspace,
      jobs,
      tasks,
      publishing: new PublicationRunner(channels, {
        now: fixedNow,
        resolveModel: async () => channelModel(true),
        resolveImage: async () => ({
          async generate() {
            imageCalls += 1;
            return { images: [{ base64: aiCover.toString("base64"), mimeType: "image/webp" }] };
          },
        }),
      }),
      now: fixedNow,
    });
    const input = {
      packageId: article.id,
      destinations: [{ accountId: account.id, publicationType: "article" }],
    };
    const firstJob = await app.publish(input);
    expect(firstJob.status).toBe("failed");
    expect(drafts).toBe(0);
    expect(coverUploads).toBe(1);
    expect(bodyUploads).toBe(0);
    expect(imageCalls).toBe(1);

    const retryJob = await app.createPublishJob(input, { parentJobId: firstJob.id });
    const completed = await app.resume(retryJob.id);
    const publication = await workspace.get(
      WorkspaceKind.Publication,
      completed.output!.publicationId,
    );
    expect(publication?.batch.destinations[0]).toMatchObject({
      status: "succeeded",
      receipt: {
        externalId: "draft-media",
        metadata: {
          stage: "draft",
          aiDisclosureRequired: true,
          draftVerified: true,
        },
      },
    });
    expect(completed.status).toBe("succeeded");
    expect({ drafts, coverUploads, bodyUploads, imageCalls }).toEqual({
      drafts: 1,
      coverUploads: 2,
      bodyUploads: 1,
      imageCalls: 1,
    });
    const original = await objects.get(`assets/${coverChecksum}.webp`);
    expect(original?.contentType).toBe("image/webp");
    expect(await computeContentAssetChecksum(original!.body)).toBe(coverChecksum);
    expect(
      (await workspace.get(WorkspaceKind.ContentPackage, article.id))?.contentPackage.assets[0],
    ).toMatchObject({ checksum: bodyChecksum, source: { uri: bodyUrl } });
  },
  30_000,
);

function jsonResponse(body: unknown): HttpResponse {
  return new HttpResponse(
    200,
    new Headers({ "content-type": "application/json" }),
    new TextEncoder().encode(JSON.stringify(body)),
  );
}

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

test("weixin publishes with built-in default cover fallback when no image connector is configured", async () => {
  expect(
    WEIXIN_ARTICLE_PROFILE.definition.publisherTools?.find((tool) => tool.id === "cover-image")
      ?.required,
  ).toBe(false);

  const objects = new MemoryObjectStorage();
  const uploadedCovers: Uint8Array[] = [];
  let drafts = 0;
  const weixinClient: WeixinClient = {
    async check() {
      return "ok";
    },
    async uploadCover(asset) {
      uploadedCovers.push(asset.bytes);
      expect(asset.mimeType).toBe("image/jpeg");
      const meta = await sharp(asset.bytes).metadata();
      expect(meta.format).toBe("jpeg");
      expect(meta.width).toBe(900);
      expect(meta.height).toBe(383);
      return "fallback-cover-media";
    },
    async uploadContentImage() {
      return "https://weixin.example/unused.jpg";
    },
    async createDraft(input) {
      drafts += 1;
      expect(input.coverMediaId).toBe("fallback-cover-media");
      return { mediaId: "draft-with-default-cover" };
    },
  };

  const adapter = new WeixinChannelAdapter({
    resolveClient: async () => weixinClient,
    assetLoader: new FetchPublicationAssetLoader({ objects }),
    objectStorage: objects,
  });
  const channels = new ChannelRegistry([
    {
      definition: WEIXIN_CHANNEL_DEFINITION,
      profiles: [WEIXIN_ARTICLE_PROFILE],
      adapters: [adapter],
    },
  ]);

  const { checksum: _unused, ...rawPkg } = contentPackageWithoutAssets();
  const sealedPackage: ContentPackage = {
    ...rawPkg,
    checksum: await computeContentPackageChecksum(rawPkg),
  };

  const runner = new PublicationRunner(channels, {
    now: fixedNow,
    resolveModel: async () => ({
      async complete(input) {
        const userPayload = JSON.parse(
          input.messages.find((msg) => msg.role === "user")?.content ?? "{}",
        ) as { assets?: Array<{ id: string; defaultCover?: boolean }> };
        // Default cover is eagerly exposed in assets when no image connector is bound.
        const defaultCover = userPayload.assets?.find((asset) => asset.defaultCover);
        expect(defaultCover?.id).toMatch(/^default-cover-[a-f0-9]{16}$/);

        // Even if the model calls create_cover_asset without an image connector, it resolves to the same fallback.
        const coverObs = input.messages.find(
          (msg) => msg.role === "tool" && msg.toolCallId === "fallback-cover",
        );
        if (!coverObs) {
          return {
            content: "",
            toolCalls: [
              {
                id: "fallback-cover",
                name: "create_cover_asset",
                arguments: JSON.stringify({ prompt: "简约编辑封面", alt: "默认封面" }),
              },
            ],
          };
        }
        const coverResult = JSON.parse(coverObs.content ?? "{}") as {
          result?: { assetId?: string };
        };
        expect(coverResult.result?.assetId).toBe(defaultCover?.id);

        const renderObs = input.messages.find(
          (msg) => msg.role === "tool" && msg.toolCallId === "checkpoint-html",
        );
        if (!renderObs) {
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
        const renderResult = JSON.parse(renderObs.content ?? "{}") as {
          result?: { renderId?: string };
        };
        return {
          content: "",
          toolCalls: [
            {
              id: "submit-weixin",
              name: "submit_weixin_article",
              arguments: JSON.stringify({
                title: "无生图 Key 发文测试",
                digest: "使用内置默认封面自动兜底",
                renderId: renderResult.result?.renderId,
                coverAssetId: defaultCover?.id,
              }),
            },
          ],
        };
      },
    }),
    resolveImage: async () => undefined,
  });

  const batch = await runner.publish(
    {
      contentPackage: sealedPackage,
      accounts: [channelAccount()],
      destinations: [publicationDestination()],
    },
    new TaskRunner(new MemoryTaskStore()).forJob("publish-default-cover"),
  );

  expect(batch.status).toBe("succeeded");
  expect(uploadedCovers).toHaveLength(1);
  expect(drafts).toBe(1);
  const preparedAssets = batch.destinations[0]?.prepared?.assets ?? [];
  expect(preparedAssets).toHaveLength(1);
  expect(preparedAssets[0]?.metadata).toMatchObject({
    generatedBy: "default-cover-fallback",
    fallback: true,
  });
});

test("weixin newspic adapter prepares plain-text image messages and uploads all images", async () => {
  const calls = { uploads: 0, drafts: 0, loaded: [] as string[] };
  const client: WeixinClient = {
    async check() {
      return "ok";
    },
    async uploadCover() {
      calls.uploads += 1;
      return `image-media-${calls.uploads}`;
    },
    async uploadContentImage() {
      throw new Error("newspic should use permanent material uploads");
    },
    async createDraft() {
      throw new Error("newspic should not create a news draft");
    },
    async createNewspicDraft(input) {
      calls.drafts += 1;
      expect(input.title).toBe("标题");
      expect(input.content).toContain("正文");
      expect(input.imageMediaIds).toEqual(["image-media-1", "image-media-2"]);
      return { mediaId: "newspic-draft" };
    },
    async getDraft() {
      return { mediaId: "newspic-draft", titles: ["标题"], items: [] };
    },
  };
  const adapter = new WeixinNewspicAdapter({
    resolveClient: async () => client,
    assetLoader: {
      async load(asset) {
        calls.loaded.push(asset.id);
        return { bytes: sampleImage, mimeType: "image/jpeg", filename: "sample.jpg" };
      },
    },
  });
  const destination = { ...publicationDestination(), publicationType: "newspic" };
  const input = await adapter.prepare(contentPackage(), destination, channelAccount(), {
    task: new TaskRunner(new MemoryTaskStore()).forJob("prepare-newspic"),
    now: fixedNow,
  });
  expect(input.title).toBe("标题");
  expect(input.body.format).toBe("text");
  expect(input.metadata?.imageAssetIds).toEqual(["cover", "body-image"]);

  const prepared = preparedPublication(input as never);
  // Publication must follow imageAssetIds order (cover first), not the package asset order.
  prepared.assets = [...prepared.assets].reverse();
  const receipt = await adapter.publish(prepared, channelAccount(), {
    task: new TaskRunner(new MemoryTaskStore()).forJob("publish-newspic"),
    idempotencyKey: "newspic-key",
    now: fixedNow,
  });
  expect(receipt.status).toBe("succeeded");
  expect(receipt.externalId).toBe("newspic-draft");
  expect(receipt.metadata).toMatchObject({
    stage: "draft",
    articleType: "newspic",
    imageCount: 2,
    aiDisclosureRequired: true,
    draftVerified: true,
  });
  expect(calls).toEqual({ uploads: 2, drafts: 1, loaded: ["cover", "body-image"] });
});

test("weixin newspic adapter falls back to a generated cover and shortens long titles", async () => {
  expect(shortenWeixinNewspicTitle(`这是一个特别长的标题：${"很长".repeat(15)}`)).toBe(
    "这是一个特别长的标题",
  );
  expect(shortenWeixinNewspicTitle("湿厕纸包装不该有消字号：给爸妈买之前，先核这三处")).toBe(
    "湿厕纸包装不该有消字号：给爸妈买之前，先核这三处",
  );
  expect(shortenWeixinNewspicTitle("短标题")).toBe("短标题");
  expect(
    shortenWeixinNewspicTitle(
      "这是一个非常非常非常非常非常非常非常非常长而且没有任何标点符号的标题名称",
    ),
  ).toHaveLength(32);
  const adapter = new WeixinNewspicAdapter({
    resolveClient: async () => client({ cover: 0, content: 0, draft: 0 }),
    assetLoader: {
      async load() {
        throw new Error("no external assets expected");
      },
    },
  });
  const input = await adapter.prepare(
    contentPackageWithoutAssets(),
    { ...publicationDestination(), publicationType: "newspic" },
    channelAccount(),
    {
      task: new TaskRunner(new MemoryTaskStore()).forJob("prepare-newspic-default"),
      now: fixedNow,
    },
  );
  const ids = input.metadata?.imageAssetIds as string[];
  expect(ids).toHaveLength(1);
  const fallback = input.assets.find((asset) => asset.id === ids[0]);
  expect(fallback?.metadata).toMatchObject({ generatedBy: "default-newspic-cover-fallback" });
  expect(fallback).toMatchObject({ width: 1080, height: 1440 });
});

test("weixin newspic adapter uses the configured image connector for a 3:4 cover", async () => {
  const requests: Array<{ prompt: string; aspect_ratio?: string }> = [];
  const adapter = new WeixinNewspicAdapter({
    resolveClient: async () => client({ cover: 0, content: 0, draft: 0 }),
    assetLoader: {
      async load() {
        return { bytes: sampleImage, mimeType: "image/jpeg", filename: "sample.jpg" };
      },
    },
  });
  const input = await adapter.prepare(
    contentPackageWithoutAssets(),
    { ...publicationDestination(), publicationType: "newspic" },
    channelAccount(),
    {
      task: new TaskRunner(new MemoryTaskStore()).forJob("prepare-newspic-ai"),
      image: {
        async generate(request) {
          requests.push(request);
          return {
            images: [{ base64: sampleImage.toString("base64"), mimeType: "image/jpeg" }],
          };
        },
      },
      now: fixedNow,
    },
  );
  expect(requests).toHaveLength(1);
  expect(requests[0]?.aspect_ratio).toBe("3:4");
  expect(requests[0]?.prompt).toContain("标题");
  const ids = input.metadata?.imageAssetIds as string[];
  const generated = input.assets.find((asset) => asset.id === ids[0]);
  expect(generated?.metadata).toMatchObject({ generatedBy: "newspic-generated-cover" });
});

function adapterWithClient(weixin: WeixinClient): WeixinChannelAdapter {
  return new WeixinChannelAdapter({
    resolveClient: async () => weixin,
    assetLoader: {
      async load(asset) {
        return {
          bytes: sampleImage,
          mimeType: "image/jpeg",
          filename: `${asset.id}.jpg`,
        };
      },
    },
    model: channelModel(),
  });
}

function channelModel(generateCover = false): ChatClient {
  return {
    async complete(input) {
      const coverObservation = input.messages.find(
        (message) => message.role === "tool" && message.toolCallId === "create-cover",
      );
      if (generateCover && !coverObservation) {
        return {
          content: "",
          toolCalls: [
            {
              id: "create-cover",
              name: "create_cover_asset",
              arguments: JSON.stringify({ prompt: "文章封面", alt: "封面" }),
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
              coverAssetId: coverObservation
                ? JSON.parse(coverObservation.content ?? "{}").result.assetId
                : "cover",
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
        checksum: sampleImageChecksum,
      },
      {
        id: "body-image",
        mediaType: "image",
        source: { uri: "memory://body-image" },
        checksum: sampleImageChecksum,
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

test("publication asset loader blocks private targets, redirects and oversized bodies", async () => {
  const fetched: string[] = [];
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = String(input);
    fetched.push(url);
    if (url === "https://cdn.example.com/redirect") {
      return new Response(null, {
        status: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data/" },
      });
    }
    if (url === "https://cdn.example.com/big.png") {
      return new Response(new Uint8Array(32), { headers: { "content-type": "image/png" } });
    }
    return new Response(new Uint8Array([1, 2, 3, 4]), {
      headers: { "content-type": "image/png" },
    });
  }) as typeof fetch;
  const loader = new FetchPublicationAssetLoader({
    fetcher,
    lookup: async () => ["93.184.216.34"],
    maxBytes: 16,
  });
  const asset = (uri: string) => ({
    id: "cover",
    mediaType: "image" as const,
    source: { uri },
    mimeType: "image/png",
    checksum: "0".repeat(64),
    alt: "封面",
  });
  const signal = new AbortController().signal;

  await expect(loader.load(asset("http://127.0.0.1/secret.png"), signal)).rejects.toBeInstanceOf(
    ConnectorError,
  );
  expect(fetched).not.toContain("http://127.0.0.1/secret.png");

  await expect(
    loader.load(asset("https://cdn.example.com/redirect"), signal),
  ).rejects.toBeInstanceOf(ConnectorError);
  await expect(loader.load(asset("https://cdn.example.com/big.png"), signal)).rejects.toThrow(
    /大小上限/,
  );

  const ok = await loader.load(asset("https://cdn.example.com/ok.png"), signal);
  expect(ok.bytes.byteLength).toBe(4);
  expect(ok.mimeType).toBe("image/png");
});

test("generated image URL download rejects private targets and fetches public URLs safely", async () => {
  let fetches = 0;
  const privateImage = {
    async submit() {
      return {
        status: "completed" as const,
        images: [{ url: "http://127.0.0.1/secret.png" }],
      };
    },
    async generate() {
      throw new Error("generate should not be called when submit is present");
    },
  };
  await expect(
    createWeixinGeneratedAsset({
      image: privateImage,
      prompt: "封面",
      alt: "封面",
      aspectRatio: "1:1",
      signal: new AbortController().signal,
      traceId: "job-gen-private",
      fetcher: (async () => {
        fetches += 1;
        return new Response(new Uint8Array([1, 2, 3]));
      }) as typeof fetch,
      source: "test",
    }),
  ).rejects.toBeInstanceOf(ConnectorError);
  expect(fetches).toBe(0);

  const publicImage = {
    async submit() {
      return {
        status: "completed" as const,
        images: [{ url: "https://cdn.example.com/generated.png" }],
      };
    },
    async generate() {
      throw new Error("generate should not be called when submit is present");
    },
  };
  const asset = await createWeixinGeneratedAsset({
    image: publicImage,
    prompt: "封面",
    alt: "封面",
    aspectRatio: "1:1",
    signal: new AbortController().signal,
    traceId: "job-gen-public",
    lookup: async () => ["93.184.216.34"],
    fetcher: (async () => {
      fetches += 1;
      return new Response(new Uint8Array([1, 2, 3]), {
        headers: { "content-type": "image/png" },
      });
    }) as typeof fetch,
    source: "test",
  });
  expect(fetches).toBe(1);
  expect(asset.mimeType).toBe("image/png");
});
