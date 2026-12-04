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
