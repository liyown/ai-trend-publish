import { Hono, type Context } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import {
  EXTENSION_PLATFORM_IDS,
  ExtensionCaptureStatus,
  ExtensionDeliveryStatus,
  PublicationBatchStatus,
  PublicationTargetStatus,
  SourceKind,
  WorkspaceKind,
  type ChannelAccount,
  type ExtensionAutoBindResponse,
  type ExtensionClipResponse,
  type ExtensionClipSourceOption,
  type ExtensionDeliveryRecord,
  type ExtensionPairExchangeResponse,
  type ExtensionPingResponse,
  type ExtensionPlatformId,
  type KnowledgeBase,
  type PublishReceipt,
  type Source,
} from "@trendpublish/contracts";
import { verifyContentAssetChecksum } from "#article";
import { FetchPublicationAssetLoader } from "#publishing";
import { createWorkspaceEntity, reviseWorkspaceEntity } from "#workspace";
import { factory, type AppVariables } from "../deps.ts";
import { HttpError, jsonValidator } from "../middleware/errors.ts";
import { safeEqual } from "../middleware/auth.ts";
import { defaultPairingTicketStore } from "./pairing-tickets.ts";
import { SERVER_VERSION } from "../../shared/utils/server-version.ts";

const platformIdSchema = z.enum(
  EXTENSION_PLATFORM_IDS as [ExtensionPlatformId, ...ExtensionPlatformId[]],
);

const heartbeatSchema = z.object({
  extensionVersion: z.string().min(1).max(64),
  platforms: z
    .array(
      z.object({
        platform: platformIdSchema,
        loggedIn: z.boolean(),
        platformUserId: z.string().max(200).optional(),
        username: z.string().max(120).optional(),
        avatarUrl: z.string().max(1000).optional(),
        profileUrl: z.string().max(1000).optional(),
        checkedAt: z.string().min(1),
        error: z.string().max(500).optional(),
      }),
    )
    .max(40),
  accounts: z
    .array(
      z.object({
        slotId: z.string().min(1).max(120),
        platform: platformIdSchema,
        label: z.string().max(120).optional(),
        platformUserId: z.string().min(1).max(200),
        username: z.string().min(1).max(120),
        avatarUrl: z.string().max(1000).optional(),
        profileUrl: z.string().max(1000).optional(),
        status: z.enum(["active", "expired", "unknown"]),
        lastVerifiedAt: z.string().min(1),
        createdAt: z.string().min(1),
      }),
    )
    .max(200)
    .optional(),
});

const receiptSchema = z.object({
  status: z.enum(["succeeded", "failed"]),
  externalId: z.string().max(200).optional(),
  url: z.string().url().max(2000).optional(),
  message: z.string().max(1000).optional(),
  stage: z.enum(["draft", "published"]).optional(),
  errorCode: z.string().max(100).optional(),
});

const captureResultSchema = z.object({
  status: z.enum(["succeeded", "failed"]),
  result: z
    .object({
      title: z.string().min(1).max(500),
      content: z.string().min(1).max(200_000),
      url: z.string().url().max(4000),
      author: z.string().max(200).optional(),
      publishedAt: z.string().max(100).optional(),
      excerpt: z.string().max(2000).optional(),
      siteName: z.string().max(200).optional(),
    })
    .optional(),
  error: z.string().max(1000).optional(),
});

const clipSchema = z.object({
  url: z.string().url().max(4000),
  title: z.string().trim().min(1).max(500),
  content: z.string().trim().min(1).max(200_000),
  author: z.string().trim().max(200).optional(),
  publishedAt: z.string().trim().max(100).optional(),
  siteName: z.string().trim().max(200).optional(),
  target: z.enum(["knowledge-base", "source"]).default("source"),
  knowledgeBaseId: z.string().trim().min(1).max(200).optional(),
  sourceId: z.string().trim().min(1).max(200).optional(),
  tags: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
});

const pairExchangeSchema = z.object({
  ticket: z.string().trim().min(8).max(200),
});

const autoBindSchema = z.object({
  slots: z
    .array(
      z.object({
        slotId: z.string().trim().min(1).max(120),
        platform: platformIdSchema,
        label: z.string().trim().max(120).optional(),
        platformUserId: z.string().trim().min(1).max(200),
        username: z.string().trim().min(1).max(120),
      }),
    )
    .min(1)
    .max(40),
});

interface AuthenticatedExecutor {
  connectionId: string;
  nodeName: string;
  autoDispatch: boolean;
  draftOnly: boolean;
}

function isAllowedExtensionOrigin(origin: string | undefined): boolean {
  if (!origin) return false;
  return (
    origin.startsWith("chrome-extension://") ||
    origin.startsWith("moz-extension://") ||
    origin.startsWith("safari-web-extension://") ||
    origin.startsWith("http://localhost:") ||
    origin.startsWith("http://127.0.0.1:")
  );
}

const extensionCors = factory.createMiddleware(async (c, next) => {
  const origin = c.req.header("Origin");
  if (isAllowedExtensionOrigin(origin)) {
    c.header("Access-Control-Allow-Origin", origin!);
    c.header("Vary", "Origin");
    c.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    c.header("Access-Control-Allow-Headers", "Authorization, Content-Type");
    c.header("Access-Control-Max-Age", "86400");
  }
  if (c.req.method === "OPTIONS") {
    return c.body(null, 204);
  }
  return next();
});

async function authenticateExecutor(
  c: Context<{ Variables: AppVariables }>,
): Promise<AuthenticatedExecutor> {
  const header = c.req.header("Authorization");
  if (!header || !header.startsWith("Bearer ")) {
    throw new HttpError("缺少浏览器扩展配对令牌", 401);
  }
  const provided = header.slice("Bearer ".length).trim();
  if (!provided) throw new HttpError("浏览器扩展配对令牌无效", 401);

  const runtime = await c.var.deps.getRuntime();
  const candidates = await runtime.connectionManager.listByCapability("browser-extension");
  for (const candidate of candidates) {
    const matched = await runtime.connectionManager.verifyCredential(
      candidate.id,
      "pairingToken",
      (token: string) => safeEqual(provided, token),
    );
    if (matched) {
      const settings = candidate.settings ?? {};
      return {
        connectionId: candidate.id,
        nodeName:
          typeof settings["nodeName"] === "string" && settings["nodeName"].trim()
            ? settings["nodeName"].trim()
            : candidate.name,
        autoDispatch: settings["autoDispatch"] !== false,
        draftOnly: settings["draftOnly"] !== false,
      };
    }
  }
  throw new HttpError("浏览器扩展配对令牌无效或对应连接已停用", 401);
}

function publicDelivery(record: ExtensionDeliveryRecord): ExtensionDeliveryRecord {
  return {
    id: record.id,
    jobId: record.jobId,
    packageId: record.packageId,
    destinationId: record.destinationId,
    accountId: record.accountId,
    ...(record.accountName ? { accountName: record.accountName } : {}),
    executorConnectionId: record.executorConnectionId,
    channel: record.channel,
    publicationType: record.publicationType,
    idempotencyKey: record.idempotencyKey,
    status: record.status,
    ...(record.leaseUntil ? { leaseUntil: record.leaseUntil } : {}),
    payload: record.payload,
    ...(record.receipt ? { receipt: record.receipt } : {}),
    ...(record.error ? { error: record.error } : {}),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

const ping = factory.createHandlers(async (c) => {
  const executor = await authenticateExecutor(c);
  const runtime = await c.var.deps.getRuntime();
  const pendingCount = await runtime.executors.countPendingDeliveries(executor.connectionId);
  const response: ExtensionPingResponse = {
    ok: true,
    connectionId: executor.connectionId,
    nodeName: executor.nodeName,
    serverVersion: SERVER_VERSION,
    pendingCount,
    draftOnlyDefault: executor.draftOnly,
    autoDispatchDefault: executor.autoDispatch,
  };
  return c.json(response);
});

const heartbeat = factory.createHandlers(
  zValidator("json", heartbeatSchema, jsonValidator),
  async (c) => {
    const executor = await authenticateExecutor(c);
    const body = c.req.valid("json");
    const runtime = await c.var.deps.getRuntime();
    const status = await runtime.executors.upsertHeartbeat({
      connectionId: executor.connectionId,
      nodeName: executor.nodeName,
      extensionVersion: body.extensionVersion,
      platforms: body.platforms,
      accounts: body.accounts,
    });
    const pendingCount = await runtime.executors.countPendingDeliveries(executor.connectionId);
    return c.json({ status, pendingCount });
  },
);

const listDeliveries = factory.createHandlers(async (c) => {
  const executor = await authenticateExecutor(c);
  const runtime = await c.var.deps.getRuntime();
  const statusQuery = c.req.query("status")?.trim();
  const limit = Number.parseInt(c.req.query("limit") ?? "50", 10);
  const statuses =
    statusQuery === "pending"
      ? [ExtensionDeliveryStatus.Pending, ExtensionDeliveryStatus.Claimed]
      : statusQuery === "history"
        ? [ExtensionDeliveryStatus.Succeeded, ExtensionDeliveryStatus.Failed]
        : undefined;
  const items = await runtime.executors.listDeliveries({
    executorConnectionId: executor.connectionId,
    statuses,
    limit: Number.isFinite(limit) ? limit : 50,
  });
  return c.json({ items: items.map(publicDelivery) });
});

const claimDelivery = factory.createHandlers(async (c) => {
  const executor = await authenticateExecutor(c);
  const deliveryId = c.req.param("id");
  if (!deliveryId) throw new HttpError("缺少任务 ID", 400);
  const runtime = await c.var.deps.getRuntime();
  const claimed = await runtime.executors.claimDelivery(deliveryId, executor.connectionId);
  if (!claimed) {
    throw new HttpError("待发任务不存在或已完成", 404);
  }
  return c.json({ delivery: publicDelivery(claimed) });
});

const getDeliveryAsset = factory.createHandlers(async (c) => {
  const executor = await authenticateExecutor(c);
  const deliveryId = c.req.param("id");
  const assetId = c.req.param("assetId");
  if (!deliveryId || !assetId) throw new HttpError("缺少任务或资产 ID", 400);
  const runtime = await c.var.deps.getRuntime();
  const delivery = await runtime.executors.getDelivery(deliveryId);
  if (!delivery || delivery.executorConnectionId !== executor.connectionId) {
    throw new HttpError("待发任务不存在", 404);
  }
  const asset = delivery.prepared.assets.find((item) => item.id === assetId);
  if (!asset) {
    throw new HttpError("资产不存在", 404);
  }
  const loader = new FetchPublicationAssetLoader({ objects: runtime.objects });
  const loaded = await loader.load(asset, c.req.raw.signal);
  if (!(await verifyContentAssetChecksum(loaded.bytes, asset.checksum))) {
    throw new HttpError("资产完整性校验失败", 422);
  }
  return new Response(new Uint8Array(loaded.bytes), {
    status: 200,
    headers: {
      "Content-Type": loaded.mimeType,
      "Content-Disposition": `inline; filename="${loaded.filename.replace(/["\\\r\n]/g, "_")}"`,
      "Cache-Control": "private, max-age=300",
    },
  });
});

const submitReceipt = factory.createHandlers(
  zValidator("json", receiptSchema, jsonValidator),
  async (c) => {
    const executor = await authenticateExecutor(c);
    const deliveryId = c.req.param("id");
    if (!deliveryId) throw new HttpError("缺少任务 ID", 400);
    const body = c.req.valid("json");
    const runtime = await c.var.deps.getRuntime();
    const now = new Date();
    const receipt: PublishReceipt = {
      status:
        body.status === "succeeded"
          ? PublicationTargetStatus.Succeeded
          : PublicationTargetStatus.Failed,
      ...(body.externalId ? { externalId: body.externalId } : {}),
      ...(body.url ? { url: body.url } : {}),
      ...(body.message ? { message: body.message } : {}),
      publishedAt: now.toISOString(),
      metadata: {
        stage: body.stage ?? "draft",
        executorConnectionId: executor.connectionId,
        deliveryId,
        ...(body.errorCode ? { errorCode: body.errorCode } : {}),
      },
    };
    const updated = await runtime.executors.completeDelivery({
      id: deliveryId,
      executorConnectionId: executor.connectionId,
      status: body.status,
      receipt,
      error: body.status === "failed" ? (body.message ?? "扩展同步失败") : undefined,
      now,
    });
    if (!updated) {
      throw new HttpError("待发任务不存在", 404);
    }

    // Sync receipt back into workspace StoredPublication ledger so Dashboard reflects completion immediately.
    const publications = await runtime.workspace.list(WorkspaceKind.Publication);
    for (const publication of publications) {
      if (
        updated.jobId
          ? publication.jobId !== updated.jobId
          : publication.packageId !== updated.packageId
      ) {
        continue;
      }
      const targetIndex = publication.batch.destinations.findIndex(
        (dest) => dest.destinationId === updated.destinationId,
      );
      if (targetIndex < 0) continue;
      const nextDestinations = publication.batch.destinations.map((dest, idx) =>
        idx === targetIndex
          ? {
              ...dest,
              status: receipt.status,
              receipt,
              error:
                receipt.status === PublicationTargetStatus.Succeeded ? undefined : receipt.message,
            }
          : dest,
      );
      const nextBatch = {
        ...publication.batch,
        status: recomputeBatchStatus(nextDestinations.map((item) => item.status)),
        destinations: nextDestinations,
      };
      await runtime.workspace.save(
        WorkspaceKind.Publication,
        reviseWorkspaceEntity(
          publication,
          {
            jobId: publication.jobId,
            packageId: publication.packageId,
            batch: nextBatch,
          },
          now,
        ),
      );
      break;
    }

    return c.json({ delivery: publicDelivery(updated) });
  },
);

function recomputeBatchStatus(statuses: PublicationTargetStatus[]): PublicationBatchStatus {
  if (statuses.some((status) => status === PublicationTargetStatus.Unknown)) {
    return PublicationBatchStatus.NeedsAttention;
  }
  const hasPending = statuses.some(
    (status) =>
      status === PublicationTargetStatus.PendingExecutor ||
      status === PublicationTargetStatus.Executing,
  );
  const successes = statuses.filter(
    (status) => status === PublicationTargetStatus.Succeeded,
  ).length;
  if (successes === statuses.length && statuses.length > 0) {
    return PublicationBatchStatus.Succeeded;
  }
  if (hasPending) {
    return statuses.some((status) => status === PublicationTargetStatus.Failed)
      ? PublicationBatchStatus.Partial
      : PublicationBatchStatus.Pending;
  }
  if (successes > 0) return PublicationBatchStatus.Partial;
  return PublicationBatchStatus.Failed;
}

const listCaptures = factory.createHandlers(async (c) => {
  const executor = await authenticateExecutor(c);
  const runtime = await c.var.deps.getRuntime();
  const statusParam = c.req.query("status") ?? "pending";
  const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 10) || 10, 1), 50);
  const statuses = statusParam === "pending" ? [ExtensionCaptureStatus.Pending] : undefined;
  const items = await runtime.executors.listCaptures({
    executorConnectionId: executor.connectionId,
    statuses,
    limit,
  });
  return c.json({ items });
});

const submitCaptureResult = factory.createHandlers(
  zValidator("json", captureResultSchema, jsonValidator),
  async (c) => {
    const executor = await authenticateExecutor(c);
    const captureId = c.req.param("id");
    if (!captureId) throw new HttpError("缺少抓取任务 ID", 400);
    const body = c.req.valid("json");
    const runtime = await c.var.deps.getRuntime();
    const updated = await runtime.executors.completeCapture({
      id: captureId,
      executorConnectionId: executor.connectionId,
      status: body.status,
      result: body.result,
      error: body.error,
    });
    if (!updated) {
      throw new HttpError("抓取任务不存在", 404);
    }
    return c.json({ capture: updated });
  },
);

const listClipSources = factory.createHandlers(async (c) => {
  await authenticateExecutor(c);
  const runtime = await c.var.deps.getRuntime();
  const all = await runtime.workspace.list(WorkspaceKind.Source);
  const items: ExtensionClipSourceOption[] = all
    .filter((source) => source.enabled && source.kind === SourceKind.Webhook)
    .map((source) => ({ id: source.id, name: source.name, tags: source.tags }));
  return c.json({ items });
});

const clipPage = factory.createHandlers(
  zValidator("json", clipSchema, jsonValidator),
  async (c) => {
    await authenticateExecutor(c);
    const body = c.req.valid("json");
    const runtime = await c.var.deps.getRuntime();
    const now = new Date();

    if (body.target === "source" && !body.knowledgeBaseId) {
      let targetSource: Source | null = null;
      if (body.sourceId) {
        const candidate = await runtime.workspace.get(WorkspaceKind.Source, body.sourceId);
        if (!candidate || candidate.kind !== SourceKind.Webhook) {
          throw new HttpError("指定的剪藏数据源不存在", 404);
        }
        targetSource = candidate;
      } else {
        const allSources = await runtime.workspace.list(WorkspaceKind.Source);
        targetSource =
          allSources.find(
            (source) =>
              source.enabled &&
              source.kind === SourceKind.Webhook &&
              source.name === "浏览器剪藏信号源",
          ) ??
          allSources.find((source) => source.enabled && source.kind === SourceKind.Webhook) ??
          null;
      }

      if (!targetSource) {
        targetSource = createWorkspaceEntity({
          id: `source-clip-${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`,
          name: "浏览器剪藏信号源",
          enabled: true,
          kind: SourceKind.Webhook,
          tags: ["剪藏"],
          priorityWeight: 2,
          config: {
            ingestToken: `whk_${crypto.randomUUID().replaceAll("-", "")}`,
            description: "接收浏览器扩展一键剪藏的高价值文章，供定时任务优先消费。",
          },
          filters: { limit: 20 },
        }) as Source;
        await runtime.workspace.save(WorkspaceKind.Source, targetSource);
      }

      const [stored] = await runtime.sourceSignals.upsertMany([
        {
          sourceId: targetSource.id,
          sourceName: targetSource.name,
          url: body.url,
          title: body.title,
          snippet: body.content.slice(0, 400),
          content: body.content,
          author: body.author,
          publishedAt: body.publishedAt,
          origin: "clip",
          fetchedAt: now.toISOString(),
        },
      ]);
      const response: ExtensionClipResponse = {
        ok: true,
        target: "source",
        sourceId: targetSource.id,
        sourceName: targetSource.name,
        signalId: stored?.id,
      };
      return c.json(response, 201);
    }

    let targetKb: KnowledgeBase | null = null;
    if (body.knowledgeBaseId) {
      targetKb = await runtime.workspace.get(WorkspaceKind.KnowledgeBase, body.knowledgeBaseId);
      if (!targetKb) throw new HttpError("指定的知识库不存在", 404);
    } else {
      const allKbs = await runtime.workspace.list(WorkspaceKind.KnowledgeBase);
      targetKb =
        allKbs.find((kb) => kb.name === "浏览器剪藏") ?? allKbs.find((kb) => kb.enabled) ?? null;
    }

    const docId = `clip_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
    const headerLines = [
      `> 来源：${body.url}`,
      ...(body.author ? [`> 作者：${body.author}`] : []),
      ...(body.publishedAt ? [`> 发布时间：${body.publishedAt}`] : []),
      ...(body.siteName ? [`> 站点：${body.siteName}`] : []),
      ...(body.tags?.length ? [`> 标签：${body.tags.join(", ")}`] : []),
    ];
    const formattedContent = `${headerLines.join("\n")}\n\n${body.content}`;
    const newDoc = {
      id: docId,
      title: body.title,
      content: formattedContent,
      mediaType: "text/markdown",
    };

    if (targetKb) {
      const updated = reviseWorkspaceEntity(
        targetKb,
        {
          name: targetKb.name,
          enabled: targetKb.enabled,
          documents: [...targetKb.documents, newDoc],
        },
        now,
      );
      await runtime.workspace.save(WorkspaceKind.KnowledgeBase, updated);
      const response: ExtensionClipResponse = {
        ok: true,
        target: "knowledge-base",
        knowledgeBaseId: updated.id,
        knowledgeBaseName: updated.name,
        documentId: docId,
      };
      return c.json(response, 201);
    }

    const created = createWorkspaceEntity<
      Omit<KnowledgeBase, "revision" | "createdAt" | "updatedAt">
    >(
      {
        id: `kb_clips_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`,
        name: "浏览器剪藏",
        enabled: true,
        documents: [newDoc],
      },
      now,
    );
    await runtime.workspace.save(WorkspaceKind.KnowledgeBase, created);
    const response: ExtensionClipResponse = {
      ok: true,
      target: "knowledge-base",
      knowledgeBaseId: created.id,
      knowledgeBaseName: created.name,
      documentId: docId,
    };
    return c.json(response, 201);
  },
);

const exchangePairTicket = factory.createHandlers(
  zValidator("json", pairExchangeSchema, jsonValidator),
  async (c) => {
    const { ticket } = c.req.valid("json");
    const consumed = defaultPairingTicketStore.consume(ticket);
    if (!consumed) {
      throw new HttpError("配对码无效、已过期或已被使用，请在工作台重新点击一键配对", 401);
    }
    const response: ExtensionPairExchangeResponse = {
      ok: true,
      connectionId: consumed.connectionId,
      nodeName: consumed.nodeName,
      pairingToken: consumed.pairingToken,
      serverVersion: SERVER_VERSION,
    };
    return c.json(response);
  },
);

const autoBindAccounts = factory.createHandlers(
  zValidator("json", autoBindSchema, jsonValidator),
  async (c) => {
    await authenticateExecutor(c);
    const { slots } = c.req.valid("json");
    const runtime = await c.var.deps.getRuntime();
    const existingAccounts = await runtime.workspace.list(WorkspaceKind.ChannelAccount);
    const channelDefs = new Map(runtime.channels.definitions().map((def) => [def.id, def]));

    const created: ExtensionAutoBindResponse["created"] = [];
    let skipped = 0;

    for (const slot of slots) {
      const channelDef = channelDefs.get(slot.platform);
      if (!channelDef || !channelDef.connectorIds.includes(slot.platform)) {
        skipped += 1;
        continue;
      }
      const alreadyExists = existingAccounts.some((account) => {
        if (account.channel !== slot.platform) return false;
        const s = account.settings ?? {};
        return (
          s["targetAccountSlotId"] === slot.slotId ||
          (slot.platformUserId && s["targetPlatformUserId"] === slot.platformUserId)
        );
      });
      if (alreadyExists) {
        skipped += 1;
        continue;
      }

      const accountId = `account-${crypto.randomUUID()}`;
      const connectionId = `channel-${accountId}`;
      const displayName = slot.label?.trim() || `${channelDef.name} · ${slot.username}`;
      const settings = {
        draftOnly: true,
        defaultTags: "",
        targetAccountSlotId: slot.slotId,
        targetPlatformUserId: slot.platformUserId,
        targetUsername: slot.username,
      };
      const connection = await runtime.connectionManager.save({
        id: connectionId,
        connectorId: slot.platform,
        name: displayName,
        enabled: true,
        settings,
        credentials: {},
        metadata: { managedBy: "channel-account", accountId },
      });
      try {
        const channelAccount = createWorkspaceEntity({
          id: accountId,
          name: displayName,
          enabled: true,
          channel: slot.platform,
          connectionId,
          settings,
          connectorId: connection.connectorId,
          credentialState: connection.credentialState,
          publisher: {
            toolConnectionIds: [],
          },
        }) as ChannelAccount;
        await runtime.workspace.save(WorkspaceKind.ChannelAccount, channelAccount);
        existingAccounts.push(channelAccount);
        created.push({
          id: accountId,
          name: displayName,
          channel: slot.platform,
          slotId: slot.slotId,
        });
      } catch (error) {
        await runtime.connectionManager.remove(connectionId);
        throw error;
      }
    }

    const response: ExtensionAutoBindResponse = {
      ok: true,
      created,
      skipped,
    };
    return c.json(response, created.length > 0 ? 201 : 200);
  },
);

export const executorRoutes = new Hono<{ Variables: AppVariables }>()
  .use("/api/executors/*", extensionCors)
  .options("/api/executors/*", (c) => c.body(null, 204))
  .post("/api/executors/pair/exchange", ...exchangePairTicket)
  .post("/api/executors/auto-bind", ...autoBindAccounts)
  .post("/api/executors/ping", ...ping)
  .post("/api/executors/heartbeat", ...heartbeat)
  .get("/api/executors/deliveries", ...listDeliveries)
  .post("/api/executors/deliveries/:id/claim", ...claimDelivery)
  .get("/api/executors/deliveries/:id/assets/:assetId", ...getDeliveryAsset)
  .post("/api/executors/deliveries/:id/receipt", ...submitReceipt)
  .get("/api/executors/captures", ...listCaptures)
  .post("/api/executors/captures/:id/result", ...submitCaptureResult)
  .get("/api/executors/sources", ...listClipSources)
  .post("/api/executors/clips", ...clipPage);
