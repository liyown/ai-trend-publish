import { test } from "vitest";
import { assert, assertEquals } from "#shared/test";
import { createWorkspaceEntity } from "#workspace";
import { ChannelId, WorkspaceKind } from "@trendpublish/contracts";
import { MemoryJobStore, createJob } from "#runtime";
import { createHttpApp } from "./app.ts";
import { auth, buildTestDeps } from "./app-test-support.ts";

async function rpc(
  app: ReturnType<typeof createHttpApp>,
  body: Record<string, unknown> | Array<Record<string, unknown>>,
  headers: Record<string, string> = auth,
) {
  return await app.request("/api/mcp", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("MCP endpoint requires bearer authentication", async () => {
  const response = await rpc(
    createHttpApp(buildTestDeps()),
    { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    {},
  );
  assertEquals(response.status, 401);
});

test("MCP handshake negotiates protocol and lists TrendPublish tools", async () => {
  const app = createHttpApp(buildTestDeps());
  const initialize = await rpc(app, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test" } },
  });
  assertEquals(initialize.status, 200);
  const initBody = (await initialize.json()) as {
    result: {
      protocolVersion: string;
      capabilities: { tools: unknown };
      serverInfo: { name: string };
    };
  };
  assertEquals(initBody.result.protocolVersion, "2025-03-26");
  assertEquals(initBody.result.serverInfo.name, "trendpublish");
  assert(initBody.result.capabilities.tools);

  const initialized = await rpc(app, {
    jsonrpc: "2.0",
    method: "notifications/initialized",
  });
  assertEquals(initialized.status, 202);

  const list = await rpc(app, { jsonrpc: "2.0", id: 2, method: "tools/list" });
  const listBody = (await list.json()) as {
    result: { tools: Array<{ name: string; inputSchema: Record<string, unknown> }> };
  };
  const names = listBody.result.tools.map((tool) => tool.name);
  assert(names.includes("list_content_plans"));
  assert(names.includes("list_runs"));
  assert(names.includes("get_run"));
  assert(names.includes("list_channel_accounts"));
  assert(names.includes("publish_content"));
  assert(names.includes("generate_article"));
  assert(names.includes("export_run_diagnostics"));
  assert(
    listBody.result.tools.every((tool) => tool.inputSchema && typeof tool.inputSchema === "object"),
  );
});

test("MCP tools/call lists seeded plans and reports tool errors as isError", async () => {
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  await runtime.workspace.save(
    WorkspaceKind.ContentPlan,
    createWorkspaceEntity({
      id: "plan-mcp",
      name: "MCP 方案",
      enabled: true,
      identityId: "identity-mcp",
      knowledgeBaseIds: [],
      sourceIds: [],
      sourceTags: [],
      connections: { chat: "chat-mcp" },
      agent: {
        modelConnectionId: "chat-mcp",
        strategyId: "daily-brief",
        toolConnectionIds: [],
      },
      publishing: {
        destinations: [{ accountId: "account-mcp", publicationType: "article" }],
      },
    }),
  );
  const app = createHttpApp(deps);

  const plansResponse = await rpc(app, {
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "list_content_plans", arguments: {} },
  });
  const plansBody = (await plansResponse.json()) as {
    result: { content: Array<{ type: string; text: string }>; isError?: boolean };
  };
  assertEquals(plansBody.result.isError, undefined);
  const plans = JSON.parse(plansBody.result.content[0]!.text) as Array<{
    id: string;
    name: string;
  }>;
  assertEquals(plans.length, 1);
  assertEquals(plans[0]!.id, "plan-mcp");

  const missingRun = await rpc(app, {
    jsonrpc: "2.0",
    id: 4,
    method: "tools/call",
    params: { name: "get_run", arguments: { runId: "run-does-not-exist" } },
  });
  const missingBody = (await missingRun.json()) as {
    result: { content: Array<{ text: string }>; isError: boolean };
  };
  assertEquals(missingBody.result.isError, true);
  assert(missingBody.result.content[0]!.text.includes("运行不存在"));

  const unknownTool = await rpc(app, {
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: { name: "no_such_tool", arguments: {} },
  });
  const unknownBody = (await unknownTool.json()) as { error: { code: number } };
  assertEquals(unknownBody.error.code, -32602);
});

test("MCP generate_article starts a content run through the shared action helper", async () => {
  const workspace = await buildTestDeps()
    .getRuntime()
    .then((runtime) => runtime.workspace);
  await workspace.save(
    WorkspaceKind.ChannelAccount,
    createWorkspaceEntity({
      id: "account-mcp-run",
      name: "公众号",
      enabled: true,
      channel: ChannelId.WeixinOfficialAccount,
      connectionId: "weixin-mcp-run",
      settings: {},
    }),
  );
  await workspace.save(
    WorkspaceKind.ContentPlan,
    createWorkspaceEntity({
      id: "plan-mcp-run",
      name: "可运行方案",
      enabled: true,
      identityId: "identity-mcp-run",
      knowledgeBaseIds: [],
      sourceIds: [],
      sourceTags: [],
      connections: { chat: "chat-mcp-run" },
      agent: {
        modelConnectionId: "chat-mcp-run",
        strategyId: "daily-brief",
        toolConnectionIds: [],
      },
      publishing: {
        destinations: [{ accountId: "account-mcp-run", publicationType: "article" }],
      },
    }),
  );
  const jobs = new MemoryJobStore();
  const scheduled: Array<() => Promise<unknown>> = [];
  const deps = buildTestDeps({
    workspace,
    jobs,
    automations: {
      createRunJob: (input: unknown, options: { runId?: string }) =>
        jobs.create(
          createJob("automation.run", input, new Date("2026-12-30T12:00:00.000Z"), {
            runId: options.runId,
          }),
        ),
      resume: () => Promise.resolve(undefined),
    } as never,
    background: {
      start(_name: string, task: () => Promise<unknown>) {
        scheduled.push(task);
      },
    } as never,
  });
  const app = createHttpApp(deps);

  const response = await rpc(app, {
    jsonrpc: "2.0",
    id: 6,
    method: "tools/call",
    params: {
      name: "generate_article",
      arguments: { planId: "plan-mcp-run", requestedTopic: "AI 编程助手" },
    },
  });
  const body = (await response.json()) as {
    result: { content: Array<{ text: string }>; isError?: boolean };
  };
  assertEquals(body.result.isError, undefined);
  const started = JSON.parse(body.result.content[0]!.text) as {
    job: { status: string; type: string };
    run: { id: string; kind: string; requestedTopic?: string };
  };
  assertEquals(started.job.status, "queued");
  assertEquals(started.run.kind, "content");
  assertEquals(started.run.requestedTopic, "AI 编程助手");
  assertEquals(scheduled.length, 1);
});

test("MCP JSON-RPC notifications and client responses are ignored without responses", async () => {
  const app = createHttpApp(buildTestDeps());
  for (const body of [
    { jsonrpc: "2.0", method: "ping" },
    { jsonrpc: "2.0", method: "tools/call", params: { name: "list_runs", arguments: {} } },
    { jsonrpc: "2.0", id: 99, result: {} },
    { jsonrpc: "2.0", id: 100, error: { code: -1, message: "x" } },
  ]) {
    const response = await rpc(app, body);
    assertEquals(response.status, 202);
    assertEquals(await response.text(), "");
  }
  const invalidId = await rpc(app, {
    jsonrpc: "2.0",
    id: { bad: true },
    method: "ping",
  });
  const invalidBody = (await invalidId.json()) as { error: { code: number } };
  assertEquals(invalidBody.error.code, -32600);
});

test("MCP rejects non-object tool arguments and non-POST methods", async () => {
  const app = createHttpApp(buildTestDeps());
  const call = await rpc(app, {
    jsonrpc: "2.0",
    id: 7,
    method: "tools/call",
    params: { name: "list_runs", arguments: ["bad"] },
  });
  const callBody = (await call.json()) as {
    result: { isError: boolean; content: Array<{ text: string }> };
  };
  assertEquals(callBody.result.isError, true);
  assert(callBody.result.content[0]!.text.includes("arguments 必须是 JSON 对象"));

  const get = await app.request("/api/mcp", { headers: auth });
  assertEquals(get.status, 405);
  assertEquals(get.headers.get("Allow"), "POST");
});
