import { expect, test } from "vitest";
import { MemoryTaskStore, TaskRunner } from "#runtime";
import { ChannelId } from "@trendpublish/contracts";
import type { ChatClient, ConnectorClientResolver, ConnectorManager } from "#connectors";
import { assert, assertEquals } from "#shared/test";
import { createWorkspaceEntity, MemoryWorkspaceRepository, type ContentPlan } from "#workspace";
import { WorkspaceContentPlanResolver } from "#article/application";

test("content plan resolver keeps channel assets out of the shared ReAct plan", async () => {
  const workspace = new MemoryWorkspaceRepository();
  await workspace.save(
    "source",
    createWorkspaceEntity({
      id: "source-release",
      name: "每日发布来源",
      enabled: true,
      kind: "url" as const,
      tags: ["每日"],
      priorityWeight: 1,
      config: { url: "https://example.com/releases" },
    }),
  );
  await workspace.save(
    "channel-account",
    createWorkspaceEntity({
      id: "account-weixin",
      name: "公众号",
      enabled: true,
      channel: ChannelId.WeixinOfficialAccount,
      connectionId: "weixin-main",
      settings: {},
    }),
  );
  const plan = createWorkspaceEntity<Omit<ContentPlan, "revision" | "createdAt" | "updatedAt">>({
    id: "plan-daily",
    name: "每日解读",
    enabled: true,
    identityId: "identity-1",
    knowledgeBaseIds: [],
    sourceIds: ["source-release"],
    sourceTags: [],
    connections: { chat: "chat-main", image: "image-main" },
    publishing: { destinations: [] },
  });
  const chat: ChatClient = {
    async complete() {
      return { content: "{}" };
    },
  };
  const connectors = {
    async get(id: string, capability: { key: string }) {
      if (id === "chat-main" && capability.key === "chat") return chat;
      throw new Error(`unexpected connector ${id}/${capability.key}`);
    },
  } as unknown as ConnectorClientResolver;
  const connectionManager = {
    definitions() {
      return [
        { id: "web-provider", capabilities: ["source-fetch"] },
        { id: "search-provider", capabilities: ["source-search"] },
      ];
    },
    async list() {
      return [
        {
          id: "source-web",
          revision: 1,
          connectorId: "web-provider",
          name: "Web",
          enabled: true,
        },
        {
          id: "source-search",
          revision: 1,
          connectorId: "search-provider",
          name: "Search",
          enabled: true,
        },
      ];
    },
    async listByCapability(capability: string, priorities: string[] = []) {
      const defs = new Map(this.definitions().map((d) => [d.id, d]));
      const priority = new Map(priorities.map((id, index) => [id, index]));
      return (await this.list())
        .filter((c) => c.enabled && defs.get(c.connectorId)?.capabilities.includes(capability))
        .sort(
          (a, b) =>
            (priority.get(a.connectorId) ?? 999) - (priority.get(b.connectorId) ?? 999) ||
            a.id.localeCompare(b.id),
        );
    },
  } as unknown as ConnectorManager;
  const resolver = new WorkspaceContentPlanResolver({ workspace, connectors, connectionManager });

  const prepared = await resolver.resolve(plan);
  assert(prepared.agent);
  assertEquals(prepared.id, plan.id);
  assertEquals(prepared.revision, plan.revision);

  const preparedForWeixin = await resolver.resolve({
    ...plan,
    publishing: {
      destinations: [{ accountId: "account-weixin", publicationType: "article" }],
    },
  });
  assert(preparedForWeixin.agent);
});

test("content plan resolver disables search_web tooling and prompt guidance when allowAdHocSearch is false", async () => {
  const workspace = new MemoryWorkspaceRepository();
  const plan = createWorkspaceEntity<Omit<ContentPlan, "revision" | "createdAt" | "updatedAt">>({
    id: "plan-no-search",
    name: "禁用临时搜索",
    enabled: true,
    identityId: "identity-1",
    knowledgeBaseIds: [],
    sourceIds: [],
    sourceTags: [],
    connections: { chat: "chat-main" },
    agent: {
      modelConnectionId: "chat-main",
      strategyId: "daily-brief",
      toolConnectionIds: [],
      allowAdHocSearch: false,
    },
    publishing: { destinations: [] },
  });
  let systemPrompt = "";
  let toolNames: string[] = [];
  const chat: ChatClient = {
    async complete(input) {
      systemPrompt = input.messages.find((message) => message.role === "system")?.content ?? "";
      toolNames = (input.tools ?? []).map((tool) => tool.name);
      if (!input.messages.some((message) => message.role === "tool")) {
        return {
          content: "",
          toolCalls: [
            {
              id: "submit",
              name: "submit_master_content",
              arguments: JSON.stringify({
                topic: "Agent",
                angle: "工程影响",
                synopsis: "解释变化",
                thesis: "工具调用提高适应性",
                outline: ["变化", "影响"],
                title: "Agent 工具调用意味着什么",
                digest: "解释新的内容生产方式",
                bodyMarkdown: "工具调用提高适应性。[来源](evidence://e-1)",
                claims: [{ id: "claim-1", statement: "提高适应性", evidenceIds: ["e-1"] }],
                evidence: [
                  {
                    id: "e-1",
                    statement: "工具调用提高适应性",
                    materialId: "material-1",
                    locator: { type: "text", excerpt: "工具调用提高适应性" },
                  },
                ],
              }),
            },
          ],
        };
      }
      return { content: "", toolCalls: [] };
    },
  };
  const connectors = {
    async get(id: string, capability: { key: string }) {
      if (id === "chat-main" && capability.key === "chat") return chat;
      throw new Error(`unexpected connector ${id}/${capability.key}`);
    },
  } as unknown as ConnectorClientResolver;
  const connectionManager = {
    async listByCapability() {
      return [];
    },
    async list() {
      return [];
    },
  } as unknown as ConnectorManager;
  const resolver = new WorkspaceContentPlanResolver({ workspace, connectors, connectionManager });

  const prepared = await resolver.resolve(plan);
  await prepared.agent.produce(
    {
      identity: {
        id: "identity-1",
        name: "技术作者",
        positioning: "工程解释",
        audience: "开发者",
        tone: "清晰",
        revision: 1,
      },
      requestedTopic: "Agent",
      requestedAt: "2026-12-30T00:00:00.000Z",
      materials: [
        {
          id: "material-1",
          mediaType: "webpage",
          title: "资料",
          content: "工具调用提高适应性",
          retrievedAt: "2026-12-30T00:00:00.000Z",
          contentHash: "hash",
        },
      ],
    },
    new TaskRunner(new MemoryTaskStore()).forJob("resolver-no-search"),
  );

  expect(toolNames).not.toContain("search_web");
  expect(systemPrompt).not.toContain("search_web");
  expect(systemPrompt).toContain("Agent");
});

test("content plan resolver uses recommendedMaxTurns only when the plan has no turn budget", async () => {
  const workspace = new MemoryWorkspaceRepository();
  const basePlan = createWorkspaceEntity<Omit<ContentPlan, "revision" | "createdAt" | "updatedAt">>(
    {
      id: "plan-turns",
      name: "轮次预算",
      enabled: true,
      identityId: "identity-1",
      knowledgeBaseIds: [],
      sourceIds: [],
      sourceTags: [],
      connections: { chat: "chat-main" },
      agent: {
        modelConnectionId: "chat-main",
        strategyId: "daily-brief",
        toolConnectionIds: [],
      },
      publishing: { destinations: [] },
    },
  );
  const input = {
    identity: {
      id: "identity-1",
      name: "技术作者",
      positioning: "工程解释",
      audience: "开发者",
      tone: "清晰",
      revision: 1,
    },
    requestedTopic: "Agent",
    requestedAt: "2026-12-30T00:00:00.000Z",
    materials: [],
  };
  const run = async (plan: ContentPlan, recommendedMaxTurns: number | undefined) => {
    let calls = 0;
    const chat: ChatClient = {
      ...(recommendedMaxTurns === undefined ? {} : { capabilities: { recommendedMaxTurns } }),
      async complete() {
        calls += 1;
        return { content: "still thinking" };
      },
    };
    const connectors = {
      async get(id: string, capability: { key: string }) {
        if (id === "chat-main" && capability.key === "chat") return chat;
        throw new Error(`unexpected connector ${id}/${capability.key}`);
      },
    } as unknown as ConnectorClientResolver;
    const connectionManager = {
      async listByCapability() {
        return [];
      },
      async list() {
        return [];
      },
    } as unknown as ConnectorManager;
    const resolver = new WorkspaceContentPlanResolver({
      workspace,
      connectors,
      connectionManager,
    });
    const prepared = await resolver.resolve(plan);
    await expect(
      prepared.agent.produce(input, new TaskRunner(new MemoryTaskStore()).forJob("resolver-turns")),
    ).rejects.toThrow(/最后一轮/);
    return calls;
  };

  expect(await run(basePlan, 2)).toBe(2);
  expect(
    await run(
      {
        ...basePlan,
        agent: { ...basePlan.agent!, budget: { maxTurns: 3 } },
      },
      5,
    ),
  ).toBe(3);
  expect(await run(basePlan, undefined)).toBe(24);
});
