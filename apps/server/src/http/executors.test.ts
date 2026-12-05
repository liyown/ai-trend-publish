import { expect, test } from "vitest";
import {
  ArticleDocumentSchemaVersion,
  ArticleSchemaVersion,
  ArticleSourceFormat,
  ChannelId,
  ContentAssetMediaType,
  ExtensionPlatformId,
  PublicationBatchStatus,
  PublicationTargetStatus,
  WorkspaceKind,
  type ContentPackage,
} from "@trendpublish/contracts";
import { computeContentAssetChecksum, computeContentPackageChecksum } from "#article";
import { hashCanonicalUrl } from "#db";
import { createWorkspaceEntity } from "#workspace";
import { createLocalApplicationRuntime } from "../application/runtime.ts";
import { MemoryObjectStorage, objectStorageUri } from "#storage";
import { createHttpApp } from "./app.ts";
import { auth, buildTestDeps } from "./app-test-support.ts";

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 5, 6, 7, 8]);

async function seedContentPackage(
  runtime: Awaited<ReturnType<ReturnType<typeof buildTestDeps>["getRuntime"]>>,
): Promise<string> {
  const checksum = await computeContentAssetChecksum(PNG_BYTES);
  const stored = await runtime.objects.put({
    key: "test/cover.png",
    body: PNG_BYTES,
    contentType: "image/png",
  });
  const base: Omit<ContentPackage, "checksum"> = {
    schemaVersion: ArticleSchemaVersion.ContentPackage,
    id: "pkg_ext_1",
    source: {
      format: ArticleSourceFormat.Markdown,
      title: "AI 工程化发布实录",
      digest: "从工作区内容包一键派发到知乎、掘金与小红书草稿箱。",
      bodyMarkdown: "# AI 工程化发布实录\n\n正文内容。",
    },
    document: {
      schemaVersion: ArticleDocumentSchemaVersion.Current,
      title: "AI 工程化发布实录",
      digest: "从工作区内容包一键派发到知乎、掘金与小红书草稿箱。",
      root: {
        id: "root",
        type: "root",
        children: [
          {
            id: "b1",
            type: "paragraph",
            children: [{ id: "i1", type: "text", text: "正文内容。" }],
          },
        ],
      },
    },
    evidence: [],
    materials: [],
    assets: [
      {
        id: "cover-1",
        mediaType: ContentAssetMediaType.Image,
        source: { uri: objectStorageUri(stored.key) },
        mimeType: "image/png",
        checksum,
        alt: "封面",
        metadata: { role: "cover" },
      },
    ],
    identity: {
      id: "id-1",
      name: "技术周刊",
      positioning: "AI 工程",
      audience: "开发者",
      tone: "克制专业",
      revision: 1,
    },
    build: { sourceHash: "hash-1", compilerVersion: "1" },
    quality: { reportId: "q1", policyVersion: "1", warnings: [] },
    origin: { planId: "plan-1", planRevision: 1, jobId: "job-gen-1" },
    createdAt: "2026-12-04T08:00:00.000Z",
  };
  const pkg: ContentPackage = { ...base, checksum: await computeContentPackageChecksum(base) };
  await runtime.workspace.save(
    WorkspaceKind.ContentPackage,
    createWorkspaceEntity({
      id: pkg.id,
      jobId: "job-gen-1",
      planId: "plan-1",
      contentPackage: pkg,
    }),
  );
  return pkg.id;
}

test("browser extension executor API runs full enqueue -> ping -> heartbeat -> claim -> asset -> receipt loop", async () => {
  const runtime = await createLocalApplicationRuntime(":memory:", new MemoryObjectStorage());
  const baseDeps = buildTestDeps();
  const app = createHttpApp({
    ...baseDeps,
    getRuntime: async () => runtime,
  });

  // 1. Pair a browser-extension delivery connection.
  const connRes = await app.request("/api/connections", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({
      connectorId: "browser-extension",
      name: "Mac Chrome 扩展",
      enabled: true,
      settings: { nodeName: "Mac Chrome 扩展", autoDispatch: true, draftOnly: true },
      credentials: { pairingToken: "pair-token-super-secret" },
    }),
  });
  expect(connRes.status).toBe(201);

  // 2. Create a Juejin extension publishing account bound to an isolated vault account slot.
  const accountRes = await app.request("/api/channel-accounts", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "我的掘金矩阵号",
      enabled: true,
      channel: ChannelId.Juejin,
      connectorId: ChannelId.Juejin,
      settings: {
        draftOnly: true,
        defaultTags: "AI, TypeScript",
        targetAccountSlotId: "slot_juejin_01",
        targetPlatformUserId: "uid-juejin-888",
        targetUsername: "yaowen-matrix",
      },
      credentials: {},
      publisher: { toolConnectionIds: [] },
    }),
  });
  expect(accountRes.status).toBe(201);
  const { channelAccount } = (await accountRes.json()) as { channelAccount: { id: string } };

  // 3. Publish a content package to Juejin (should enqueue to browser extension).
  const packageId = await seedContentPackage(runtime);
  const pubJob = await runtime.publishing.publish({
    packageId,
    destinations: [{ accountId: channelAccount.id, publicationType: "article" }],
  });
  expect(pubJob.output?.status).toBe(PublicationBatchStatus.Pending);

  // 4. Reject invalid pairing token.
  const badPing = await app.request("/api/executors/ping", {
    method: "POST",
    headers: { Authorization: "Bearer wrong-token" },
  });
  expect(badPing.status).toBe(401);

  // 5. Valid pairing token ping + CORS header check.
  const extHeaders = {
    Authorization: "Bearer pair-token-super-secret",
    Origin: "chrome-extension://abcdefghijklmnop",
  };
  const pingRes = await app.request("/api/executors/ping", {
    method: "POST",
    headers: extHeaders,
  });
  expect(pingRes.status).toBe(200);
  expect(pingRes.headers.get("Access-Control-Allow-Origin")).toBe(
    "chrome-extension://abcdefghijklmnop",
  );
  const pingBody = (await pingRes.json()) as { pendingCount: number; nodeName: string };
  expect(pingBody.pendingCount).toBe(1);
  expect(pingBody.nodeName).toBe("Mac Chrome 扩展");

  // 6. Heartbeat updates executor status (including isolated account slots) exposed to Dashboard Connections.
  const hbRes = await app.request("/api/executors/heartbeat", {
    method: "POST",
    headers: { ...extHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({
      extensionVersion: "1.1.0",
      platforms: [
        {
          platform: ExtensionPlatformId.Juejin,
          loggedIn: true,
          platformUserId: "uid-juejin-888",
          username: "yaowen",
          checkedAt: "2026-12-04T09:00:00.000Z",
        },
      ],
      accounts: [
        {
          slotId: "slot_juejin_01",
          platform: ExtensionPlatformId.Juejin,
          label: "矩阵号 A",
          platformUserId: "uid-juejin-888",
          username: "yaowen-matrix",
          status: "active",
          lastVerifiedAt: "2026-12-04T09:00:00.000Z",
          createdAt: "2026-12-04T09:00:00.000Z",
        },
      ],
    }),
  });
  expect(hbRes.status).toBe(200);

  const listConnRes = await app.request("/api/connections?category=delivery", { headers: auth });
  const listConnBody = (await listConnRes.json()) as {
    executorStatuses: Array<{
      online: boolean;
      nodeName: string;
      platforms: unknown[];
      accounts?: Array<{ slotId: string; platformUserId?: string }>;
    }>;
  };
  expect(listConnBody.executorStatuses).toHaveLength(1);
  expect(listConnBody.executorStatuses[0]?.online).toBe(true);
  expect(listConnBody.executorStatuses[0]?.accounts?.[0]?.slotId).toBe("slot_juejin_01");
  expect(listConnBody.executorStatuses[0]?.accounts?.[0]?.platformUserId).toBe("uid-juejin-888");

  // 7. Fetch pending deliveries, verify targetAccount propagation, claim lease, download verified PNG asset, and submit receipt.
  const listDelRes = await app.request("/api/executors/deliveries?status=pending", {
    headers: extHeaders,
  });
  expect(listDelRes.status).toBe(200);
  const { items } = (await listDelRes.json()) as {
    items: Array<{
      id: string;
      channel: string;
      payload: {
        assets: Array<{ id: string }>;
        targetAccount?: { slotId?: string; platformUserId?: string; username?: string };
      };
    }>;
  };
  expect(items).toHaveLength(1);
  const deliveryId = items[0]!.id;
  expect(items[0]!.channel).toBe(ChannelId.Juejin);
  expect(items[0]!.payload.targetAccount).toEqual({
    slotId: "slot_juejin_01",
    platformUserId: "uid-juejin-888",
    username: "yaowen-matrix",
  });

  const claimRes = await app.request(`/api/executors/deliveries/${deliveryId}/claim`, {
    method: "POST",
    headers: extHeaders,
  });
  expect(claimRes.status).toBe(200);

  const assetRes = await app.request(`/api/executors/deliveries/${deliveryId}/assets/cover-1`, {
    headers: extHeaders,
  });
  expect(assetRes.status).toBe(200);
  expect(new Uint8Array(await assetRes.arrayBuffer())).toEqual(PNG_BYTES);

  const receiptRes = await app.request(`/api/executors/deliveries/${deliveryId}/receipt`, {
    method: "POST",
    headers: { ...extHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({
      status: "succeeded",
      externalId: "draft-999",
      url: "https://juejin.cn/editor/drafts/draft-999",
      message: "已写入掘金草稿箱",
      stage: "draft",
    }),
  });
  expect(receiptRes.status).toBe(200);

  // 8. Verify workspace StoredPublication ledger was updated to succeeded with draft URL!
  const storedPublications = await runtime.workspace.list(WorkspaceKind.Publication);
  expect(storedPublications).toHaveLength(1);
  expect(storedPublications[0]?.batch.status).toBe(PublicationBatchStatus.Succeeded);
  expect(storedPublications[0]?.batch.destinations[0]?.status).toBe(
    PublicationTargetStatus.Succeeded,
  );
  expect(storedPublications[0]?.batch.destinations[0]?.receipt?.url).toBe(
    "https://juejin.cn/editor/drafts/draft-999",
  );
});

test("browser extension reverse capture, one-click web clipper, and consumed source dedup memory work end-to-end", async () => {
  const runtime = await createLocalApplicationRuntime(":memory:", new MemoryObjectStorage());
  const baseDeps = buildTestDeps();
  const app = createHttpApp({
    ...baseDeps,
    getRuntime: async () => runtime,
  });

  // 1. Pair a browser-extension connection.
  const connRes = await app.request("/api/connections", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({
      connectorId: "browser-extension",
      name: "本地采集扩展",
      enabled: true,
      settings: { nodeName: "本地采集扩展", autoDispatch: true, draftOnly: true },
      credentials: { pairingToken: "pair-token-capture-test" },
    }),
  });
  expect(connRes.status).toBe(201);
  const { connection } = (await connRes.json()) as { connection: { id: string } };
  const extHeaders = {
    Authorization: "Bearer pair-token-capture-test",
    Origin: "chrome-extension://abcdefghijklmnop",
  };

  // 2. Server enqueues a reverse capture request and waits for the extension to complete it.
  const captureRecord = await runtime.executors.enqueueCapture({
    executorConnectionId: connection.id,
    url: "https://mp.weixin.qq.com/s/test-article",
  });
  const waiting = runtime.executors.waitForCapture(captureRecord.id, 10_000);

  const pendingRes = await app.request("/api/executors/captures", { headers: extHeaders });
  expect(pendingRes.status).toBe(200);
  const { items: pendingCaptures } = (await pendingRes.json()) as {
    items: Array<{ id: string; url: string }>;
  };
  expect(pendingCaptures).toHaveLength(1);
  expect(pendingCaptures[0]?.id).toBe(captureRecord.id);

  const submitRes = await app.request(`/api/executors/captures/${captureRecord.id}/result`, {
    method: "POST",
    headers: { ...extHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({
      status: "succeeded",
      result: {
        url: "https://mp.weixin.qq.com/s/test-article",
        title: "公众号深度实测",
        content: "# 公众号深度实测\n\n通过本地登录态安全采集的正文内容。",
        author: "技术编辑部",
        capturedAt: "2026-12-04T10:00:00.000Z",
      },
    }),
  });
  expect(submitRes.status).toBe(200);

  const resolved = await waiting;
  expect(resolved.result?.title).toBe("公众号深度实测");
  expect(resolved.result?.content).toContain("本地登录态安全采集");

  // 3a. One-click Web Clipper defaults to pushing into the "浏览器剪藏信号源" webhook Source.
  const clipSourceRes = await app.request("/api/executors/clips", {
    method: "POST",
    headers: { ...extHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({
      url: "https://zhuanlan.zhihu.com/p/999888?utm_source=wechat",
      title: "知乎深度专栏推流",
      content: "这是一篇一键剪藏推入数据源的高价值素材。",
      author: "专栏作者",
    }),
  });
  expect(clipSourceRes.status).toBe(201);
  const clipSourceBody = (await clipSourceRes.json()) as {
    ok: boolean;
    target: string;
    sourceId: string;
    sourceName: string;
    signalId: string;
  };
  expect(clipSourceBody.ok).toBe(true);
  expect(clipSourceBody.target).toBe("source");
  expect(clipSourceBody.sourceName).toBe("浏览器剪藏信号源");
  expect(clipSourceBody.signalId).toBeTruthy();

  const bufferedSignals = await runtime.sourceSignals.listBySource(clipSourceBody.sourceId);
  expect(bufferedSignals).toHaveLength(1);
  expect(bufferedSignals[0]?.title).toBe("知乎深度专栏推流");

  // 3b. Web Clipper also supports explicitly clipping into a KnowledgeBase.
  const clipRes = await app.request("/api/executors/clips", {
    method: "POST",
    headers: { ...extHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({
      target: "knowledge-base",
      url: "https://zhuanlan.zhihu.com/p/123456?utm_source=wechat",
      title: "知乎深度专栏文章",
      content: "这是一篇一键剪藏进入知识库的参考素材。",
      author: "专栏作者",
    }),
  });
  expect(clipRes.status).toBe(201);
  const clipBody = (await clipRes.json()) as {
    ok: boolean;
    target: string;
    knowledgeBaseId: string;
    knowledgeBaseName: string;
    documentId: string;
  };
  expect(clipBody.ok).toBe(true);
  expect(clipBody.target).toBe("knowledge-base");
  expect(clipBody.knowledgeBaseName).toBe("浏览器剪藏");

  const kbs = await runtime.workspace.list(WorkspaceKind.KnowledgeBase);
  expect(kbs).toHaveLength(1);
  expect(kbs[0]?.documents[0]?.title).toBe("知乎深度专栏文章");
  expect(kbs[0]?.documents[0]?.content).toContain("一键剪藏进入知识库");

  // 4. Cross-run URL deduplication memory canonicalizes tracking params per identity/plan.
  const scopes = [
    { kind: "identity" as const, id: "id-tech" },
    { kind: "plan" as const, id: "plan-daily" },
  ];
  await runtime.consumedSources.record({
    scopes,
    jobId: "job-1",
    packageId: "pkg-1",
    urls: [
      {
        url: "https://example.com/launch?utm_source=hn&utm_medium=social#top",
        title: "Major Launch",
      },
    ],
  });
  const coveredHashes = await runtime.consumedSources.findCoveredUrlHashes(scopes, [
    "https://example.com/launch?ref=twitter",
    "https://example.com/brand-new",
  ]);
  expect(coveredHashes.has(hashCanonicalUrl("https://example.com/launch?ref=twitter"))).toBe(true);
  expect(coveredHashes.has(hashCanonicalUrl("https://example.com/brand-new"))).toBe(false);
});

test("1-click extension pairing ticket issues once, rejects replay, and auto-binds imported accounts idempotently", async () => {
  const runtime = await createLocalApplicationRuntime(":memory:", new MemoryObjectStorage());
  const baseDeps = buildTestDeps();
  const app = createHttpApp({
    ...baseDeps,
    getRuntime: async () => runtime,
  });

  // 1. Ticket issuance must require Dashboard Bearer auth.
  const unauthTicketRes = await app.request("/api/connections/browser-extension/pair-ticket", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  expect(unauthTicketRes.status).toBe(401);

  // 2. Authenticated Dashboard mints a 60s single-use ticket and auto-creates the extension connection.
  const ticketRes = await app.request("/api/connections/browser-extension/pair-ticket", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ nodeName: "Ego Browser 节点" }),
  });
  expect(ticketRes.status).toBe(201);
  const ticketBody = (await ticketRes.json()) as {
    ticket: string;
    connectionId: string;
    nodeName: string;
    createdConnection: boolean;
  };
  expect(ticketBody.ticket.startsWith("tp_pair_")).toBe(true);
  expect(ticketBody.nodeName).toBe("Ego Browser 节点");
  expect(ticketBody.createdConnection).toBe(true);

  // 3. Extension exchanges the single-use ticket without Dashboard API key.
  const exchangeRes = await app.request("/api/executors/pair/exchange", {
    method: "POST",
    headers: {
      Origin: "chrome-extension://abcdefghijklmnop",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ticket: ticketBody.ticket }),
  });
  expect(exchangeRes.status).toBe(200);
  const exchanged = (await exchangeRes.json()) as {
    ok: boolean;
    connectionId: string;
    nodeName: string;
    pairingToken: string;
  };
  expect(exchanged.ok).toBe(true);
  expect(exchanged.connectionId).toBe(ticketBody.connectionId);
  expect(exchanged.pairingToken.length).toBeGreaterThanOrEqual(16);

  // 4. Replaying the same ticket must be rejected.
  const replayRes = await app.request("/api/executors/pair/exchange", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ticket: ticketBody.ticket }),
  });
  expect(replayRes.status).toBe(401);

  // 5. Exchanged pairingToken immediately authenticates /api/executors/ping and /api/executors/auto-bind.
  const pingRes = await app.request("/api/executors/ping", {
    method: "POST",
    headers: { Authorization: `Bearer ${exchanged.pairingToken}` },
  });
  expect(pingRes.status).toBe(200);

  const slotsPayload = {
    slots: [
      {
        slotId: "slot_zhihu_1",
        platform: ExtensionPlatformId.Zhihu,
        platformUserId: "zhihu-u1",
        username: "知乎大号",
      },
      {
        slotId: "slot_juejin_1",
        platform: ExtensionPlatformId.Juejin,
        platformUserId: "juejin-u1",
        username: "掘金工程师",
      },
    ],
  };

  const bindRes1 = await app.request("/api/executors/auto-bind", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${exchanged.pairingToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(slotsPayload),
  });
  expect(bindRes1.status).toBe(201);
  const bindBody1 = (await bindRes1.json()) as {
    ok: boolean;
    created: Array<{ id: string; channel: string; slotId: string }>;
    skipped: number;
  };
  expect(bindBody1.ok).toBe(true);
  expect(bindBody1.created).toHaveLength(2);
  expect(bindBody1.skipped).toBe(0);

  // 6. Calling auto-bind a second time with the same slots is idempotent (0 created, 2 skipped).
  const bindRes2 = await app.request("/api/executors/auto-bind", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${exchanged.pairingToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(slotsPayload),
  });
  expect(bindRes2.status).toBe(200);
  const bindBody2 = (await bindRes2.json()) as {
    ok: boolean;
    created: Array<unknown>;
    skipped: number;
  };
  expect(bindBody2.created).toHaveLength(0);
  expect(bindBody2.skipped).toBe(2);

  const accounts = await runtime.workspace.list(WorkspaceKind.ChannelAccount);
  expect(accounts).toHaveLength(2);
  expect(accounts.map((a) => a.channel).sort()).toEqual([ChannelId.Juejin, ChannelId.Zhihu]);
});
