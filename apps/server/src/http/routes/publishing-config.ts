import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import {
  activateChannelTemplateSchema,
  ChannelId,
  channelTemplateQuerySchema,
  channelTemplateVersionParam,
  extractWritingStyleSchema,
  objectIdParam,
  PublicationLayoutMode,
  saveChannelAccountSchema,
  saveWritingStyleSchema,
  testChannelAccountSchema,
  WorkspaceKind,
  WritingStyleMode,
  type ChannelAccount,
  type JsonObject,
  type WritingStyle,
  type WritingStyleSelection,
} from "@trendpublish/contracts";
import { computeContentAssetChecksum } from "#article";
import { ChatCapability, type SaveConnectionInput } from "#connectors";
import { createWorkspaceEntity } from "#workspace";
import {
  WEIXIN_LAYOUT_TEMPLATE_KIND,
  extractWritingStyle,
  findBuiltInWritingStyle,
  listAllWritingStyles,
  parseLayoutSelection,
} from "#publishing";
import { inspectRelayCredential, readRelayCredential } from "../../relay/credential.ts";
import { resolveManagedRelayUrl } from "../../relay/oauth.ts";

function normalizeRelayUrl(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\/+$/, "").toLowerCase() : "";
}

function withManagedRelayToken(
  connectorId: string,
  settings: JsonObject,
  credentials: JsonObject | undefined,
): JsonObject | undefined {
  if (connectorId !== "weixin-relay") return credentials;
  const providedToken =
    typeof credentials?.relayToken === "string" ? credentials.relayToken.trim() : "";
  if (providedToken) return credentials;
  if (normalizeRelayUrl(settings.relayUrl) !== normalizeRelayUrl(resolveManagedRelayUrl())) {
    return credentials;
  }
  const stored = readRelayCredential();
  if (!stored || !inspectRelayCredential(stored).entitled) return credentials;
  return { ...credentials, relayToken: stored.token };
}
import { objectStorageUri } from "#storage";
import { factory, type AppVariables } from "../deps.ts";
import { HttpError, jsonValidator } from "../middleware/errors.ts";
import {
  paginate,
  parsePage,
  removeWorkspaceDocument,
  updateWorkspaceDocument,
} from "./helpers.ts";

const listAccounts = factory.createHandlers(async (c) => {
  const runtime = await c.var.deps.getRuntime();
  const { page, pageSize } = parsePage(c.req.queries());
  const channel = c.req.query("channel")?.trim();
  const accounts = (await runtime.workspace.list(WorkspaceKind.ChannelAccount)).filter(
    (account) => !channel || account.channel === channel,
  );
  const result = paginate(accounts, page, pageSize);
  return c.json({
    ...result,
    items: await Promise.all(result.items.map((account) => publicAccount(runtime, account))),
  });
});

const getAccount = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const account = await runtime.workspace.get(
      WorkspaceKind.ChannelAccount,
      c.req.valid("param").id,
    );
    if (!account) throw new HttpError("发布账号不存在", 404);
    return c.json({ channelAccount: await publicAccount(runtime, account) });
  },
);

const createAccount = factory.createHandlers(
  zValidator("json", saveChannelAccountSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const body = c.req.valid("json");
    validateChannelConnector(runtime, body.channel, body.connectorId);
    await validatePublisherTools(runtime, body.channel, body.publisher?.toolConnectionIds ?? []);
    await validateStoredLayouts(runtime, body.channel, body.publisher?.layouts ?? {});
    await validateStoredWritingStyles(runtime, body.publisher?.writingStyles ?? {});
    const id = `account-${crypto.randomUUID()}`;
    const connectionId = `channel-${id}`;
    const connection = await runtime.connectionManager.save({
      id: connectionId,
      connectorId: body.connectorId,
      name: body.name,
      enabled: body.enabled,
      settings: body.settings,
      credentials: withManagedRelayToken(body.connectorId, body.settings, body.credentials),
      clearCredentials: body.clearCredentials,
      metadata: managedMetadata(id),
    });
    try {
      const channelAccount = createWorkspaceEntity({
        id,
        name: body.name,
        enabled: body.enabled,
        channel: body.channel,
        connectionId,
        settings: body.settings,
        connectorId: connection.connectorId,
        credentialState: connection.credentialState,
        publisher: {
          toolConnectionIds: body.publisher?.toolConnectionIds ?? [],
          layouts: body.publisher?.layouts,
          writingStyles: body.publisher?.writingStyles,
        },
      }) as ChannelAccount;
      await runtime.workspace.save(WorkspaceKind.ChannelAccount, channelAccount);
      return c.json({ channelAccount }, 201);
    } catch (error) {
      await runtime.connectionManager.remove(connectionId);
      throw error;
    }
  },
);

const updateAccount = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  zValidator("json", saveChannelAccountSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const id = c.req.valid("param").id;
    const body = c.req.valid("json");
    const current = await runtime.workspace.get(WorkspaceKind.ChannelAccount, id);
    if (!current) throw new HttpError("发布账号不存在", 404);
    // Validate the workspace optimistic lock before mutating the managed connection/credentials.
    if (body.revision === undefined) {
      throw new HttpError("更新必须携带当前 revision 以启用乐观锁", 428);
    }
    if (body.revision !== current.revision) {
      throw new HttpError("对象已被其他操作更新，请刷新后重试", 409);
    }
    validateChannelConnector(runtime, body.channel, body.connectorId);
    await validatePublisherTools(runtime, body.channel, body.publisher?.toolConnectionIds ?? []);
    await validateStoredLayouts(runtime, body.channel, body.publisher?.layouts ?? {});
    await validateStoredWritingStyles(runtime, body.publisher?.writingStyles ?? {});
    const existingConnection = await runtime.connectionManager.get(current.connectionId);
    const switchingConnector = existingConnection?.connectorId !== body.connectorId;
    const connectionId = switchingConnector
      ? `channel-${id}-${crypto.randomUUID()}`
      : current.connectionId;
    const connection = await runtime.connectionManager.save({
      id: connectionId,
      revision: switchingConnector ? undefined : existingConnection?.revision,
      connectorId: body.connectorId,
      name: body.name,
      enabled: body.enabled,
      settings: body.settings,
      credentials: withManagedRelayToken(body.connectorId, body.settings, body.credentials),
      clearCredentials: body.clearCredentials,
      metadata: managedMetadata(id),
    });
    try {
      const channelAccount = await updateWorkspaceDocument(
        runtime.workspace,
        WorkspaceKind.ChannelAccount,
        id,
        {
          revision: body.revision,
          name: body.name,
          enabled: body.enabled,
          channel: body.channel,
          connectionId,
          settings: body.settings,
          connectorId: connection.connectorId,
          credentialState: connection.credentialState,
          publisher: {
            toolConnectionIds: body.publisher?.toolConnectionIds ?? [],
            layouts: body.publisher?.layouts,
            writingStyles: body.publisher?.writingStyles,
          },
        },
      );
      if (switchingConnector && existingConnection) {
        await runtime.connectionManager.remove(existingConnection.id);
      }
      return c.json({ channelAccount });
    } catch (error) {
      if (switchingConnector) await runtime.connectionManager.remove(connectionId);
      throw error;
    }
  },
);

const deleteAccount = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const id = c.req.valid("param").id;
    if (
      (await runtime.workspace.list(WorkspaceKind.ContentPlan)).some((plan) =>
        plan.publishing.destinations.some((destination) => destination.accountId === id),
      )
    ) {
      throw new HttpError("发布账号正在被内容方案使用", 409);
    }
    const account = await runtime.workspace.get(WorkspaceKind.ChannelAccount, id);
    if (!account) throw new HttpError("发布账号不存在", 404);
    await removeWorkspaceDocument(runtime.workspace, WorkspaceKind.ChannelAccount, id);
    const connection = await runtime.connectionManager.get(account.connectionId);
    if (connection?.metadata["managedBy"] === "channel-account") {
      await runtime.connectionManager.remove(account.connectionId);
    }
    return c.json({ success: true });
  },
);

const testAccount = factory.createHandlers(
  zValidator("json", testChannelAccountSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const { accountId, revision: _revision, ...body } = c.req.valid("json");
    validateChannelConnector(runtime, body.channel, body.connectorId);

    let connectionId = `channel-account-test-${crypto.randomUUID()}`;
    if (accountId) {
      const account = await runtime.workspace.get(WorkspaceKind.ChannelAccount, accountId);
      if (!account) throw new HttpError("发布账号不存在", 404);
      const connection = await runtime.connectionManager.get(account.connectionId);
      if (!connection) throw new HttpError("发布账号的受管连接不存在", 409);
      if (connection.connectorId === body.connectorId) connectionId = account.connectionId;
    }

    return c.json({
      test: await runtime.connectionManager.check({
        ...body,
        credentials: withManagedRelayToken(body.connectorId, body.settings, body.credentials),
        id: connectionId,
        enabled: true,
      } as SaveConnectionInput),
    });
  },
);

const listChannelTemplates = factory.createHandlers(
  zValidator("query", channelTemplateQuerySchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const query = c.req.valid("query");
    assertTemplateCapability(runtime, query.channel, query.publicationType);
    const templates = (await runtime.workspace.list(WorkspaceKind.ChannelTemplate)).filter(
      (template) =>
        template.channel === query.channel && template.publicationType === query.publicationType,
    );
    return c.json(paginate(templates, query.page, query.pageSize));
  },
);

const activateChannelTemplate = factory.createHandlers(
  zValidator("param", channelTemplateVersionParam, jsonValidator),
  zValidator("json", activateChannelTemplateSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const { id, versionId } = c.req.valid("param");
    const body = c.req.valid("json");
    const current = await runtime.workspace.get(WorkspaceKind.ChannelTemplate, id);
    if (!current) throw new HttpError("排版模板不存在", 404);
    if (!current.versions.some((version) => version.id === versionId)) {
      throw new HttpError("排版模板版本不存在", 404);
    }
    const template = await updateWorkspaceDocument(
      runtime.workspace,
      WorkspaceKind.ChannelTemplate,
      id,
      {
        revision: body.revision,
        name: current.name,
        description: current.description,
        enabled: current.enabled,
        channel: current.channel,
        publicationType: current.publicationType,
        templateKind: current.templateKind,
        activeVersionId: versionId,
        versions: current.versions,
      },
    );
    return c.json({ channelTemplate: template });
  },
);

const uploadChannelTemplateAsset = factory.createHandlers(async (c) => {
  const contentType = c.req.header("content-type") ?? "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    throw new HttpError("固定素材上传必须使用 multipart/form-data", 400);
  }
  const declaredLength = Number(c.req.header("content-length") ?? "");
  const maxMultipartBytes = WEIXIN_TEMPLATE_ASSET_MAX_BYTES + 1024 * 1024;
  if (Number.isFinite(declaredLength) && declaredLength > maxMultipartBytes) {
    throw new HttpError("固定素材图片不能超过 10MB", 413);
  }
  const runtime = await c.var.deps.getRuntime();
  let form: FormData;
  try {
    form = await c.req.raw.formData();
  } catch {
    throw new HttpError("固定素材上传表单解析失败", 400);
  }
  const file = form.get("file");
  const alt = formText(form.get("alt"));
  const channel = formText(form.get("channel"));
  const publicationType = formText(form.get("publicationType"));

  if (!(file instanceof File)) throw new HttpError("请选择要上传的图片", 400);
  if (!alt) throw new HttpError("固定素材替代文本不能为空", 400);
  if (alt.length > 500) throw new HttpError("固定素材替代文本不能超过 500 字符", 400);
  assertTemplateCapability(runtime, channel, publicationType);
  if (!file.size) throw new HttpError("固定素材图片不能为空", 400);
  if (file.size > WEIXIN_TEMPLATE_ASSET_MAX_BYTES) {
    throw new HttpError("固定素材图片不能超过 10MB", 413);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const image = identifyTemplateImage(bytes);
  if (!image) throw new HttpError("只支持 PNG、JPEG、GIF 或 WebP 图片", 400);
  const checksum = await computeContentAssetChecksum(bytes);
  const key = `template-assets/${checksum}.${image.extension}`;
  await runtime.objects.put({
    key,
    body: bytes,
    contentType: image.mimeType,
    metadata: { checksum, source: "channel-template-upload" },
  });

  return c.json(
    {
      asset: {
        id: `template-asset-${checksum.slice(0, 20)}`,
        uri: objectStorageUri(key),
        mimeType: image.mimeType,
        checksum,
        alt,
      },
    },
    201,
  );
});

const listWritingStyles = factory.createHandlers(async (c) => {
  const runtime = await c.var.deps.getRuntime();
  const { page, pageSize } = parsePage(c.req.queries());
  const channel = c.req.query("channel")?.trim();
  const custom = await runtime.workspace.list(WorkspaceKind.WritingStyle);
  const all = listAllWritingStyles(custom).filter(
    (style) => !channel || !style.channel || style.channel === channel,
  );
  return c.json(paginate(all, page, pageSize));
});

const createWritingStyle = factory.createHandlers(
  zValidator("json", saveWritingStyleSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const body = c.req.valid("json");
    const writingStyle = createWorkspaceEntity({
      id: `style-${crypto.randomUUID()}`,
      name: body.name,
      ...(body.description ? { description: body.description } : {}),
      enabled: body.enabled,
      ...(body.channel ? { channel: body.channel } : {}),
      rules: body.rules,
      ...(body.samples?.length ? { samples: body.samples } : {}),
    }) as WritingStyle;
    await runtime.workspace.save(WorkspaceKind.WritingStyle, writingStyle);
    return c.json({ writingStyle }, 201);
  },
);

const updateWritingStyle = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  zValidator("json", saveWritingStyleSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const id = c.req.valid("param").id;
    if (findBuiltInWritingStyle(id)) {
      throw new HttpError("内置写作风格预设不可修改，请复制新建自定义风格", 400);
    }
    const body = c.req.valid("json");
    const writingStyle = await updateWorkspaceDocument(
      runtime.workspace,
      WorkspaceKind.WritingStyle,
      id,
      {
        revision: body.revision,
        name: body.name,
        // Full-save payload: omitted/empty optional fields explicitly clear existing values.
        description: body.description?.trim() || undefined,
        enabled: body.enabled,
        channel: body.channel || undefined,
        rules: body.rules,
        samples: body.samples?.length ? body.samples : undefined,
      },
    );
    return c.json({ writingStyle });
  },
);

const extractStyle = factory.createHandlers(
  zValidator("json", extractWritingStyleSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const body = c.req.valid("json");
    const available = await runtime.connectionManager.listByCapability("chat");
    const connection = available[0];
    if (!connection) throw new HttpError("没有可用的生成模型连接，无法提炼文风", 400);
    const model = await runtime.connectors.get(connection.id, ChatCapability);
    const extracted = await extractWritingStyle({
      samples: body.samples,
      model,
      signal: c.req.raw.signal,
      traceId: c.var.requestId,
    });
    return c.json({ writingStyle: extracted });
  },
);

const deleteWritingStyle = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const id = c.req.valid("param").id;
    if (findBuiltInWritingStyle(id)) {
      throw new HttpError("内置写作风格预设不可删除", 400);
    }
    const [accounts, plans] = await Promise.all([
      runtime.workspace.list(WorkspaceKind.ChannelAccount),
      runtime.workspace.list(WorkspaceKind.ContentPlan),
    ]);
    if (
      accounts.some((account) =>
        Object.values(account.publisher?.writingStyles ?? {}).some(
          (selection) => selection.mode === WritingStyleMode.Style && selection.styleId === id,
        ),
      ) ||
      plans.some((plan) =>
        (plan.publishing?.destinations ?? []).some(
          (destination) =>
            destination.writingStyle?.mode === WritingStyleMode.Style &&
            destination.writingStyle.styleId === id,
        ),
      )
    ) {
      throw new HttpError("写作风格正在被发布账号或内容方案使用", 409);
    }
    await removeWorkspaceDocument(runtime.workspace, WorkspaceKind.WritingStyle, id);
    return c.json({ success: true });
  },
);

export const publishingConfigRoutes = new Hono<{ Variables: AppVariables }>()
  .get("/api/channel-accounts", ...listAccounts)
  .get("/api/channel-accounts/:id", ...getAccount)
  .post("/api/channel-accounts/test", ...testAccount)
  .post("/api/channel-accounts", ...createAccount)
  .patch("/api/channel-accounts/:id", ...updateAccount)
  .delete("/api/channel-accounts/:id", ...deleteAccount)
  .get("/api/channel-templates", ...listChannelTemplates)
  .post("/api/channel-template-assets", ...uploadChannelTemplateAsset)
  .post("/api/channel-templates/:id/versions/:versionId/activate", ...activateChannelTemplate)
  .get("/api/writing-styles", ...listWritingStyles)
  .post("/api/writing-styles/extract", ...extractStyle)
  .post("/api/writing-styles", ...createWritingStyle)
  .patch("/api/writing-styles/:id", ...updateWritingStyle)
  .delete("/api/writing-styles/:id", ...deleteWritingStyle);

const WEIXIN_TEMPLATE_ASSET_MAX_BYTES = 10 * 1024 * 1024;

function formText(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value.trim() : "";
}

function identifyTemplateImage(bytes: Uint8Array): { mimeType: string; extension: string } | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mimeType: "image/png", extension: "png" };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mimeType: "image/jpeg", extension: "jpg" };
  }
  if (bytes.length >= 6) {
    const signature = new TextDecoder().decode(bytes.subarray(0, 6));
    if (signature === "GIF87a" || signature === "GIF89a") {
      return { mimeType: "image/gif", extension: "gif" };
    }
  }
  if (
    bytes.length >= 12 &&
    new TextDecoder().decode(bytes.subarray(0, 4)) === "RIFF" &&
    new TextDecoder().decode(bytes.subarray(8, 12)) === "WEBP"
  ) {
    return { mimeType: "image/webp", extension: "webp" };
  }
  return null;
}

function validateChannelConnector(
  runtime: Awaited<ReturnType<AppVariables["deps"]["getRuntime"]>>,
  channel: string,
  connectorId: string,
): void {
  let definition;
  try {
    definition = runtime.channels.getDefinition(channel);
  } catch (error) {
    throw new HttpError(error instanceof Error ? error.message : String(error), 400);
  }
  if (!definition.connectorIds.includes(connectorId)) {
    throw new HttpError("所选接入方式不属于该发布渠道", 400);
  }
}

async function validatePublisherTools(
  runtime: Awaited<ReturnType<AppVariables["deps"]["getRuntime"]>>,
  channel: string,
  connectionIds: string[],
): Promise<void> {
  if (new Set(connectionIds).size !== connectionIds.length) {
    throw new HttpError("辅助连接不能重复添加", 400);
  }
  const profiles = runtime.channels
    .profileDefinitions()
    .filter((profile) => profile.channel === channel);
  const allowedCapabilities = new Set(
    profiles.flatMap((profile) => profile.publisherTools?.map((tool) => tool.capability) ?? []),
  );
  const requiredTools = profiles.flatMap(
    (profile) => profile.publisherTools?.filter((tool) => tool.required) ?? [],
  );
  if (connectionIds.length && !allowedCapabilities.size) {
    throw new HttpError("该渠道不支持配置辅助连接", 400);
  }
  const [connections, definitions] = await Promise.all([
    runtime.connectionManager.list(),
    Promise.resolve(runtime.connectionManager.definitions()),
  ]);
  const byId = new Map(connections.map((connection) => [connection.id, connection]));
  const definitionById = new Map(definitions.map((definition) => [definition.id, definition]));
  const selectedCapabilities = new Set<string>();
  for (const connectionId of connectionIds) {
    const connection = byId.get(connectionId);
    if (!connection || !connection.enabled) {
      throw new HttpError(`辅助连接不存在或已禁用：${connectionId}`, 400);
    }
    if (connection.metadata["managedBy"] === "channel-account") {
      throw new HttpError("辅助连接必须引用通用连接，不能引用发布账号受管连接", 400);
    }
    const capabilities = definitionById.get(connection.connectorId)?.capabilities ?? [];
    if (!capabilities.some((capability) => allowedCapabilities.has(capability))) {
      throw new HttpError(`连接 ${connection.name} 不支持该渠道的辅助能力`, 400);
    }
    for (const capability of capabilities) selectedCapabilities.add(capability);
  }
  const missingRequired = requiredTools.find((tool) => !selectedCapabilities.has(tool.capability));
  if (missingRequired) {
    throw new HttpError(`发布器必须配置${missingRequired.name}连接`, 400);
  }
}

async function validateStoredLayouts(
  runtime: Awaited<ReturnType<AppVariables["deps"]["getRuntime"]>>,
  channel: string,
  layouts: Record<string, unknown>,
): Promise<void> {
  for (const [publicationType, raw] of Object.entries(layouts)) {
    const profile = runtime.channels.getProfile(channel, publicationType).definition;
    if (!profile.layout) throw new HttpError(`发布类型 ${publicationType} 不支持排版策略`, 400);
    let layout;
    try {
      layout = parseLayoutSelection(raw);
    } catch (error) {
      throw new HttpError(error instanceof Error ? error.message : String(error), 400);
    }
    if (!layout || layout.mode !== PublicationLayoutMode.Template) continue;
    const template = await runtime.workspace.get(WorkspaceKind.ChannelTemplate, layout.templateId!);
    const versionValid = layout.templateVersionId
      ? template?.versions.some((version) => version.id === layout.templateVersionId)
      : Boolean(template?.versions.length);
    if (
      !template ||
      !template.enabled ||
      template.channel !== channel ||
      template.publicationType !== publicationType ||
      !versionValid
    ) {
      throw new HttpError("账号默认排版模板不存在、已停用或与发布类型不兼容", 400);
    }
  }
}

async function validateStoredWritingStyles(
  runtime: Awaited<ReturnType<AppVariables["deps"]["getRuntime"]>>,
  writingStyles: Record<string, WritingStyleSelection>,
): Promise<void> {
  for (const selection of Object.values(writingStyles)) {
    if (selection.mode !== WritingStyleMode.Style) continue;
    const styleId = selection.styleId;
    if (!styleId) throw new HttpError("账号默认写作风格缺少 styleId", 400);
    const style =
      findBuiltInWritingStyle(styleId) ??
      (await runtime.workspace.get(WorkspaceKind.WritingStyle, styleId));
    if (!style || !style.enabled) {
      throw new HttpError(`账号默认写作风格不存在或已停用：${styleId}`, 400);
    }
  }
}

async function publicAccount(
  runtime: Awaited<ReturnType<AppVariables["deps"]["getRuntime"]>>,
  account: ChannelAccount,
): Promise<ChannelAccount> {
  const connection = await runtime.connectionManager.get(account.connectionId);
  return {
    ...account,
    enabled: account.enabled !== false && Boolean(connection?.enabled),
    settings: connection?.settings ?? account.settings,
    connectorId: connection?.connectorId ?? account.connectorId,
    credentialState: connection?.credentialState ?? account.credentialState,
  };
}

function managedMetadata(accountId: string): JsonObject {
  return { managedBy: "channel-account", accountId };
}

function assertTemplateCapability(
  runtime: Awaited<ReturnType<AppVariables["deps"]["getRuntime"]>>,
  channel: string,
  publicationType: string,
): void {
  const profile = runtime.channels.getProfile(channel, publicationType).definition;
  if (!profile.layout || profile.layout.templateKind !== WEIXIN_LAYOUT_TEMPLATE_KIND) {
    throw new HttpError("该渠道发布类型不支持排版模板", 400);
  }
  if (channel !== ChannelId.WeixinOfficialAccount || publicationType !== "article") {
    throw new HttpError("第一版仅支持微信公众号图文模板", 400);
  }
}
