import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { objectIdParam, saveAutomationSchema, WorkspaceKind } from "@trendpublish/contracts";
import { assertValidScheduleTrigger } from "#automation";
import { type Automation, createWorkspaceEntity } from "#workspace";
import { type AppVariables, factory } from "../deps.ts";
import { HttpError, jsonValidator } from "../middleware/errors.ts";
import {
  paginate,
  parsePage,
  removeWorkspaceDocument,
  updateWorkspaceDocument,
  withoutRevision,
} from "./helpers.ts";

const listAutomations = factory.createHandlers(async (c) => {
  const { page, pageSize } = parsePage(c.req.queries());
  const all = await (await c.var.deps.getRuntime()).workspace.list(WorkspaceKind.Automation);
  return c.json(paginate(all, page, pageSize));
});

const createAutomation = factory.createHandlers(
  zValidator("json", saveAutomationSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const body = normalizeAutomationPayload(c.req.valid("json"));
    await validateAutomation(runtime, body);
    const automation = createWorkspaceEntity({
      id: `automation-${crypto.randomUUID()}`,
      ...withoutRevision(body),
    }) as Automation;
    await runtime.workspace.save(WorkspaceKind.Automation, automation);
    return c.json({ automation }, 201);
  },
);

const updateAutomation = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  zValidator("json", saveAutomationSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const body = normalizeAutomationPayload(c.req.valid("json"));
    await validateAutomation(runtime, body);
    const automation = await updateWorkspaceDocument(
      runtime.workspace,
      WorkspaceKind.Automation,
      c.req.valid("param").id,
      body,
    );
    return c.json({ automation });
  },
);

const deleteAutomation = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  async (c) => {
    await removeWorkspaceDocument(
      (await c.var.deps.getRuntime()).workspace,
      WorkspaceKind.Automation,
      c.req.valid("param").id,
    );
    return c.json({ success: true });
  },
);

export const automationRoutes = new Hono<{ Variables: AppVariables }>()
  .get("/api/automations", ...listAutomations)
  .post("/api/automations", ...createAutomation)
  .patch("/api/automations/:id", ...updateAutomation)
  .delete("/api/automations/:id", ...deleteAutomation);

/**
 * Preserves the omitted-vs-empty distinction: an absent field keeps its stored value, while an
 * explicit empty/whitespace string overwrites it with undefined so clearing persists.
 */
function normalizeAutomationPayload<T extends { instructions?: string }>(body: T): T {
  if (body.instructions === undefined) return body;
  const trimmed = body.instructions.trim();
  return { ...body, instructions: trimmed ? trimmed : undefined };
}

async function validateAutomation(
  runtime: Awaited<ReturnType<AppVariables["deps"]["getRuntime"]>>,
  body: any,
) {
  const plan = await runtime.workspace.get(WorkspaceKind.ContentPlan, body.contentPlanId);
  if (!plan) throw new HttpError("自动化任务绑定的内容方案不存在", 400);
  if (body.trigger?.type === "schedule") {
    try {
      assertValidScheduleTrigger(body.trigger.cron, body.trigger.timezone);
    } catch (error) {
      throw new HttpError(error instanceof Error ? error.message : "定时触发器无效", 400);
    }
  }
}
