import { Hono } from "hono";
import {
  ConnectorCategory,
  objectIdParam,
  saveConnectionSchema,
  WorkspaceKind,
} from "@trendpublish/contracts";
import { zValidator } from "@hono/zod-validator";
import type { SaveConnectionInput } from "#connectors";
import { factory, type AppVariables } from "../deps.ts";
import { HttpError, jsonValidator } from "../middleware/errors.ts";
import { paginate, parsePage } from "./helpers.ts";

const list = factory.createHandlers(async (c) => {
  const runtime = await c.var.deps.getRuntime();
  const { page, pageSize } = parsePage(c.req.queries());
  const rawCategory = c.req.query("category")?.trim();
  const category =
    rawCategory && rawCategory !== "all" ? (rawCategory as ConnectorCategory) : undefined;
  const channelConnectorIds = new Set(
    runtime.channels.definitions().flatMap((channel) => channel.connectorIds),
  );
  const allDefinitions = runtime.connectionManager
    .definitions()
    .filter(
      (definition) =>
        !channelConnectorIds.has(definition.id) &&
        definition.category !== ConnectorCategory.Channel,
    );
  const definitionCategoryById = new Map(
    allDefinitions.map((definition) => [definition.id, definition.category]),
  );
  const allConnections = (await runtime.connectionManager.list()).filter(
    (connection) => connection.metadata["managedBy"] !== "channel-account",
  );
  const countsByCategory: Record<string, number> = {
    [ConnectorCategory.Model]: 0,
    [ConnectorCategory.Source]: 0,
    [ConnectorCategory.Notification]: 0,
    [ConnectorCategory.Delivery]: 0,
  };
  for (const connection of allConnections) {
    const connCategory = definitionCategoryById.get(connection.connectorId);
    if (connCategory && connCategory in countsByCategory) {
      countsByCategory[connCategory] = (countsByCategory[connCategory] ?? 0) + 1;
    }
  }
  const filteredConnections = category
    ? allConnections.filter(
        (connection) => definitionCategoryById.get(connection.connectorId) === category,
      )
    : allConnections;
  const executorStatuses = await runtime.executors.listExecutorStatuses();
  return c.json({
    definitions: allDefinitions,
    countsByCategory,
    totalAll: allConnections.length,
    executorStatuses,
    ...paginate(filteredConnections, page, pageSize),
  });
});

const create = factory.createHandlers(
  zValidator("json", saveConnectionSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const body = c.req.valid("json");
    const id = body.id ?? `connection-${crypto.randomUUID()}`;
    return c.json(
      { connection: await runtime.connectionManager.save({ ...body, id } as SaveConnectionInput) },
      201,
    );
  },
);

const update = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  zValidator("json", saveConnectionSchema, jsonValidator),
  async (c) => {
    const { id } = c.req.valid("param");
    const runtime = await c.var.deps.getRuntime();
    if (!(await runtime.connectionManager.get(id))) throw new HttpError("连接不存在", 404);
    return c.json({
      connection: await runtime.connectionManager.save({
        ...c.req.valid("json"),
        id,
      } as SaveConnectionInput),
    });
  },
);

const remove = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  async (c) => {
    const { id } = c.req.valid("param");
    const runtime = await c.var.deps.getRuntime();
    const [plans, accounts] = await Promise.all([
      runtime.workspace.list(WorkspaceKind.ContentPlan),
      runtime.workspace.list(WorkspaceKind.ChannelAccount),
    ]);
    if (
      plans.some(
        (plan) =>
          Object.values(plan.connections).includes(id) ||
          plan.agent?.modelConnectionId === id ||
          plan.agent?.toolConnectionIds.includes(id) ||
          plan.researchConnections?.search.includes(id) ||
          plan.researchConnections?.fetch.includes(id),
      )
    ) {
      throw new HttpError("连接正在被内容方案使用", 409);
    }
    if (
      accounts.some(
        (account) =>
          account.connectionId === id || account.publisher?.toolConnectionIds.includes(id),
      )
    ) {
      throw new HttpError("连接正在被发布账号使用", 409);
    }
    await runtime.connectionManager.remove(id);
    return c.json({ success: true });
  },
);

const test = factory.createHandlers(
  zValidator("json", saveConnectionSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const body = c.req.valid("json");
    const id = body.id ?? `connection-test-${crypto.randomUUID()}`;
    return c.json({
      test: await runtime.connectionManager.check({ ...body, id } as SaveConnectionInput),
    });
  },
);

export const connectionRoutes = new Hono<{ Variables: AppVariables }>()
  .get("/api/connections", ...list)
  .post("/api/connections", ...create)
  .patch("/api/connections/:id", ...update)
  .delete("/api/connections/:id", ...remove)
  .post("/api/connections/test", ...test);
