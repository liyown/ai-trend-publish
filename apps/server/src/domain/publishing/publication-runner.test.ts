import { expect, test } from "vitest";
import { computeContentPackageChecksum, type ContentPackage } from "#article";
import {
  MemoryTaskStore,
  TaskFingerprintConflictError,
  TaskRunner,
  UnknownTaskOutcomeError,
} from "#runtime";
import type { ChannelAdapter } from "./adapter.ts";
import type { ChannelAccount, PublicationDestination, PublicationRequest } from "./domain.ts";
import { ChannelRegistry } from "./profile.ts";
import { PublicationRunner } from "./publication-runner.ts";

test("one package fans out independently and unknown outcome dominates aggregate status", async () => {
  const calls = new Map<string, number>();
  const adapter = fakeAdapter(calls, {
    "target-b": "fail-once",
    "target-c": "unknown",
  });
  const store = new MemoryTaskStore();
  const service = new PublicationRunner(testRegistry(adapter), { now: fixedNow });
  const request = await publicationRequest();

  const first = await service.publish(request, new TaskRunner(store).forJob("publish-1"));
  expect(first.status).toBe("needs_attention");
  expect(first.destinations.find((item) => item.destinationId === "target-a")?.status).toBe(
    "succeeded",
  );
  expect(first.destinations.find((item) => item.destinationId === "target-b")?.status).toBe(
    "failed",
  );
  expect(first.destinations.find((item) => item.destinationId === "target-c")?.status).toBe(
    "unknown",
  );

  const second = await service.publish(request, new TaskRunner(store).forJob("publish-1"));
  expect(second.status).toBe("needs_attention");
  expect(second.destinations.find((item) => item.destinationId === "target-b")?.status).toBe(
    "succeeded",
  );
  expect(calls.get("target-a:upload-cover")).toBe(1);
  expect(calls.get("target-b:upload-cover")).toBe(1);
  expect(calls.get("target-b:create")).toBe(2);
  expect(calls.get("target-c:create")).toBe(1);
});

test("same publication job rejects a changed package or target request", async () => {
  const store = new MemoryTaskStore();
  const service = new PublicationRunner(testRegistry(fakeAdapter(new Map(), {})), {
    now: fixedNow,
  });
  const request = await publicationRequest();
  await service.publish(request, new TaskRunner(store).forJob("publish-2"));

  const changedPackage = await sealContentPackage({
    ...request.contentPackage,
    source: { ...request.contentPackage.source, title: "changed" },
    document: { ...request.contentPackage.document, title: "changed" },
  });
  await expect(
    service.publish(
      { ...request, contentPackage: changedPackage },
      new TaskRunner(store).forJob("publish-2"),
    ),
  ).rejects.toBeInstanceOf(TaskFingerprintConflictError);
});

test("cosmetic account revision/name changes do not invalidate publication checkpoints", async () => {
  const calls = new Map<string, number>();
  const store = new MemoryTaskStore();
  const service = new PublicationRunner(testRegistry(fakeAdapter(calls, {})), { now: fixedNow });
  const request = await publicationRequest();
  await service.publish(request, new TaskRunner(store).forJob("publish-cosmetic"));

  const cosmetic = {
    ...request,
    accounts: request.accounts.map((account) => ({
      ...account,
      revision: account.revision + 1,
      name: `${account.name}-renamed`,
    })),
  };
  const second = await service.publish(cosmetic, new TaskRunner(store).forJob("publish-cosmetic"));

  expect(second.status).toBe("succeeded");
  expect(calls.get("target-a:create")).toBe(1);
  expect(calls.get("target-b:create")).toBe(1);
  expect(calls.get("target-c:create")).toBe(1);
});

test("semantic account config changes invalidate publication checkpoints", async () => {
  const store = new MemoryTaskStore();
  const service = new PublicationRunner(testRegistry(fakeAdapter(new Map(), {})), {
    now: fixedNow,
  });
  const request = await publicationRequest();
  await service.publish(request, new TaskRunner(store).forJob("publish-semantic"));

  const changed = {
    ...request,
    accounts: request.accounts.map((account) => ({ ...account, config: { author: "new" } })),
  };
  await expect(
    service.publish(changed, new TaskRunner(store).forJob("publish-semantic")),
  ).rejects.toBeInstanceOf(TaskFingerprintConflictError);
});

test("receipt ledger replays a succeeded destination without republishing", async () => {
  const calls = new Map<string, number>();
  const store = new MemoryTaskStore();
  const priorReceipt = {
    status: "succeeded" as const,
    externalId: "prior-draft",
    publishedAt: "2026-07-14T00:00:00.000Z",
  };
  const service = new PublicationRunner(testRegistry(fakeAdapter(calls, {})), {
    now: fixedNow,
    lookupReceipt: async (_packageId, destinationId) =>
      destinationId === "target-a" ? priorReceipt : undefined,
  });

  const result = await service.publish(
    await publicationRequest(),
    new TaskRunner(store).forJob("publish-ledger"),
  );

  expect(result.status).toBe("succeeded");
  expect(calls.get("target-a:create")).toBeUndefined();
  expect(calls.get("target-a:upload-cover")).toBeUndefined();
  expect(calls.get("target-b:create")).toBe(1);
  expect(
    result.destinations.find((item) => item.destinationId === "target-a")?.receipt?.externalId,
  ).toBe("prior-draft");
});

test("publication rejects a content package whose payload no longer matches its checksum", async () => {
  const request = await publicationRequest();
  request.contentPackage.source.title = "tampered";
  const service = new PublicationRunner(testRegistry(fakeAdapter(new Map(), {})));

  await expect(
    service.publish(request, new TaskRunner(new MemoryTaskStore()).forJob("publish-corrupt")),
  ).rejects.toThrow(/完整性校验失败/);
});

test("publisher tools are resolved separately for each destination account", async () => {
  const resolved: Array<{ destinationId: string; connectionIds: string[] }> = [];
  const receivedImages = new Map<string, unknown>();
  const image = {
    generate: async () => ({ images: [{ url: "https://example.com/cover.png" }] }),
  };
  const adapter: ChannelAdapter = {
    id: "test-channel-adapter",
    version: "1",
    channel: "test",
    publicationType: "article",
    async prepare(contentPackage, destination, _account, context) {
      receivedImages.set(destination.id, context.image);
      return {
        title: contentPackage.document.title,
        digest: contentPackage.document.digest,
        body: { format: "html", content: `<p>${destination.id}</p>` },
        assets: contentPackage.assets,
      };
    },
    async publish(_prepared, _account, context) {
      return { status: "succeeded", publishedAt: context.now().toISOString() };
    },
  };
  const service = new PublicationRunner(testRegistry(adapter, true), {
    resolveImage: async (_contentPackage, destination, account) => {
      resolved.push({
        destinationId: destination.id,
        connectionIds: account.publisher?.toolConnectionIds ?? [],
      });
      return image;
    },
  });
  const request = await publicationRequest();
  request.accounts[0]!.publisher = { toolConnectionIds: ["image-a"] };
  request.accounts[1]!.publisher = { toolConnectionIds: ["image-b"] };
  request.accounts[2]!.publisher = { toolConnectionIds: [] };

  await service.publish(request, new TaskRunner(new MemoryTaskStore()).forJob("publish-images"));

  expect(resolved).toEqual([
    { destinationId: "target-a", connectionIds: ["image-a"] },
    { destinationId: "target-b", connectionIds: ["image-b"] },
    { destinationId: "target-c", connectionIds: [] },
  ]);
  expect(receivedImages.get("target-a")).toBe(image);
  expect(receivedImages.get("target-b")).toBe(image);
  expect(receivedImages.get("target-c")).toBe(image);
});

test("publisher tool resolution failure only fails its destination", async () => {
  const prepared: string[] = [];
  const adapter: ChannelAdapter = {
    id: "test-channel-adapter",
    version: "1",
    channel: "test",
    publicationType: "article",
    async prepare(contentPackage, destination) {
      prepared.push(destination.id);
      return {
        title: contentPackage.document.title,
        digest: contentPackage.document.digest,
        body: { format: "html", content: `<p>${destination.id}</p>` },
        assets: contentPackage.assets,
      };
    },
    async publish(_prepared, _account, context) {
      return { status: "succeeded", publishedAt: context.now().toISOString() };
    },
  };
  const service = new PublicationRunner(testRegistry(adapter, true), {
    resolveImage: async (_contentPackage, destination) => {
      if (destination.id === "target-b") throw new Error("图片生成连接初始化失败：连接已禁用");
      return { generate: async () => ({ images: [{ url: "https://example.com/cover.png" }] }) };
    },
  });

  const result = await service.publish(
    await publicationRequest(),
    new TaskRunner(new MemoryTaskStore()).forJob("publish-image-resolution-failure"),
  );

  expect(result.status).toBe("partial");
  expect([...prepared].sort()).toEqual(["target-a", "target-c"]);
  expect(result.destinations.find((item) => item.destinationId === "target-b")).toMatchObject({
    status: "failed",
    error: "图片生成连接初始化失败：连接已禁用",
  });
});

test("writing style adaptation runs checkpointed before prepare and skips when none", async () => {
  let adaptModelCalls = 0;
  const preparedTitles = new Map<string, string>();
  const adapter: ChannelAdapter = {
    id: "test-channel-adapter",
    version: "1",
    channel: "test",
    publicationType: "article",
    async prepare(contentPackage, destination) {
      preparedTitles.set(destination.id, contentPackage.document.title);
      return {
        title: contentPackage.document.title,
        digest: contentPackage.document.digest,
        body: { format: "html", content: `<p>${contentPackage.document.title}</p>` },
        assets: contentPackage.assets,
      };
    },
    async publish(_prepared, _account, context) {
      return { status: "succeeded", publishedAt: context.now().toISOString() };
    },
  };
  const store = new MemoryTaskStore();
  const service = new PublicationRunner(testRegistry(adapter), {
    resolveModel: async () => ({
      async complete() {
        adaptModelCalls += 1;
        return {
          content: "",
          toolCalls: [
            {
              id: "adapt-call",
              name: "submit_adapted_content",
              arguments: JSON.stringify({
                title: "小红书改写版标题",
                digest: "改写摘要",
                bodyMarkdown: "改写后的口语正文。",
              }),
            },
          ],
        };
      },
    }),
  });
  const request = await publicationRequest();
  request.destinations = request.destinations.slice(0, 2);
  request.accounts = request.accounts.slice(0, 2);
  request.destinations[0]!.writingStyle = { mode: "style", styleId: "preset:xiaohongshu-card" };
  request.destinations[1]!.writingStyle = { mode: "none" };

  const result = await service.publish(request, new TaskRunner(store).forJob("publish-adapt"));

  expect(result.status).toBe("succeeded");
  expect(adaptModelCalls).toBe(1);
  expect(preparedTitles.get("target-a")).toBe("小红书改写版标题");
  expect(preparedTitles.get("target-b")).toBe("标题");
  expect(result.destinations[0]?.prepared?.adaptation).toMatchObject({
    styleId: "preset:xiaohongshu-card",
    styleName: "小红书口语图文",
    title: "小红书改写版标题",
  });
  expect(result.destinations[1]?.prepared?.adaptation).toBeUndefined();

  // Re-running with same TaskStore replays the checkpointed adaptation without calling model again.
  await service.publish(request, new TaskRunner(store).forJob("publish-adapt"));
  expect(adaptModelCalls).toBe(1);
});

test("destinations execute concurrently within maxConcurrency while preserving order and error isolation", async () => {
  let active = 0;
  let peak = 0;
  const adapter: ChannelAdapter = {
    id: "test-channel-adapter",
    version: "1",
    channel: "test",
    publicationType: "article",
    async prepare(contentPackage, destination) {
      active += 1;
      peak = Math.max(peak, active);
      try {
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (destination.id === "target-3") {
          throw new Error("destination 3 failed");
        }
        return {
          title: contentPackage.document.title,
          digest: contentPackage.document.digest,
          body: { format: "html", content: `<p>${destination.id}</p>` },
          assets: contentPackage.assets,
        };
      } finally {
        active -= 1;
      }
    },
    async publish(_prepared, _account, context) {
      return { status: "succeeded", publishedAt: context.now().toISOString() };
    },
  };
  const service = new PublicationRunner(testRegistry(adapter), { maxConcurrency: 2 });
  const ids = ["1", "2", "3", "4", "5"];
  const request: PublicationRequest = {
    contentPackage: await sealContentPackage(contentPackage()),
    accounts: ids.map((id) => ({
      id: `account-${id}`,
      channel: "test",
      name: id,
      connectionId: `connection-${id}`,
      revision: 1,
    })),
    destinations: ids.map((id) => ({
      id: `target-${id}`,
      channel: "test",
      accountId: `account-${id}`,
      publicationType: "article",
    })),
  };

  const result = await service.publish(
    request,
    new TaskRunner(new MemoryTaskStore()).forJob("publish-concurrent"),
  );

  expect(peak).toBe(2);
  expect(result.status).toBe("partial");
  expect(result.destinations.map((item) => item.destinationId)).toEqual([
    "target-1",
    "target-2",
    "target-3",
    "target-4",
    "target-5",
  ]);
  expect(result.destinations.map((item) => item.status)).toEqual([
    "succeeded",
    "succeeded",
    "failed",
    "succeeded",
    "succeeded",
  ]);
});

function fakeAdapter(
  calls: Map<string, number>,
  behavior: Record<string, "fail-once" | "unknown">,
): ChannelAdapter {
  return {
    id: "test-channel-adapter",
    version: "1",
    channel: "test",
    publicationType: "article",
    async prepare(contentPackage, destination) {
      return {
        title: contentPackage.document.title,
        digest: contentPackage.document.digest,
        body: { format: "html", content: `<p>${destination.id}</p>` },
        assets: contentPackage.assets,
        metadata: { destinationId: destination.id },
      };
    },
    async publish(prepared, _account, context) {
      await context.task.run(
        {
          id: `upload-cover:${prepared.packageChecksum}`,
          version: "1",
          input: prepared.assets,
          effect: "idempotent",
        },
        async () => increment(calls, `${prepared.destinationId}:upload-cover`),
      );
      const created = await context.task.run(
        {
          id: "create",
          version: "1",
          input: { checksum: prepared.checksum, idempotencyKey: context.idempotencyKey },
          effect: "unsafe",
        },
        async () => {
          const count = increment(calls, `${prepared.destinationId}:create`);
          if (behavior[prepared.destinationId] === "fail-once" && count === 1) {
            throw new Error("rate limited");
          }
          if (behavior[prepared.destinationId] === "unknown") {
            throw new UnknownTaskOutcomeError("create response lost");
          }
          return { externalId: `${prepared.destinationId}-draft` };
        },
      );
      return {
        status: "succeeded",
        externalId: created.externalId,
        publishedAt: context.now().toISOString(),
      };
    },
  };
}

async function publicationRequest(): Promise<PublicationRequest> {
  const accounts: ChannelAccount[] = ["a", "b", "c"].map((id) => ({
    id: `account-${id}`,
    channel: "test",
    name: id,
    connectionId: `connection-${id}`,
    revision: 1,
  }));
  const destinations: PublicationDestination[] = ["a", "b", "c"].map((id) => ({
    id: `target-${id}`,
    channel: "test",
    accountId: `account-${id}`,
    publicationType: "article",
  }));
  return { contentPackage: await sealContentPackage(contentPackage()), accounts, destinations };
}

function testRegistry(adapter: ChannelAdapter, withPublisherTools = false): ChannelRegistry {
  return new ChannelRegistry([
    {
      definition: {
        id: "test",
        name: "测试渠道",
        description: "测试",
        connectorIds: ["test-connector"],
        defaultPublicationType: "article",
      },
      profiles: [
        {
          definition: {
            channel: "test",
            type: "article",
            version: "1",
            name: "文章",
            description: "测试文章",
            supportedModalities: ["article"],
            requiredArtifacts: [],
            optionalArtifacts: [],
            publisherTools: withPublisherTools
              ? [
                  {
                    id: "image",
                    name: "图片生成",
                    description: "测试图片生成工具",
                    capability: "image",
                  },
                ]
              : undefined,
          },
          instructions: "测试",
          outputSchema: {},
          parse: (value) => value,
        },
      ],
      adapters: [adapter],
    },
  ]);
}

async function sealContentPackage(value: ContentPackage): Promise<ContentPackage> {
  const { checksum: _checksum, ...payload } = structuredClone(value);
  return { ...payload, checksum: await computeContentPackageChecksum(payload) };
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
      bodyMarkdown: "正文",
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
        ],
      },
    },
    evidence: [],
    assets: [
      {
        id: "cover",
        mediaType: "image",
        source: { uri: "memory://cover" },
        checksum: "0".repeat(64),
      },
    ],
    materials: [],
    identity: {
      id: "identity-tech",
      name: "Tech",
      positioning: "技术",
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

function increment(calls: Map<string, number>, key: string): number {
  const next = (calls.get(key) ?? 0) + 1;
  calls.set(key, next);
  return next;
}

function fixedNow(): Date {
  return new Date("2026-07-14T00:00:00.000Z");
}

test("lookupPrepared reuses frozen preparation (including writingStyle adaptation) across retries and invalidates on semantic change", async () => {
  let adaptCalls = 0;
  let prepareCalls = 0;
  let publishCalls = 0;
  let templateVersion = "v1";
  const adapter: ChannelAdapter = {
    id: "test",
    version: "1",
    channel: "test",
    publicationType: "article",
    prepareFingerprint() {
      return { templateVersion };
    },
    async prepare(pkg) {
      prepareCalls += 1;
      return {
        title: `${pkg.document.title}:${templateVersion}`,
        digest: pkg.document.digest,
        body: {
          format: "html",
          content: `<p>${pkg.document.title}:${templateVersion}:${prepareCalls}</p>`,
        },
        assets: pkg.assets,
      };
    },
    async publish() {
      publishCalls += 1;
      if (publishCalls === 1) throw new Error("transient upload failure");
      return {
        status: "succeeded",
        externalId: `ext-${publishCalls}`,
        publishedAt: fixedNow().toISOString(),
      };
    },
  };
  const service = new PublicationRunner(testRegistry(adapter), {
    now: fixedNow,
    resolveModel: async () => ({
      async complete() {
        adaptCalls += 1;
        return {
          content: "",
          toolCalls: [
            {
              id: "adapt-call",
              name: "submit_adapted_content",
              arguments: JSON.stringify({
                title: `改写标题-${adaptCalls}`,
                digest: "改写摘要",
                bodyMarkdown: "改写正文。",
              }),
            },
          ],
        };
      },
    }),
  });
  const baseRequest = await publicationRequest();
  const singleRequest: PublicationRequest = {
    ...baseRequest,
    destinations: [
      {
        ...baseRequest.destinations[0]!,
        writingStyle: { mode: "style", styleId: "preset:xiaohongshu-card" },
      },
    ],
    accounts: [baseRequest.accounts[0]!],
  };

  const first = await service.publish(
    singleRequest,
    new TaskRunner(new MemoryTaskStore()).forJob("prep-reuse-1"),
  );
  expect(first.status).toBe("failed");
  const frozen = first.destinations[0]?.prepared;
  expect(frozen?.preparationKey).toBeTruthy();
  expect(frozen?.adaptation?.title).toBe("改写标题-1");
  expect(adaptCalls).toBe(1);
  expect(prepareCalls).toBe(1);

  const retry = await service.publish(
    singleRequest,
    new TaskRunner(new MemoryTaskStore()).forJob("prep-reuse-2"),
    {
      lookupPrepared: async (query) =>
        query.preparationKey === frozen?.preparationKey ? frozen : undefined,
    },
  );
  expect(retry.status).toBe("succeeded");
  expect(adaptCalls).toBe(1);
  expect(prepareCalls).toBe(1);
  expect(retry.destinations[0]?.prepared?.checksum).toBe(frozen?.checksum);
  expect(retry.destinations[0]?.prepared?.adaptation?.title).toBe("改写标题-1");

  // Changing the active template fingerprint invalidates the cached preparation.
  templateVersion = "v2";
  const afterTemplateChange = await service.publish(
    singleRequest,
    new TaskRunner(new MemoryTaskStore()).forJob("prep-reuse-3"),
    {
      lookupPrepared: async (query) =>
        query.preparationKey === frozen?.preparationKey ? frozen : undefined,
    },
  );
  expect(afterTemplateChange.status).toBe("succeeded");
  expect(adaptCalls).toBe(2);
  expect(prepareCalls).toBe(2);
  expect(afterTemplateChange.destinations[0]?.prepared?.title).toBe("改写标题-2:v2");
});

test("preflight failure fails the destination before expensive preparation", async () => {
  let prepareCalls = 0;
  let publishCalls = 0;
  const adapter: ChannelAdapter = {
    id: "preflight-adapter",
    version: "1",
    channel: "test",
    publicationType: "article",
    async preflight() {
      throw new Error("微信公众号发布前检查失败：微信 API 错误 48001: api unauthorized");
    },
    async prepare(contentPackage) {
      prepareCalls += 1;
      return {
        title: contentPackage.document.title,
        digest: contentPackage.document.digest,
        body: { format: "html", content: `<p>${contentPackage.document.title}</p>` },
        assets: contentPackage.assets,
      };
    },
    async publish(_prepared, _account, context) {
      publishCalls += 1;
      return { status: "succeeded", publishedAt: context.now().toISOString() };
    },
  };
  const service = new PublicationRunner(testRegistry(adapter), { now: fixedNow });
  const request = await publicationRequest();
  const result = await service.publish(
    request,
    new TaskRunner(new MemoryTaskStore()).forJob("publish-preflight"),
  );

  expect(result.status).toBe("failed");
  expect(result.destinations.every((item) => item.status === "failed")).toBe(true);
  expect(result.destinations[0]?.error).toContain("48001");
  expect(prepareCalls).toBe(0);
  expect(publishCalls).toBe(0);
});

test("model resolution failure only fails destinations that require a model", async () => {
  const calls = new Map<string, number>();
  const service = new PublicationRunner(testRegistry(fakeAdapter(calls, {})), {
    now: fixedNow,
    resolveModel: async () => {
      throw new Error("模型连接已禁用");
    },
  });
  const request = await publicationRequest();
  const result = await service.publish(
    request,
    new TaskRunner(new MemoryTaskStore()).forJob("publish-model-error"),
  );
  expect(result.status).toBe("succeeded");
  expect(calls.get("target-a:create")).toBe(1);
});

test("concurrent publish calls for the same package and destination serialize and reuse the receipt", async () => {
  let publishEffects = 0;
  let prepareCalls = 0;
  const adapter: ChannelAdapter = {
    id: "test-channel-adapter",
    version: "1",
    channel: "test",
    publicationType: "article",
    async prepare(contentPackage, destination) {
      prepareCalls += 1;
      return {
        title: contentPackage.document.title,
        digest: contentPackage.document.digest,
        body: { format: "html", content: `<p>${destination.id}</p>` },
        assets: contentPackage.assets,
      };
    },
    async publish(_prepared, _account, context) {
      await new Promise((resolve) => setTimeout(resolve, 30));
      publishEffects += 1;
      return {
        status: "succeeded",
        externalId: `external-${publishEffects}`,
        publishedAt: context.now().toISOString(),
      };
    },
  };
  const service = new PublicationRunner(testRegistry(adapter), { now: fixedNow });
  const base = await publicationRequest();
  const request: PublicationRequest = {
    ...base,
    destinations: [base.destinations[0]!],
    accounts: [base.accounts[0]!],
  };

  const [first, second] = await Promise.all([
    service.publish(request, new TaskRunner(new MemoryTaskStore()).forJob("publish-race-1")),
    service.publish(request, new TaskRunner(new MemoryTaskStore()).forJob("publish-race-2")),
  ]);

  expect(first.status).toBe("succeeded");
  expect(second.status).toBe("succeeded");
  expect(publishEffects).toBe(1);
  expect(prepareCalls).toBe(1);
  expect(first.destinations[0]?.receipt?.externalId).toBe("external-1");
  expect(second.destinations[0]?.receipt?.externalId).toBe("external-1");
});

test("succeeded receipt replay skips optional image connection resolution", async () => {
  let publishCalls = 0;
  let imageResolveCalls = 0;
  const adapter: ChannelAdapter = {
    id: "test-channel-adapter",
    version: "1",
    channel: "test",
    publicationType: "article",
    async prepare(contentPackage, destination) {
      return {
        title: contentPackage.document.title,
        digest: contentPackage.document.digest,
        body: { format: "html", content: `<p>${destination.id}</p>` },
        assets: contentPackage.assets,
      };
    },
    async publish(_prepared, _account, context) {
      publishCalls += 1;
      return { status: "succeeded", publishedAt: context.now().toISOString() };
    },
  };
  const service = new PublicationRunner(testRegistry(adapter, true), {
    now: fixedNow,
    lookupReceipt: async () => ({
      status: "succeeded",
      externalId: "already-published",
      publishedAt: "2026-07-14T00:00:00.000Z",
    }),
    resolveImage: async () => {
      imageResolveCalls += 1;
      throw new Error("image connection disabled");
    },
  });
  const base = await publicationRequest();
  const result = await service.publish(
    {
      ...base,
      destinations: [base.destinations[0]!],
      accounts: [base.accounts[0]!],
    },
    new TaskRunner(new MemoryTaskStore()).forJob("publish-receipt-before-image"),
  );

  expect(result.status).toBe("succeeded");
  expect(result.destinations[0]?.receipt?.externalId).toBe("already-published");
  expect(imageResolveCalls).toBe(0);
  expect(publishCalls).toBe(0);
});

test("edited writing style samples invalidate frozen preparation cache", async () => {
  let adaptCalls = 0;
  let style = {
    id: "custom:style-1",
    name: "自定义风格",
    description: "初始描述",
    enabled: true,
    builtIn: false,
    channel: "test",
    rules: {
      register: "conversational" as const,
      sentenceRhythm: "short" as const,
      structure: "narrative" as const,
      emojiDensity: "none" as const,
      lengthTarget: "short" as const,
      titlePattern: "直给标题",
    },
    samples: [{ title: "样文", text: "第一版样文锚点。" }],
    revision: 1,
    createdAt: fixedNow().toISOString(),
    updatedAt: fixedNow().toISOString(),
  };
  const adapter: ChannelAdapter = {
    id: "test-channel-adapter",
    version: "1",
    channel: "test",
    publicationType: "article",
    async prepare(contentPackage) {
      return {
        title: contentPackage.document.title,
        digest: contentPackage.document.digest,
        body: { format: "html", content: `<p>${contentPackage.document.title}</p>` },
        assets: contentPackage.assets,
      };
    },
    async publish(_prepared, _account, context) {
      return { status: "succeeded", publishedAt: context.now().toISOString() };
    },
  };
  const service = new PublicationRunner(testRegistry(adapter), {
    now: fixedNow,
    resolveWritingStyle: async () => structuredClone(style),
    resolveModel: async () => ({
      async complete() {
        adaptCalls += 1;
        return {
          content: "",
          toolCalls: [
            {
              id: `adapt-${adaptCalls}`,
              name: "submit_adapted_content",
              arguments: JSON.stringify({
                title: `改写标题-${adaptCalls}`,
                digest: "改写摘要",
                bodyMarkdown: "改写正文。",
              }),
            },
          ],
        };
      },
    }),
  });
  const base = await publicationRequest();
  const request: PublicationRequest = {
    ...base,
    destinations: [
      {
        ...base.destinations[0]!,
        writingStyle: { mode: "style", styleId: style.id },
      },
    ],
    accounts: [base.accounts[0]!],
  };
  let frozenKey: string | undefined;
  let frozenPrepared: import("./domain.ts").PreparedPublication | undefined;
  const lookupPrepared = async (query: { preparationKey: string }) =>
    frozenPrepared && query.preparationKey === frozenKey ? frozenPrepared : undefined;

  const first = await service.publish(
    request,
    new TaskRunner(new MemoryTaskStore()).forJob("style-samples-1"),
    { lookupPrepared },
  );
  frozenKey = first.destinations[0]?.prepared?.preparationKey;
  frozenPrepared = first.destinations[0]?.prepared;
  expect(frozenKey).toBeTruthy();
  expect(adaptCalls).toBe(1);

  style = {
    ...style,
    samples: [{ title: "样文", text: "第二版样文锚点。" }],
  };
  const second = await service.publish(
    request,
    new TaskRunner(new MemoryTaskStore()).forJob("style-samples-2"),
    { lookupPrepared },
  );
  expect(second.status).toBe("succeeded");
  expect(second.destinations[0]?.prepared?.preparationKey).not.toBe(frozenKey);
  expect(adaptCalls).toBe(2);
});
