import { Hono, type Context } from "hono";
import {
  generateArticleSchema,
  publishContentSchema,
  WorkspaceKind,
  type JsonObject,
  type JsonValue,
  type RunStatus,
  type RunKind,
} from "@trendpublish/contracts";
import type { ZodType } from "zod";
import { SERVER_VERSION } from "../../shared/utils/server-version.ts";
import { redactSensitiveText } from "#shared/utilities";
import { buildRunDiagnostics } from "../../ops/run-diagnostics.ts";
import type { ApplicationRuntime } from "../../application/runtime.ts";
import { type AppVariables, factory } from "../deps.ts";
import { startArticleForPlan, startPublicationForPackage } from "../../application/actions.ts";

const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;
const DEFAULT_PROTOCOL_VERSION = "2025-06-18";
const MAX_LIST_LIMIT = 100;

interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: JsonObject;
}

interface McpTool extends McpToolDefinition {
  execute(runtime: ApplicationRuntime, args: JsonObject): Promise<JsonValue>;
}

const tools: McpTool[] = [
  {
    name: "list_content_plans",
    description: "列出内容方案（内容策略、绑定身份、数据源、模型连接摘要与默认发布目的地）。",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
    async execute(runtime) {
      const plans = await runtime.workspace.list(WorkspaceKind.ContentPlan);
      return plans.map((plan) => ({
        id: plan.id,
        name: plan.name,
        enabled: plan.enabled,
        identityId: plan.identityId,
        strategyId: plan.agent?.strategyId,
        modelConnectionId: plan.agent?.modelConnectionId,
        destinations: plan.publishing.destinations,
        updatedAt: plan.updatedAt,
      })) as unknown as JsonValue;
    },
  },
  {
    name: "list_content_packages",
    description:
      "列出最近生成的成品内容包摘要（按创建时间倒序），可用 packageId 调用 publish_content。",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        limit: { type: "integer", minimum: 1, maximum: MAX_LIST_LIMIT, default: 20 },
      },
    },
    async execute(runtime, args) {
      const limit = readLimit(args.limit);
      const all = await runtime.workspace.list(WorkspaceKind.ContentPackage);
      const sorted = [...all].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
      return sorted.slice(0, limit).map((stored) => ({
        packageId: stored.id,
        title: stored.contentPackage.document.title,
        digest: stored.contentPackage.document.digest,
        checksum: stored.contentPackage.checksum,
        planId: stored.planId,
        createdAt: stored.createdAt,
      })) as unknown as JsonValue;
    },
  },
  {
    name: "get_content_package",
    description: "读取指定内容包的完整文档、标题、摘要、证据、资源与质量告警。",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["packageId"],
      properties: { packageId: { type: "string", minLength: 1 } },
    },
    async execute(runtime, args) {
      const packageId = requireString(args.packageId, "packageId");
      const stored = await runtime.workspace.get(WorkspaceKind.ContentPackage, packageId);
      if (!stored) throw new Error(`内容包不存在：${packageId}`);
      return stored as unknown as JsonValue;
    },
  },
  {
    name: "list_runs",
    description: "列出最近的运行记录，可按状态、类型或内容方案过滤。",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        limit: { type: "integer", minimum: 1, maximum: MAX_LIST_LIMIT, default: 20 },
        status: {
          type: "string",
          enum: [
            "queued",
            "running",
            "succeeded",
            "partial",
            "failed",
            "needs_attention",
            "cancelled",
          ],
        },
        kind: { type: "string", enum: ["content", "publication"] },
        planId: { type: "string", minLength: 1 },
      },
    },
    async execute(runtime, args) {
      const limit = readLimit(args.limit);
      const filter = {
        ...(typeof args.planId === "string" ? { planId: args.planId } : {}),
        ...(typeof args.kind === "string" ? { kind: args.kind as RunKind } : {}),
        ...(typeof args.status === "string" ? { status: args.status as RunStatus } : {}),
      };
      const runs = await runtime.runs.store.listRuns(filter, limit);
      return runs as unknown as JsonValue;
    },
  },
  {
    name: "get_run",
    description: "查看一次运行的详情、各发布目的地会话以及（默认包含的）活动时间线。",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["runId"],
      properties: {
        runId: { type: "string", minLength: 1 },
        includeActivities: { type: "boolean", default: true },
      },
    },
    async execute(runtime, args) {
      const runId = requireString(args.runId, "runId");
      const detail = await runtime.runs.getDetail(runId);
      if (!detail) throw new Error(`运行不存在：${runId}`);
      const includeActivities = args.includeActivities !== false;
      const activities = includeActivities
        ? await runtime.runs.store.listActivities(runId)
        : undefined;
      return { ...detail, ...(activities ? { activities } : {}) } as unknown as JsonValue;
    },
  },
  {
    name: "list_channel_accounts",
    description: "列出可发布的渠道账号及其支持的发布类型（不包含任何凭证）。",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
    async execute(runtime) {
      const accounts = await runtime.workspace.list(WorkspaceKind.ChannelAccount);
      const profiles = runtime.channels.profileDefinitions();
      return accounts.map((account) => ({
        accountId: account.id,
        name: account.name,
        enabled: account.enabled !== false,
        channel: account.channel,
        publicationTypes: profiles
          .filter((profile) => profile.channel === account.channel)
          .map((profile) => profile.type),
        defaultWritingStyles: Object.keys(account.publisher?.writingStyles ?? {}),
        defaultLayouts: Object.keys(account.publisher?.layouts ?? {}),
      })) as unknown as JsonValue;
    },
  },
  {
    name: "generate_article",
    description:
      "按内容方案启动一次内容生成运行（异步，返回 runId 与 jobId，可用 get_run 跟踪）。会消耗模型与搜索额度。",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["planId"],
      properties: {
        planId: { type: "string", minLength: 1 },
        requestedTopic: { type: "string", minLength: 1, maxLength: 500 },
      },
    },
    async execute(runtime, args) {
      const input = parseArgs("generate_article", generateArticleSchema, args);
      const started = await startArticleForPlan(runtime, input);
      return started as unknown as JsonValue;
    },
  },
  {
    name: "publish_content",
    description:
      "把已冻结的内容包发布到指定渠道账号（异步，返回 runId 与 jobId）。注意：微信公众号只创建草稿，其他渠道可能直接对外发布，调用前请确认用户意图。",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["packageId", "destinations"],
      properties: {
        packageId: { type: "string", minLength: 1 },
        destinations: {
          type: "array",
          minItems: 1,
          maxItems: 50,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["accountId", "publicationType"],
            properties: {
              accountId: { type: "string", minLength: 1 },
              publicationType: { type: "string", minLength: 1 },
              layout: { type: "object" },
              writingStyle: { type: "object" },
              options: { type: "object" },
            },
          },
        },
      },
    },
    async execute(runtime, args) {
      const input = parseArgs("publish_content", publishContentSchema, args);
      const started = await startPublicationForPackage(runtime, input);
      return started as unknown as JsonValue;
    },
  },
  {
    name: "export_run_diagnostics",
    description: "导出一次运行的脱敏诊断包（状态、活动、任务错误与连接元数据，不含凭证）。",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["runId"],
      properties: { runId: { type: "string", minLength: 1 } },
    },
    async execute(runtime, args) {
      const runId = requireString(args.runId, "runId");
      const bundle = await buildRunDiagnostics(runtime, runId, { mode: "local" });
      if (!bundle) throw new Error(`运行不存在：${runId}`);
      return bundle as unknown as JsonValue;
    },
  },
];

const toolByName = new Map(tools.map((tool) => [tool.name, tool]));
const toolDefinitions: McpToolDefinition[] = tools.map(({ name, description, inputSchema }) => ({
  name,
  description,
  inputSchema,
}));

const handleMcp = factory.createHandlers(async (c) => {
  let payload: unknown;
  try {
    payload = await c.req.json();
  } catch {
    return jsonRpcError(c, null, -32700, "Parse error: 请求体必须是 JSON");
  }
  const batch = Array.isArray(payload);
  const messages: unknown[] = Array.isArray(payload) ? payload : [payload];
  if (!messages.length) return jsonRpcError(c, null, -32600, "Invalid Request");
  const runtime = await c.var.deps.getRuntime();
  const responses: JsonValue[] = [];
  for (const message of messages) {
    const response = await handleMessage(runtime, message);
    if (response !== undefined) responses.push(response);
  }
  if (!responses.length) return c.body(null, 202);
  return c.json(batch ? responses : responses[0]!);
});

async function handleMessage(
  runtime: ApplicationRuntime,
  message: unknown,
): Promise<JsonValue | undefined> {
  if (!isRecord(message)) return rpcErrorPayload(null, -32600, "Invalid Request");
  // Responses sent by a client ({result} or {error} without method) must be ignored per JSON-RPC.
  if (!("method" in message) && ("result" in message || "error" in message)) return undefined;
  if (message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return rpcErrorPayload(null, -32600, "Invalid Request");
  }
  const hasId = Object.prototype.hasOwnProperty.call(message, "id");
  const id = message.id;
  if (hasId && id !== null && typeof id !== "string" && typeof id !== "number") {
    return rpcErrorPayload(null, -32600, "Invalid Request: id 必须是字符串、数字或 null");
  }
  // Notifications never receive a response; do not execute tools from notifications.
  if (!hasId) return undefined;
  const requestId = typeof id === "string" || typeof id === "number" ? id : null;
  const params = isRecord(message.params) ? message.params : {};
  try {
    switch (message.method) {
      case "initialize":
        return rpcResult(requestId, {
          protocolVersion: negotiateProtocolVersion(params.protocolVersion),
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "trendpublish", version: SERVER_VERSION },
          instructions:
            "TrendPublish 本地内容生成与多渠道发布服务。读取工具可直接调用；generate_article 与 publish_content 会启动真实运行，请先确认用户意图。",
        });
      case "notifications/initialized":
      case "notifications/cancelled":
        return undefined;
      case "ping":
        return rpcResult(requestId, {});
      case "tools/list":
        return rpcResult(requestId, { tools: toolDefinitions });
      case "tools/call": {
        const name = typeof params.name === "string" ? params.name : "";
        const tool = toolByName.get(name);
        if (!tool) return rpcErrorPayload(requestId, -32602, `未知工具：${name || "(empty)"}`);
        if (params.arguments !== undefined && !isRecord(params.arguments)) {
          return rpcResult(requestId, {
            content: [{ type: "text", text: "arguments 必须是 JSON 对象" }],
            isError: true,
          });
        }
        const args = isRecord(params.arguments) ? (params.arguments as JsonObject) : {};
        try {
          const result = await tool.execute(runtime, args);
          return rpcResult(requestId, {
            content: [{ type: "text", text: serializeToolResult(result) }],
          });
        } catch (error) {
          return rpcResult(requestId, {
            content: [{ type: "text", text: safeErrorMessage(error) }],
            isError: true,
          });
        }
      }
      default:
        return rpcErrorPayload(requestId, -32601, `Method not found: ${message.method}`);
    }
  } catch (error) {
    return rpcErrorPayload(requestId, -32603, safeErrorMessage(error));
  }
}

const MAX_TOOL_RESULT_CHARS = 500_000;
const MAX_ERROR_CHARS = 4_000;

function serializeToolResult(result: JsonValue): string {
  const text = JSON.stringify(result) ?? "null";
  if (text.length <= MAX_TOOL_RESULT_CHARS) return text;
  return `${text.slice(0, MAX_TOOL_RESULT_CHARS)}\n…[结果过大已截断，原始长度 ${text.length} 字符]`;
}

function safeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return redactSensitiveText(message).slice(0, MAX_ERROR_CHARS);
}

function negotiateProtocolVersion(value: unknown): string {
  if (
    typeof value === "string" &&
    (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(value)
  ) {
    return value;
  }
  return DEFAULT_PROTOCOL_VERSION;
}

function parseArgs<T>(toolName: string, schema: ZodType<T>, args: JsonObject): T {
  const parsed = schema.safeParse(args);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("；");
    throw new Error(`${toolName} 参数校验失败：${issues}`);
  }
  return parsed.data;
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${field} 必须是非空字符串`);
  return value.trim();
}

function readLimit(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) return 20;
  return Math.min(MAX_LIST_LIMIT, value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function rpcResult(id: string | number | null, result: unknown): JsonValue {
  return { jsonrpc: "2.0", id, result } as unknown as JsonValue;
}

function rpcErrorPayload(id: string | number | null, code: number, message: string): JsonValue {
  return { jsonrpc: "2.0", id, error: { code, message } } as unknown as JsonValue;
}

function jsonRpcError(
  c: Context<{ Variables: AppVariables }>,
  id: string | number | null,
  code: number,
  message: string,
) {
  return c.json(rpcErrorPayload(id, code, message), 400);
}

const methodNotAllowed = factory.createHandlers(async (c) => {
  c.header("Allow", "POST");
  return c.json(
    {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Method Not Allowed: 仅支持 POST" },
    },
    405,
  );
});

export const mcpRoutes = new Hono<{ Variables: AppVariables }>()
  .post("/api/mcp", ...handleMcp)
  .get("/api/mcp", ...methodNotAllowed)
  .delete("/api/mcp", ...methodNotAllowed);
