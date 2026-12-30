import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import {
  applySourcePackSchema,
  importOpmlSchema,
  ingestWebhookPayloadSchema,
  objectIdParam,
  probeSourceSchema,
  PublicationLayoutMode,
  RunKind,
  saveContentPlanSchema,
  saveIdentitySchema,
  saveKnowledgeBaseSchema,
  saveSourceSchema,
  SourceKind,
  WorkspaceKind,
  WritingStyleMode,
  type ConsumedSourceItem,
  type RunRecord,
  type Source,
} from "@trendpublish/contracts";
import { findSourcePack, parseOpmlFeeds, SOURCE_PACKS } from "#article/application";
import { findBuiltInWritingStyle, parseLayoutSelection } from "#publishing";
import {
  createWorkspaceEntity,
  type ContentIdentity,
  type ContentPlan,
  type KnowledgeBase,
} from "#workspace";
import { factory, type AppVariables } from "../deps.ts";
import { safeEqual } from "../middleware/auth.ts";
import { HttpError, jsonValidator } from "../middleware/errors.ts";
import {
  paginate,
  parsePage,
  removeWorkspaceDocument,
  updateWorkspaceDocument,
  withoutRevision,
} from "./helpers.ts";

const listIdentities = factory.createHandlers(async (c) => {
  const { page, pageSize } = parsePage(c.req.queries());
  const all = await (await c.var.deps.getRuntime()).workspace.list(WorkspaceKind.Identity);
  return c.json(paginate(all, page, pageSize));
});

const createIdentity = factory.createHandlers(
  zValidator("json", saveIdentitySchema, jsonValidator),
  async (c) => {
    const body = c.req.valid("json");
    const identity = createWorkspaceEntity({
      id: `identity-${crypto.randomUUID()}`,
      ...withoutRevision(body),
    }) as ContentIdentity;
    await (await c.var.deps.getRuntime()).workspace.save(WorkspaceKind.Identity, identity);
    return c.json({ identity }, 201);
  },
);

const updateIdentity = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  zValidator("json", saveIdentitySchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const identity = await updateWorkspaceDocument(
      runtime.workspace,
      WorkspaceKind.Identity,
      c.req.valid("param").id,
      c.req.valid("json"),
    );
    return c.json({ identity });
  },
);

const deleteIdentity = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const id = c.req.valid("param").id;
    const plans = await runtime.workspace.list(WorkspaceKind.ContentPlan);
    if (plans.some((plan) => plan.identityId === id)) {
      throw new HttpError("内容身份正在被内容方案使用", 409);
    }
    await removeWorkspaceDocument(runtime.workspace, WorkspaceKind.Identity, id);
    return c.json({ success: true });
  },
);

const listKnowledgeBases = factory.createHandlers(async (c) => {
  const { page, pageSize } = parsePage(c.req.queries());
  const all = await (await c.var.deps.getRuntime()).workspace.list(WorkspaceKind.KnowledgeBase);
  return c.json(paginate(all, page, pageSize));
});

const createKnowledgeBase = factory.createHandlers(
  zValidator("json", saveKnowledgeBaseSchema, jsonValidator),
  async (c) => {
    const body = c.req.valid("json");
    const knowledgeBase = createWorkspaceEntity({
      id: `knowledge-${crypto.randomUUID()}`,
      ...withoutRevision(body),
      documents: body.documents.map((document) => ({
        ...document,
        id: document.id ?? `document-${crypto.randomUUID()}`,
      })),
    }) as KnowledgeBase;
    await (
      await c.var.deps.getRuntime()
    ).workspace.save(WorkspaceKind.KnowledgeBase, knowledgeBase);
    return c.json({ knowledgeBase }, 201);
  },
);

const updateKnowledgeBase = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  zValidator("json", saveKnowledgeBaseSchema, jsonValidator),
  async (c) => {
    const body = c.req.valid("json");
    const knowledgeBase = await updateWorkspaceDocument(
      (await c.var.deps.getRuntime()).workspace,
      WorkspaceKind.KnowledgeBase,
      c.req.valid("param").id,
      {
        ...body,
        documents: body.documents.map((document) => ({
          ...document,
          id: document.id ?? `document-${crypto.randomUUID()}`,
        })),
      },
    );
    return c.json({ knowledgeBase });
  },
);

const deleteKnowledgeBase = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const id = c.req.valid("param").id;
    if (
      (await runtime.workspace.list(WorkspaceKind.ContentPlan)).some((plan) =>
        (plan.knowledgeBaseIds ?? []).includes(id),
      )
    ) {
      throw new HttpError("知识库正在被内容方案使用", 409);
    }
    await removeWorkspaceDocument(runtime.workspace, WorkspaceKind.KnowledgeBase, id);
    return c.json({ success: true });
  },
);

const listSources = factory.createHandlers(async (c) => {
  const { page, pageSize } = parsePage(c.req.queries());
  const tag = c.req.query("tag")?.trim().toLowerCase();
  const kind = c.req.query("kind")?.trim();
  const q = c.req.query("q")?.trim().toLowerCase();
  const all = await (await c.var.deps.getRuntime()).workspace.list(WorkspaceKind.Source);
  const allTags = [...new Set(all.flatMap((source) => source.tags))].sort((a, b) =>
    a.localeCompare(b),
  );
  const filtered = all.filter((source) => {
    if (tag && !source.tags.some((t) => t.toLowerCase() === tag)) return false;
    if (kind && kind !== "all" && source.kind !== kind) return false;
    if (q) {
      const hay =
        `${source.name} ${source.tags.join(" ")} ${JSON.stringify(source.config)}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  return c.json({
    ...paginate(filtered, page, pageSize),
    allTags,
    packs: SOURCE_PACKS,
  });
});

const createSource = factory.createHandlers(
  zValidator("json", saveSourceSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const body = c.req.valid("json");
    const prepared = prepareSourceInput(body);
    const source = createWorkspaceEntity({
      id: `source-${crypto.randomUUID()}`,
      ...prepared,
    }) as Source;
    await runtime.workspace.save(WorkspaceKind.Source, source);
    return c.json({ source }, 201);
  },
);

const updateSource = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  zValidator("json", saveSourceSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const id = c.req.valid("param").id;
    const existing = await runtime.workspace.get(WorkspaceKind.Source, id);
    const body = c.req.valid("json");
    const prepared = prepareSourceInput(body, existing);
    const source = await updateWorkspaceDocument(runtime.workspace, WorkspaceKind.Source, id, {
      revision: body.revision,
      ...prepared,
      ...(existing?.health ? { health: existing.health } : {}),
    } as Parameters<typeof updateWorkspaceDocument>[3]);
    return c.json({ source });
  },
);

const deleteSource = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const id = c.req.valid("param").id;
    if (
      (await runtime.workspace.list(WorkspaceKind.ContentPlan)).some((plan) =>
        (plan.sourceIds ?? []).includes(id),
      )
    ) {
      throw new HttpError("数据源正在被内容方案直接引用，请先在方案中解绑", 409);
    }
    await removeWorkspaceDocument(runtime.workspace, WorkspaceKind.Source, id);
    return c.json({ success: true });
  },
);

const probeSource = factory.createHandlers(
  zValidator("json", probeSourceSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const { input } = c.req.valid("json");
    const result = await runtime.sourceGatherer.probeSource(input, c.req.raw.signal);
    return c.json({ probe: result });
  },
);

const previewDraftSource = factory.createHandlers(
  zValidator("json", saveSourceSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const body = c.req.valid("json");
    const preview = await runtime.sourceGatherer.previewSource(body, c.req.raw.signal);
    return c.json({ preview });
  },
);

const previewSavedSource = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const source = await runtime.workspace.get(WorkspaceKind.Source, c.req.valid("param").id);
    if (!source) throw new HttpError("数据源不存在", 404);
    const preview = await runtime.sourceGatherer.previewSource(source, c.req.raw.signal);
    return c.json({ preview });
  },
);

const listSourceSignals = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const id = c.req.valid("param").id;
    const source = await runtime.workspace.get(WorkspaceKind.Source, id);
    if (!source) throw new HttpError("数据源不存在", 404);
    const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 30) || 30, 1), 200);
    const items = await runtime.sourceSignals.listBySource(id, { limit });
    return c.json({ items });
  },
);

const listConsumedSources = factory.createHandlers(async (c) => {
  const runtime = await c.var.deps.getRuntime();
  const q = c.req.query("q")?.trim().toLowerCase();
  const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 100) || 100, 1), 300);
  const rows = runtime.consumedSources.listAllRecent
    ? await runtime.consumedSources.listAllRecent(limit)
    : [];
  const filtered: ConsumedSourceItem[] = rows
    .filter((row) => {
      if (!q) return true;
      return `${row.title ?? ""} ${row.canonicalUrl} ${row.scopeId}`.toLowerCase().includes(q);
    })
    .map((row) => ({
      id: row.id,
      scopeKind: row.scopeKind,
      scopeId: row.scopeId,
      canonicalUrl: row.canonicalUrl,
      ...(row.title ? { title: row.title } : {}),
      jobId: row.jobId,
      packageId: row.packageId,
      consumedAt: row.consumedAt,
    }));
  return c.json({ items: filtered, total: filtered.length });
});

const removeConsumedSource = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const id = c.req.valid("param").id;
    const removed = runtime.consumedSources.removeById
      ? await runtime.consumedSources.removeById(id)
      : false;
    if (!removed) throw new HttpError("去重记录不存在", 404);
    return c.json({ success: true });
  },
);

const clearConsumedSources = factory.createHandlers(async (c) => {
  const runtime = await c.var.deps.getRuntime();
  const removed = runtime.consumedSources.clearAll ? await runtime.consumedSources.clearAll() : 0;
  return c.json({ success: true, removed });
});

const listSourcePacks = factory.createHandlers(async (c) => {
  return c.json({ packs: SOURCE_PACKS });
});

const applySourcePack = factory.createHandlers(
  zValidator("json", applySourcePackSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const { packId } = c.req.valid("json");
    const pack = findSourcePack(packId);
    if (!pack) throw new HttpError(`行业来源包不存在：${packId}`, 404);
    const existing = await runtime.workspace.list(WorkspaceKind.Source);
    const existingNames = new Set(existing.map((item) => item.name.trim().toLowerCase()));
    const created: Source[] = [];
    let skipped = 0;
    for (const draft of pack.sources) {
      if (existingNames.has(draft.name.trim().toLowerCase())) {
        skipped += 1;
        continue;
      }
      const prepared = prepareSourceInput(draft);
      const source = createWorkspaceEntity({
        id: `source-${crypto.randomUUID()}`,
        ...prepared,
      }) as Source;
      await runtime.workspace.save(WorkspaceKind.Source, source);
      created.push(source);
      existingNames.add(source.name.trim().toLowerCase());
    }
    return c.json({ created, skipped, packName: pack.name }, 201);
  },
);

const importOpml = factory.createHandlers(
  zValidator("json", importOpmlSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const { opml, tags } = c.req.valid("json");
    const parsed = parseOpmlFeeds(opml, tags);
    if (!parsed.length) {
      throw new HttpError("未在 OPML 中解析到任何有效的 RSS 订阅链接", 400);
    }
    const existing = await runtime.workspace.list(WorkspaceKind.Source);
    const existingRssUrls = new Set(
      existing
        .filter((item): item is Extract<Source, { kind: "rss" }> => item.kind === SourceKind.Rss)
        .map((item) => item.config.url.trim().toLowerCase()),
    );
    const created: Source[] = [];
    let skipped = 0;
    for (const draft of parsed) {
      const url = draft.kind === SourceKind.Rss ? draft.config.url.trim().toLowerCase() : "";
      if (url && existingRssUrls.has(url)) {
        skipped += 1;
        continue;
      }
      const source = createWorkspaceEntity({
        id: `source-${crypto.randomUUID()}`,
        ...prepareSourceInput(draft),
      }) as Source;
      await runtime.workspace.save(WorkspaceKind.Source, source);
      created.push(source);
      if (url) existingRssUrls.add(url);
    }
    return c.json({ created, skipped, totalParsed: parsed.length }, 201);
  },
);

const ingestWebhookSignal = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  zValidator("json", ingestWebhookPayloadSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const id = c.req.valid("param").id;
    const source = await runtime.workspace.get(WorkspaceKind.Source, id);
    if (!source || source.kind !== SourceKind.Webhook) {
      throw new HttpError("Webhook 数据源不存在", 404);
    }
    if (!source.enabled) {
      throw new HttpError("Webhook 数据源已停用", 403);
    }
    const provided =
      c.req.header("X-Source-Token")?.trim() ||
      (c.req.header("Authorization")?.startsWith("Bearer ")
        ? c.req.header("Authorization")!.slice("Bearer ".length).trim()
        : "");
    if (!provided) {
      throw new HttpError("缺少 Webhook 认证令牌（X-Source-Token 或 Authorization: Bearer）", 401);
    }
    const apiKey = await c.var.deps.getApiKey();
    const tokenOk =
      (source.config.ingestToken && safeEqual(provided, source.config.ingestToken)) ||
      safeEqual(provided, apiKey);
    if (!tokenOk) {
      throw new HttpError("Webhook 认证令牌无效", 401);
    }

    const payload = c.req.valid("json");
    const rawItems = "items" in payload ? payload.items : [payload];
    const nowIso = new Date().toISOString();
    const stored = await runtime.sourceSignals.upsertMany(
      rawItems.map((item) => ({
        sourceId: source.id,
        sourceName: source.name,
        url: item.url,
        title: item.title,
        snippet: item.snippet,
        content: item.content,
        author: item.author,
        publishedAt: item.publishedAt,
        score: item.score,
        mediaType: item.mediaType,
        origin: "webhook",
        fetchedAt: nowIso,
      })),
    );
    return c.json({ ok: true, ingested: stored.length, signals: stored }, 201);
  },
);

const listContentPlans = factory.createHandlers(async (c) => {
  const { page, pageSize } = parsePage(c.req.queries());
  const all = await (await c.var.deps.getRuntime()).workspace.list(WorkspaceKind.ContentPlan);
  return c.json(paginate(all, page, pageSize));
});

const listContentPackages = factory.createHandlers(async (c) => {
  const { page, pageSize } = parsePage(c.req.queries());
  const all = await (await c.var.deps.getRuntime()).workspace.list(WorkspaceKind.ContentPackage);
  return c.json(paginate(all, page, pageSize));
});

const getContentPackageRunContext = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const packageId = c.req.valid("param").id;
    const contentPackage = await runtime.workspace.get(WorkspaceKind.ContentPackage, packageId);
    if (!contentPackage) throw new HttpError("内容包不存在", 404);

    const originJob = await runtime.jobs.get(contentPackage.jobId);
    const allRuns = await runtime.runs.store.listRuns({}, 50_000);
    const generationRun = resolveGenerationRun(allRuns, packageId, originJob?.runId);
    const publicationRuns = allRuns
      .filter(
        (run) =>
          run.kind === RunKind.Publication &&
          (run.packageId === packageId ||
            (generationRun ? run.originRunId === generationRun.id : false)),
      )
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));

    return c.json({ contentPackage, generationRun, publicationRuns });
  },
);

const createContentPlan = factory.createHandlers(
  zValidator("json", saveContentPlanSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const body = c.req.valid("json");
    await validateContentPlan(runtime, body);
    const contentPlan = createWorkspaceEntity({
      id: `plan-${crypto.randomUUID()}`,
      ...withoutRevision(body),
    }) as ContentPlan;
    await runtime.workspace.save(WorkspaceKind.ContentPlan, contentPlan);
    return c.json({ contentPlan }, 201);
  },
);

const updateContentPlan = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  zValidator("json", saveContentPlanSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const body = c.req.valid("json");
    await validateContentPlan(runtime, body);
    const contentPlan = await updateWorkspaceDocument(
      runtime.workspace,
      WorkspaceKind.ContentPlan,
      c.req.valid("param").id,
      body,
    );
    return c.json({ contentPlan });
  },
);

const deleteContentPlan = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const id = c.req.valid("param").id;
    if (
      (await runtime.workspace.list(WorkspaceKind.Automation)).some(
        (item) => item.contentPlanId === id,
      )
    ) {
      throw new HttpError("内容方案正在被自动化任务使用", 409);
    }
    await removeWorkspaceDocument(runtime.workspace, WorkspaceKind.ContentPlan, id);
    return c.json({ success: true });
  },
);

export const contentConfigRoutes = new Hono<{ Variables: AppVariables }>()
  .get("/api/identities", ...listIdentities)
  .post("/api/identities", ...createIdentity)
  .patch("/api/identities/:id", ...updateIdentity)
  .delete("/api/identities/:id", ...deleteIdentity)
  .get("/api/knowledge-bases", ...listKnowledgeBases)
  .post("/api/knowledge-bases", ...createKnowledgeBase)
  .patch("/api/knowledge-bases/:id", ...updateKnowledgeBase)
  .delete("/api/knowledge-bases/:id", ...deleteKnowledgeBase)
  .get("/api/sources", ...listSources)
  .post("/api/sources", ...createSource)
  .post("/api/sources/probe", ...probeSource)
  .post("/api/sources/preview", ...previewDraftSource)
  .get("/api/sources/packs", ...listSourcePacks)
  .post("/api/sources/packs/apply", ...applySourcePack)
  .post("/api/sources/import-opml", ...importOpml)
  .get("/api/sources/consumed", ...listConsumedSources)
  .delete("/api/sources/consumed", ...clearConsumedSources)
  .delete("/api/sources/consumed/:id", ...removeConsumedSource)
  .patch("/api/sources/:id", ...updateSource)
  .delete("/api/sources/:id", ...deleteSource)
  .post("/api/sources/:id/preview", ...previewSavedSource)
  .get("/api/sources/:id/signals", ...listSourceSignals)
  .post("/api/webhooks/sources/:id", ...ingestWebhookSignal)
  .get("/api/content-plans", ...listContentPlans)
  .post("/api/content-plans", ...createContentPlan)
  .patch("/api/content-plans/:id", ...updateContentPlan)
  .delete("/api/content-plans/:id", ...deleteContentPlan)
  .get("/api/content-packages", ...listContentPackages)
  .get("/api/content-packages/:id/run-context", ...getContentPackageRunContext);

function resolveGenerationRun(
  runs: RunRecord[],
  packageId: string,
  originRunId?: string,
): RunRecord | undefined {
  const origin = originRunId ? runs.find((run) => run.id === originRunId) : undefined;
  if (origin?.kind === RunKind.Content) return origin;
  return runs.find((run) => run.kind === RunKind.Content && run.packageId === packageId);
}

async function validateContentPlan(
  runtime: Awaited<ReturnType<AppVariables["deps"]["getRuntime"]>>,
  body: any,
) {
  const identity = await runtime.workspace.get(WorkspaceKind.Identity, body.identityId);
  if (!identity) throw new HttpError("内容方案绑定的内容身份不存在", 400);
  for (const sourceId of body.sourceIds ?? []) {
    const source = await runtime.workspace.get(WorkspaceKind.Source, sourceId);
    if (!source) {
      throw new HttpError(`内容方案绑定的数据源不存在：${sourceId}`, 400);
    }
  }
  for (const knowledgeBaseId of body.knowledgeBaseIds ?? []) {
    if (!(await runtime.workspace.get(WorkspaceKind.KnowledgeBase, knowledgeBaseId))) {
      throw new HttpError(`内容方案绑定的知识库不存在：${knowledgeBaseId}`, 400);
    }
  }
  for (const destination of body.publishing?.destinations ?? []) {
    const account = await runtime.workspace.get(
      WorkspaceKind.ChannelAccount,
      destination.accountId,
    );
    if (!account)
      throw new HttpError(`内容方案绑定的发布账号不存在：${destination.accountId}`, 400);
    if (account.enabled === false) throw new HttpError(`发布账号 ${account.name} 已停用`, 400);
    try {
      runtime.channels.getProfile(account.channel, destination.publicationType);
      runtime.channels.getAdapter(account.channel, destination.publicationType);
    } catch (error) {
      throw new HttpError(error instanceof Error ? error.message : String(error), 400);
    }
    let layout;
    try {
      layout = destination.layout ?? parseLayoutSelection(destination.options?.layout);
    } catch (error) {
      throw new HttpError(error instanceof Error ? error.message : String(error), 400);
    }
    if (layout && layout.mode === PublicationLayoutMode.Template) {
      const template = await runtime.workspace.get(
        WorkspaceKind.ChannelTemplate,
        layout.templateId!,
      );
      const versionValid = layout.templateVersionId
        ? template?.versions.some((version) => version.id === layout.templateVersionId)
        : Boolean(template?.versions.length);
      if (
        !template ||
        !template.enabled ||
        template.channel !== account.channel ||
        template.publicationType !== destination.publicationType ||
        !versionValid
      ) {
        throw new HttpError("内容方案引用的排版模板不存在、已停用或与发布类型不兼容", 400);
      }
    }
    if (destination.writingStyle?.mode === WritingStyleMode.Style) {
      const styleId = destination.writingStyle.styleId;
      const style = styleId
        ? (findBuiltInWritingStyle(styleId) ??
          (await runtime.workspace.get(WorkspaceKind.WritingStyle, styleId)))
        : null;
      if (!style || !style.enabled) {
        throw new HttpError(`内容方案引用的写作风格不存在或已停用：${styleId ?? ""}`, 400);
      }
    }
  }
  const connections = new Map(
    (await runtime.connectionManager.list()).map((item) => [item.id, item]),
  );
  const definitions = new Map(
    runtime.connectionManager.definitions().map((item) => [item.id, item]),
  );
  for (const [capability, connectionId] of Object.entries(
    body.connections as Record<string, string>,
  )) {
    const connection = connections.get(connectionId);
    if (!connection || !connection.enabled) {
      throw new HttpError(`连接不存在或已禁用：${connectionId}`, 400);
    }
    if (!definitions.get(connection.connectorId)?.capabilities.includes(capability)) {
      throw new HttpError(`连接 ${connection.name} 不支持 ${capability} 能力`, 400);
    }
  }
  const modelConnectionId = body.agent?.modelConnectionId ?? body.connections.chat;
  if (!modelConnectionId) throw new HttpError("内容方案必须绑定生成模型连接", 400);
  const modelConnection = connections.get(modelConnectionId);
  if (!modelConnection?.enabled) throw new HttpError("生成模型连接不存在或已禁用", 400);
  const modelCapabilities = definitions.get(modelConnection.connectorId)?.capabilities ?? [];
  if (!modelCapabilities.includes("chat")) {
    throw new HttpError(`连接 ${modelConnection.name} 不支持 chat 能力`, 400);
  }
  if (modelConnection.settings.nativeToolCalling === false) {
    throw new HttpError("该模型连接未启用原生 Tool Calling，不能用于内容 Agent", 400);
  }
  if (body.agent && !modelCapabilities.includes("tool-calling")) {
    throw new HttpError(`连接 ${modelConnection.name} 不支持原生 Tool Calling`, 400);
  }
  if (body.agent) {
    for (const connectionId of body.agent.toolConnectionIds ?? []) {
      const connection = connections.get(connectionId);
      if (!connection?.enabled) throw new HttpError(`工具连接不存在或已禁用：${connectionId}`, 400);
      const capabilities = definitions.get(connection.connectorId)?.capabilities ?? [];
      if (
        !capabilities.some((capability) =>
          [
            "source-search",
            "source-fetch",
            "source-feed",
            "browser-extension",
            "audio-transcribe",
            "image",
          ].includes(capability),
        )
      ) {
        throw new HttpError(`连接 ${connection.name} 没有可供内容 Agent 使用的工具能力`, 400);
      }
    }
  }
}

function prepareSourceInput(
  body: Record<string, any>,
  existing?: Source | null,
): Omit<Source, "id" | "revision" | "createdAt" | "updatedAt"> {
  const clean = withoutRevision(body) as Record<string, any>;
  const tags = [
    ...new Set(
      (Array.isArray(clean.tags) ? clean.tags : [])
        .map((t: unknown) => (typeof t === "string" ? t.trim() : ""))
        .filter(Boolean),
    ),
  ];
  const config = structuredClone(clean.config ?? {});
  if (clean.kind === SourceKind.Webhook) {
    const existingToken =
      existing?.kind === SourceKind.Webhook ? existing.config.ingestToken : undefined;
    if (!config.ingestToken) {
      config.ingestToken = existingToken ?? `whk_${crypto.randomUUID().replaceAll("-", "")}`;
    }
  }
  return {
    name: String(clean.name ?? "").trim(),
    enabled: clean.enabled !== false,
    kind: clean.kind,
    tags,
    priorityWeight:
      typeof clean.priorityWeight === "number" && Number.isFinite(clean.priorityWeight)
        ? clean.priorityWeight
        : 1,
    config,
    ...(clean.filters ? { filters: clean.filters } : {}),
  } as Omit<Source, "id" | "revision" | "createdAt" | "updatedAt">;
}
