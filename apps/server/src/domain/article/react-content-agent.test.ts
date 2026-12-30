import { expect, test } from "vitest";
import type { ChatClient } from "#connectors";
import { MemoryTaskStore, TaskRunner } from "#runtime";
import { ContentReactAgent, locateQuoteCandidates } from "./react-content-agent.ts";
import type { MaterialSnapshot } from "./domain.ts";

test("shared ReAct researches and submits channel-neutral MasterContent", async () => {
  let terminalSchema = "";
  const model: ChatClient = {
    async complete(input) {
      terminalSchema = JSON.stringify(
        input.tools?.find((tool) => tool.name === "submit_master_content")?.inputSchema,
      );
      const observed = input.messages.some((message) => message.role === "tool");
      return observed
        ? {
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
          }
        : {
            content: "",
            toolCalls: [
              {
                id: "fetch",
                name: "fetch_url",
                arguments: JSON.stringify({ url: "https://example.com" }),
              },
            ],
          };
    },
  };
  const agent = new ContentReactAgent({
    model,
    modelConnectionId: "model-1",
    strategyId: "deep-analysis",
    strategyInstructions: "形成完整论点",
    tools: [
      {
        id: "web",
        version: "1",
        capability: "fetch",
        async fetch() {
          return [
            {
              id: "material-1",
              mediaType: "webpage",
              title: "资料",
              content: "工具调用提高适应性",
              retrievedAt: "2026-08-04T00:00:00.000Z",
              contentHash: "hash",
            },
          ];
        },
      },
    ],
  });

  const result = await agent.produce(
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
      requestedAt: "2026-08-04T00:00:00.000Z",
    },
    new TaskRunner(new MemoryTaskStore()).forJob("content-agent"),
  );

  expect(result.master.schemaVersion).toBe("master-content.v1");
  expect(result.master.agent).toEqual({
    strategyId: "deep-analysis",
    modelConnectionId: "model-1",
    maxTurns: 24,
  });
  expect(result.article.source.title).toBe("Agent 工具调用意味着什么");
  expect(result.article.assetRequests).toEqual([]);
  expect(result.brief.evidence[0]?.materialId).toBe("material-1");
  expect(terminalSchema).toContain('"required":["id","statement","materialId","locator"]');
  expect(terminalSchema).toContain('"minLength":1');
  expect(terminalSchema).toContain('"source":{"type":"string","enum":["content","transcript"]}');
  expect(terminalSchema).toContain('"start":{"type":"integer","minimum":0}');
  expect(terminalSchema).not.toContain("assetRequests");
});

test("evidence validation failure locates an exact quote and repairs only its position", async () => {
  let calls = 0;
  let receivedValidationError = false;
  let receivedLocatedQuote = false;
  let repairArguments = "";
  const submittedToolNames: string[] = [];
  const model: ChatClient = {
    async complete(input) {
      calls += 1;
      receivedValidationError ||= input.messages.some(
        (message) => message.role === "tool" && message.content.includes("文本摘录不在素材"),
      );
      receivedLocatedQuote ||= input.messages.some(
        (message) =>
          message.role === "tool" &&
          message.content.includes('"source":"content"') &&
          message.content.includes('"excerpt":"工具调用提高适应性"'),
      );
      const call =
        calls === 1
          ? {
              id: "submit-1",
              name: "submit_master_content",
              arguments: JSON.stringify(submission("模型改写后的摘录")),
            }
          : calls === 2
            ? {
                id: "locate-1",
                name: "locate_material_quotes",
                arguments: JSON.stringify({
                  requests: [
                    {
                      key: "evidence-1",
                      materialId: "material-1",
                      query: "工具调用能让 Agent 提高适应性",
                    },
                  ],
                }),
              }
            : {
                id: "repair-1",
                name: "repair_master_content",
                arguments: JSON.stringify({
                  evidence: [
                    {
                      id: "evidence-1",
                      locator: { type: "text", source: "content", start: 0, end: 9 },
                    },
                  ],
                }),
              };
      submittedToolNames.push(call.name);
      if (call.name === "repair_master_content") repairArguments = call.arguments;
      return { content: "", toolCalls: [call] };
    },
  };
  const result = await new ContentReactAgent({
    model,
    modelConnectionId: "model-1",
    strategyId: "brief",
    strategyInstructions: "准确提交",
  }).produce(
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
      requestedAt: "2026-08-04T00:00:00.000Z",
      materials: [
        {
          id: "material-1",
          mediaType: "webpage",
          title: "资料",
          content: "工具调用提高适应性",
          retrievedAt: "2026-08-04T00:00:00.000Z",
          contentHash: "hash",
        },
      ],
    },
    new TaskRunner(new MemoryTaskStore()).forJob("repair-agent"),
  );

  expect(calls).toBe(3);
  expect(receivedValidationError).toBe(true);
  expect(receivedLocatedQuote).toBe(true);
  expect(result.brief.evidence[0]?.id).toBe("evidence-1");
  expect(result.brief.evidence[0]?.locator).toEqual({
    type: "text",
    excerpt: "工具调用提高适应性",
  });
  expect(result.article.source.title).toBe("Agent 工具调用意味着什么");
  expect(submittedToolNames).toEqual([
    "submit_master_content",
    "locate_material_quotes",
    "repair_master_content",
  ]);
  expect(repairArguments).not.toContain("bodyMarkdown");
  expect(repairArguments).not.toContain('"title"');
  expect(repairArguments).not.toContain("excerpt");
});

test("missing body citation is repaired inside the same ReAct candidate", async () => {
  let calls = 0;
  let receivedCitationFailure = false;
  const submittedToolNames: string[] = [];
  const model: ChatClient = {
    async complete(input) {
      calls += 1;
      receivedCitationFailure ||= input.messages.some(
        (message) =>
          message.role === "tool" && message.content.includes("正文必须至少引用一条有效证据"),
      );
      const call =
        calls === 1
          ? {
              id: "submit-1",
              name: "submit_master_content",
              arguments: JSON.stringify({
                ...submission("工具调用提高适应性"),
                bodyMarkdown: "工具调用提高适应性。",
              }),
            }
          : {
              id: "repair-1",
              name: "repair_master_content",
              arguments: JSON.stringify({
                bodyMarkdown: "工具调用提高适应性。[来源](evidence://evidence-1)",
              }),
            };
      submittedToolNames.push(call.name);
      return { content: "", toolCalls: [call] };
    },
  };

  const result = await new ContentReactAgent({
    model,
    modelConnectionId: "model-1",
    strategyId: "brief",
    strategyInstructions: "准确提交",
  }).produce(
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
      requestedAt: "2026-08-04T00:00:00.000Z",
      materials: [
        {
          id: "material-1",
          mediaType: "webpage",
          title: "资料",
          content: "工具调用提高适应性",
          retrievedAt: "2026-08-04T00:00:00.000Z",
          contentHash: "hash",
        },
      ],
    },
    new TaskRunner(new MemoryTaskStore()).forJob("citation-repair-agent"),
  );

  expect(calls).toBe(2);
  expect(receivedCitationFailure).toBe(true);
  expect(submittedToolNames).toEqual(["submit_master_content", "repair_master_content"]);
  expect(result.article.source.bodyMarkdown).toContain("evidence://evidence-1");
  expect(result.article.source.title).toBe("Agent 工具调用意味着什么");
});

test("fetch_source trims long webpage content in observation while read_material_content reads full text", async () => {
  const longBody = `${"前置背景段落。".repeat(120)}关键结论：延迟下降 42%。${"后续细节。".repeat(120)}`;
  let fetchObservation = "";
  let readObservation = "";
  let calls = 0;
  const model: ChatClient = {
    async complete(input) {
      calls += 1;
      for (const message of input.messages) {
        if (message.role === "tool" && message.toolCallId === "fetch-1") {
          fetchObservation = message.content;
        }
        if (message.role === "tool" && message.toolCallId === "read-1") {
          readObservation = message.content;
        }
      }
      if (calls === 1) {
        return {
          content: "",
          toolCalls: [
            {
              id: "fetch-1",
              name: "fetch_url",
              arguments: JSON.stringify({ url: "https://example.com/long" }),
            },
          ],
        };
      }
      if (calls === 2) {
        return {
          content: "",
          toolCalls: [
            {
              id: "read-1",
              name: "read_material_content",
              arguments: JSON.stringify({ materialId: "material-long", offset: 0, maxChars: 2000 }),
            },
          ],
        };
      }
      return {
        content: "",
        toolCalls: [
          {
            id: "submit-long",
            name: "submit_master_content",
            arguments: JSON.stringify({
              ...submission("关键结论：延迟下降 42%。"),
              evidence: [
                {
                  id: "evidence-1",
                  statement: "延迟下降 42%",
                  materialId: "material-long",
                  locator: { type: "text", excerpt: "关键结论：延迟下降 42%。" },
                },
              ],
            }),
          },
        ],
      };
    },
  };

  const result = await new ContentReactAgent({
    model,
    modelConnectionId: "model-1",
    strategyId: "deep-analysis",
    strategyInstructions: "精准核验",
    titleRange: { minLength: 10, maxLength: 46 },
    tools: [
      {
        id: "web",
        version: "1",
        capability: "fetch",
        async fetch() {
          return [
            {
              id: "material-long",
              mediaType: "webpage",
              title: "长文报告",
              content: longBody,
              retrievedAt: "2026-08-04T00:00:00.000Z",
              contentHash: "hash-long",
            },
          ];
        },
      },
    ],
  }).produce(
    {
      identity: {
        id: "identity-1",
        name: "技术作者",
        positioning: "工程解释",
        audience: "开发者",
        tone: "清晰",
        revision: 1,
      },
      requestedTopic: "性能优化",
      requestedAt: "2026-08-04T00:00:00.000Z",
    },
    new TaskRunner(new MemoryTaskStore()).forJob("trimmed-fetch-agent"),
  );

  expect(fetchObservation).toContain('"truncated":true');
  expect(fetchObservation).not.toContain("关键结论：延迟下降 42%。");
  expect(readObservation).toContain("关键结论：延迟下降 42%。");
  expect(result.brief.materials[0]?.content).toBe(longBody);
});

test("fetch_source rehydrates materials via observe on crash recovery replay", async () => {
  const store = new MemoryTaskStore();
  let fetchCalls = 0;
  const fetchTool = {
    id: "web",
    version: "1",
    capability: "fetch" as const,
    async fetch() {
      fetchCalls += 1;
      return [
        {
          id: "material-replay",
          mediaType: "webpage" as const,
          title: "恢复测试资料",
          content: "Hono RPC reduces schema drift by 90% in TypeScript monorepos.",
          retrievedAt: "2026-08-04T00:00:00.000Z",
          contentHash: "hash-replay",
        },
      ];
    },
  };

  // First run fetches the source, then crashes on turn 2 before submitting.
  let firstRunTurns = 0;
  const crashingModel: ChatClient = {
    async complete() {
      firstRunTurns += 1;
      if (firstRunTurns === 1) {
        return {
          content: "",
          toolCalls: [
            {
              id: "fetch-1",
              name: "fetch_url",
              arguments: JSON.stringify({ url: "https://example.com/replay" }),
            },
          ],
        };
      }
      throw new Error("simulated crash before submission");
    },
  };

  await expect(
    new ContentReactAgent({
      model: crashingModel,
      modelConnectionId: "model-1",
      strategyId: "daily-brief",
      strategyInstructions: "准确核验",
      tools: [fetchTool],
    }).produce(
      {
        identity: {
          id: "identity-1",
          name: "技术作者",
          positioning: "工程解释",
          audience: "开发者",
          tone: "清晰",
          revision: 1,
        },
        requestedTopic: "Hono RPC",
        requestedAt: "2026-08-04T00:00:00.000Z",
      },
      new TaskRunner(store).forJob("replay-job"),
    ),
  ).rejects.toThrow("simulated crash before submission");
  expect(fetchCalls).toBe(1);

  // Second run resumes with a fresh ContentReactAgent instance and same TaskStore.
  // fetch_url is replayed from checkpoint (fetchCalls stays 1) and must rehydrate materials!
  let secondRunTurns = 0;
  let locatedEnglishExcerpt = "";
  const resumedModel: ChatClient = {
    async complete(input) {
      secondRunTurns += 1;
      for (const message of input.messages) {
        if (message.role === "tool" && message.toolCallId === "locate-en") {
          locatedEnglishExcerpt = message.content;
        }
      }
      if (secondRunTurns === 1) {
        return {
          content: "",
          toolCalls: [
            {
              id: "locate-en",
              name: "locate_material_quotes",
              arguments: JSON.stringify({
                requests: [
                  {
                    key: "evidence-1",
                    materialId: "material-replay",
                    query: "Hono RPC 90% TypeScript",
                  },
                ],
              }),
            },
          ],
        };
      }
      return {
        content: "",
        toolCalls: [
          {
            id: "submit-replay",
            name: "submit_master_content",
            arguments: JSON.stringify({
              ...submission("Hono RPC reduces schema drift by 90% in TypeScript monorepos."),
              evidence: [
                {
                  id: "evidence-1",
                  statement: "Hono RPC 在 TypeScript monorepo 中减少 90% 协议漂移",
                  materialId: "material-replay",
                  locator: {
                    type: "text",
                    source: "content",
                    start: 0,
                    end: "Hono RPC reduces schema drift by 90% in TypeScript monorepos.".length,
                  },
                },
              ],
            }),
          },
        ],
      };
    },
  };

  const result = await new ContentReactAgent({
    model: resumedModel,
    modelConnectionId: "model-1",
    strategyId: "daily-brief",
    strategyInstructions: "准确核验",
    tools: [fetchTool],
  }).produce(
    {
      identity: {
        id: "identity-1",
        name: "技术作者",
        positioning: "工程解释",
        audience: "开发者",
        tone: "清晰",
        revision: 1,
      },
      requestedTopic: "Hono RPC",
      requestedAt: "2026-08-04T00:00:00.000Z",
    },
    new TaskRunner(store).forJob("replay-job"),
  );

  expect(fetchCalls).toBe(1);
  expect(secondRunTurns).toBe(2);
  expect(locatedEnglishExcerpt).toContain("Hono RPC reduces schema drift by 90%");
  expect(result.brief.materials.map((item) => item.id)).toEqual(["material-replay"]);
  expect(result.brief.evidence[0]?.locator).toEqual({
    type: "text",
    excerpt: "Hono RPC reduces schema drift by 90% in TypeScript monorepos.",
  });
});

function submission(excerpt: string) {
  return {
    topic: "Agent",
    angle: "工程影响",
    synopsis: "解释变化",
    thesis: "工具调用提高适应性",
    outline: ["变化", "影响"],
    title: "Agent 工具调用意味着什么",
    digest: "解释新的内容生产方式",
    bodyMarkdown: "工具调用提高适应性。[来源](evidence://evidence-1)",
    claims: [{ id: "claim-1", statement: "提高适应性", evidenceIds: ["evidence-1"] }],
    evidence: [
      {
        id: "evidence-1",
        statement: "工具调用提高适应性",
        materialId: "material-1",
        locator: { type: "text", excerpt },
      },
    ],
  };
}

test("search candidates cannot be read as materials and the error points to fetch_url", async () => {
  let badReadObservation = "";
  let searchObservation = "";
  let calls = 0;
  const model: ChatClient = {
    async complete(input) {
      calls += 1;
      for (const message of input.messages) {
        if (message.role === "tool" && message.toolCallId === "search-1") {
          searchObservation = message.content;
        }
        if (message.role === "tool" && message.toolCallId === "read-bad") {
          badReadObservation = message.content;
        }
      }
      const call =
        calls === 1
          ? { id: "search-1", name: "search_web", arguments: JSON.stringify({ query: "Agent" }) }
          : calls === 2
            ? {
                id: "read-bad",
                name: "read_material_content",
                arguments: JSON.stringify({ materialId: "tavily-search-0-abc" }),
              }
            : calls === 3
              ? {
                  id: "fetch-1",
                  name: "fetch_url",
                  arguments: JSON.stringify({ url: "https://example.com/news" }),
                }
              : {
                  id: "submit",
                  name: "submit_master_content",
                  arguments: JSON.stringify(submission("工具调用提高适应性")),
                };
      return { content: "", toolCalls: [call] };
    },
  };
  const result = await new ContentReactAgent({
    model,
    modelConnectionId: "model-1",
    strategyId: "brief",
    strategyInstructions: "准确提交",
    tools: [
      {
        id: "search",
        version: "1",
        capability: "search",
        async search() {
          return [
            {
              id: "tavily-search-0-abc",
              title: "候选报道",
              url: "https://example.com/news",
            },
          ];
        },
      },
      {
        id: "web",
        version: "1",
        capability: "fetch",
        async fetch() {
          return [
            {
              id: "material-1",
              mediaType: "webpage",
              title: "资料",
              content: "工具调用提高适应性",
              retrievedAt: "2026-08-04T00:00:00.000Z",
              contentHash: "hash",
            },
          ];
        },
      },
    ],
  }).produce(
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
      requestedAt: "2026-08-04T00:00:00.000Z",
    },
    new TaskRunner(new MemoryTaskStore()).forJob("search-candidate-agent"),
  );

  expect(searchObservation).toContain('"candidateId":"tavily-search-0-abc"');
  expect(searchObservation).not.toContain('"id":"tavily-search-0-abc"');
  expect(badReadObservation).toContain("搜索/榜单候选 ID");
  expect(badReadObservation).toContain("https://example.com/news");
  expect(badReadObservation).toContain("fetch_url");
  expect(calls).toBe(4);
  expect(result.brief.materials.map((item) => item.id)).toEqual(["material-1"]);
});

test("requested topic becomes a hard constraint in the ReAct system prompt", async () => {
  let systemPrompt = "";
  const model: ChatClient = {
    async complete(input) {
      systemPrompt = input.messages.find((message) => message.role === "system")?.content ?? "";
      return {
        content: "",
        toolCalls: [
          {
            id: "submit",
            name: "submit_master_content",
            arguments: JSON.stringify(submission("工具调用提高适应性")),
          },
        ],
      };
    },
  };
  await new ContentReactAgent({
    model,
    modelConnectionId: "model-1",
    strategyId: "brief",
    strategyInstructions: "准确提交",
  }).produce(
    {
      identity: {
        id: "identity-1",
        name: "技术作者",
        positioning: "工程解释",
        audience: "开发者",
        tone: "清晰",
        revision: 1,
      },
      requestedTopic: "AI 编程工具评测",
      requestedAt: "2026-08-04T00:00:00.000Z",
      materials: [
        {
          id: "material-1",
          mediaType: "webpage",
          title: "资料",
          content: "工具调用提高适应性",
          retrievedAt: "2026-08-04T00:00:00.000Z",
          contentHash: "hash",
        },
      ],
    },
    new TaskRunner(new MemoryTaskStore()).forJob("topic-constraint-agent"),
  );

  expect(systemPrompt).toContain("AI 编程工具评测");
  expect(systemPrompt).toContain("最高优先级");
  expect(systemPrompt).toContain("不得据此选题");
});

test("repair_master_content can fix non-evidence fields and append missing evidence", async () => {
  let calls = 0;
  let repairArguments = "";
  const model: ChatClient = {
    async complete() {
      calls += 1;
      if (calls === 1) {
        return {
          content: "",
          toolCalls: [
            {
              id: "submit-1",
              name: "submit_master_content",
              arguments: JSON.stringify({
                ...submission("工具调用提高适应性"),
                outline: [],
                evidence: [],
              }),
            },
          ],
        };
      }
      const repair = {
        id: "repair-1",
        name: "repair_master_content",
        arguments: JSON.stringify({
          outline: ["变化", "影响"],
          evidence: [
            {
              id: "evidence-1",
              statement: "工具调用提高适应性",
              materialId: "material-1",
              locator: { type: "text", excerpt: "工具调用提高适应性" },
            },
          ],
        }),
      };
      repairArguments = repair.arguments;
      return { content: "", toolCalls: [repair] };
    },
  };

  const result = await new ContentReactAgent({
    model,
    modelConnectionId: "model-1",
    strategyId: "brief",
    strategyInstructions: "准确提交",
  }).produce(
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
      requestedAt: "2026-08-04T00:00:00.000Z",
      materials: [
        {
          id: "material-1",
          mediaType: "webpage",
          title: "资料",
          content: "工具调用提高适应性",
          retrievedAt: "2026-08-04T00:00:00.000Z",
          contentHash: "hash",
        },
      ],
    },
    new TaskRunner(new MemoryTaskStore()).forJob("repair-fields-agent"),
  );

  expect(calls).toBe(2);
  expect(repairArguments).toContain("outline");
  expect(repairArguments).toContain("evidence-1");
  expect(repairArguments).not.toContain("title");
  expect(repairArguments).not.toContain("bodyMarkdown");
  expect(result.brief.outline).toEqual(["变化", "影响"]);
  expect(result.brief.evidence[0]?.id).toBe("evidence-1");
});

test("locate_material_quotes reports per-request misses and matches short CJK queries in long sentences", async () => {
  const sentence =
    "日常护理里，很多人只关注擦得干不干净，却忽略了过度摩擦带来的刺激，其实温水轻柔清洁配合及时擦干，往往比反复用力擦拭更能维持局部皮肤的舒适状态，长期坚持对保持清爽和整体效果也有帮助。";
  let calls = 0;
  let locateObservation = "";
  const model: ChatClient = {
    async complete(input) {
      calls += 1;
      if (calls === 1) {
        return {
          content: "",
          toolCalls: [
            {
              id: "locate-mixed",
              name: "locate_material_quotes",
              arguments: JSON.stringify({
                requests: [
                  { key: "matched", materialId: "material-long", query: "清洁效果" },
                  { key: "missing", materialId: "material-other", query: "清洁效果" },
                ],
              }),
            },
          ],
        };
      }
      locateObservation =
        input.messages.find(
          (message) => message.role === "tool" && message.toolCallId === "locate-mixed",
        )?.content ?? "";
      const observation = JSON.parse(locateObservation) as {
        result: {
          results: Array<{
            key: string;
            candidates: Array<{ source: "content" | "transcript"; start: number; end: number }>;
          }>;
        };
      };
      const matched = observation.result.results.find((item) => item.key === "matched");
      const candidate = matched!.candidates[0]!;
      return {
        content: "",
        toolCalls: [
          {
            id: "submit-1",
            name: "submit_master_content",
            arguments: JSON.stringify({
              topic: "湿厕纸清洁",
              angle: "日常护理",
              synopsis: "解释清洁与护理方式",
              thesis: "温和清洁更舒适",
              outline: ["清洁方式", "护理建议"],
              title: "湿厕纸的日常清洁怎么理解",
              digest: "解释温和清洁对皮肤舒适的影响",
              bodyMarkdown: "温和清洁有助于维持清爽和整体效果。[来源](evidence://evidence-1)",
              claims: [
                {
                  id: "claim-1",
                  statement: "温和清洁有助于维持清爽和整体效果",
                  evidenceIds: ["evidence-1"],
                },
              ],
              evidence: [
                {
                  id: "evidence-1",
                  statement: "温和清洁有助于维持清爽和整体效果",
                  materialId: "material-long",
                  locator: {
                    type: "text",
                    source: candidate.source,
                    start: candidate.start,
                    end: candidate.end,
                  },
                },
              ],
            }),
          },
        ],
      };
    },
  };

  const result = await new ContentReactAgent({
    model,
    modelConnectionId: "model-1",
    strategyId: "brief",
    strategyInstructions: "准确提交",
  }).produce(
    {
      identity: {
        id: "identity-1",
        name: "技术作者",
        positioning: "工程解释",
        audience: "开发者",
        tone: "清晰",
        revision: 1,
      },
      requestedTopic: "湿厕纸",
      requestedAt: "2026-08-04T00:00:00.000Z",
      materials: [
        {
          id: "material-long",
          mediaType: "webpage",
          title: "长句",
          content: sentence,
          retrievedAt: "2026-08-04T00:00:00.000Z",
          contentHash: "hash-long",
        },
        {
          id: "material-other",
          mediaType: "webpage",
          title: "无关",
          content: "今天天气晴朗，适合户外散步。",
          retrievedAt: "2026-08-04T00:00:00.000Z",
          contentHash: "hash-other",
        },
      ],
    },
    new TaskRunner(new MemoryTaskStore()).forJob("locate-mixed-agent"),
  );

  expect(calls).toBe(2);
  const observation = JSON.parse(locateObservation) as {
    result: {
      results: Array<{
        key: string;
        candidates: Array<{ excerpt: string }>;
        error?: string;
        hint?: string;
      }>;
    };
  };
  const byKey = Object.fromEntries(observation.result.results.map((item) => [item.key, item]));
  expect(byKey.matched?.candidates[0]?.excerpt).toBe(sentence);
  expect(byKey.matched?.error).toBeUndefined();
  expect(byKey.missing?.candidates).toEqual([]);
  expect(byKey.missing?.error).toContain("没有找到与查询足够相关的原文");
  expect(byKey.missing?.hint).toContain("不要重复相同的查询");
  expect(result.brief.evidence[0]?.locator).toEqual({ type: "text", excerpt: sentence });
});

test("fetch_url exposes preview metadata and lets the agent request built-in refetch", async () => {
  let receivedOptions: unknown;
  let fetchObservation = "";
  let calls = 0;
  const model: ChatClient = {
    async complete(input) {
      calls += 1;
      if (calls === 1) {
        return {
          content: "",
          toolCalls: [
            {
              id: "fetch-builtin",
              name: "fetch_url",
              arguments: JSON.stringify({
                url: "https://example.com/article",
                useBuiltIn: true,
              }),
            },
          ],
        };
      }
      fetchObservation =
        input.messages.find(
          (message) => message.role === "tool" && message.toolCallId === "fetch-builtin",
        )?.content ?? "";
      return {
        content: "",
        toolCalls: [
          {
            id: "submit-builtin",
            name: "submit_master_content",
            arguments: JSON.stringify({
              topic: "Agent",
              angle: "工程影响",
              synopsis: "解释抓取判断",
              thesis: "由 agent 判断抓取质量",
              outline: ["抓取", "判断"],
              title: "Agent 如何判断抓取内容",
              digest: "解释 agent 自主决定是否重抓",
              bodyMarkdown: "短导航。[来源](evidence://evidence-1)",
              claims: [{ id: "claim-1", statement: "短导航", evidenceIds: ["evidence-1"] }],
              evidence: [
                {
                  id: "evidence-1",
                  statement: "短导航",
                  materialId: "material-thin",
                  locator: { type: "text", excerpt: "短导航" },
                },
              ],
            }),
          },
        ],
      };
    },
  };

  const result = await new ContentReactAgent({
    model,
    modelConnectionId: "model-1",
    strategyId: "brief",
    strategyInstructions: "自主判断",
    tools: [
      {
        id: "web",
        version: "1",
        capability: "fetch",
        async fetch(_url, _context, options) {
          receivedOptions = options;
          return [
            {
              id: "material-thin",
              mediaType: "webpage",
              title: "导航页",
              content: "短导航",
              retrievedAt: "2026-08-04T00:00:00.000Z",
              contentHash: "hash-thin",
            },
          ];
        },
      },
    ],
  }).produce(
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
      requestedAt: "2026-08-04T00:00:00.000Z",
    },
    new TaskRunner(new MemoryTaskStore()).forJob("fetch-builtin-agent"),
  );

  expect(calls).toBe(2);
  expect(receivedOptions).toEqual({ useBuiltIn: true });
  expect(fetchObservation).toContain('"contentLength":3');
  expect(fetchObservation).toContain('"preview":"短导航"');
  expect(result.article.source.title).toBe("Agent 如何判断抓取内容");
});

test("all-miss locate_material_quotes exposes structured failure guidance and repeat guard", async () => {
  let calls = 0;
  let observations: string[] = [];
  const model: ChatClient = {
    async complete(input) {
      calls += 1;
      const toolMessages = input.messages.filter((message) => message.role === "tool");
      if (toolMessages.length > 0) {
        observations = toolMessages.map((message) => message.content);
      }
      if (toolMessages.length < 3) {
        return {
          content: "",
          toolCalls: [
            {
              id: `locate-${calls}`,
              name: "locate_material_quotes",
              arguments: JSON.stringify({
                requests: [{ key: "missing", materialId: "material-other", query: "清洁效果" }],
              }),
            },
          ],
        };
      }
      return {
        content: "",
        toolCalls: [
          {
            id: "submit-1",
            name: "submit_master_content",
            arguments: JSON.stringify({
              topic: "天气",
              angle: "记录",
              synopsis: "记录天气",
              thesis: "今天天气晴朗",
              outline: ["天气"],
              title: "今天的天气记录",
              digest: "记录今天的天气情况",
              bodyMarkdown: "今天天气晴朗。[来源](evidence://evidence-1)",
              claims: [{ id: "claim-1", statement: "今天天气晴朗", evidenceIds: ["evidence-1"] }],
              evidence: [
                {
                  id: "evidence-1",
                  statement: "今天天气晴朗",
                  materialId: "material-other",
                  locator: { type: "text", excerpt: "今天天气晴朗" },
                },
              ],
            }),
          },
        ],
      };
    },
  };

  const result = await new ContentReactAgent({
    model,
    modelConnectionId: "model-1",
    strategyId: "brief",
    strategyInstructions: "准确提交",
    budget: { maxTurns: 6 },
  }).produce(
    {
      identity: {
        id: "identity-1",
        name: "技术作者",
        positioning: "工程解释",
        audience: "开发者",
        tone: "清晰",
        revision: 1,
      },
      requestedTopic: "天气",
      requestedAt: "2026-08-04T00:00:00.000Z",
      materials: [
        {
          id: "material-other",
          mediaType: "webpage",
          title: "天气",
          content: "今天天气晴朗，适合户外散步。",
          retrievedAt: "2026-08-04T00:00:00.000Z",
          contentHash: "hash-other",
        },
      ],
    },
    new TaskRunner(new MemoryTaskStore()).forJob("locate-all-miss-agent"),
  );

  expect(calls).toBe(4);
  const first = JSON.parse(observations[0]!) as Record<string, unknown>;
  expect(first).toMatchObject({ ok: false });
  expect(String(first.error)).toContain("没有找到与查询足够相关的原文");
  expect(String(first.hint)).toContain("不要重复相同的查询");
  const last = JSON.parse(observations.at(-1)!) as Record<string, unknown>;
  expect(last.repeated).toBe(true);
  expect(result.brief.evidence[0]?.id).toBe("evidence-1");
});

test("system prompt only instructs tools that are exposed (no search_web when ad-hoc search is disabled)", async () => {
  let systemPrompt = "";
  const model: ChatClient = {
    async complete(input) {
      systemPrompt = input.messages.find((message) => message.role === "system")?.content ?? "";
      return {
        content: "",
        toolCalls: [
          {
            id: "submit",
            name: "submit_master_content",
            arguments: JSON.stringify(submission("工具调用提高适应性")),
          },
        ],
      };
    },
  };

  await new ContentReactAgent({
    model,
    modelConnectionId: "model-1",
    strategyId: "brief",
    strategyInstructions: "准确提交",
    tools: [
      {
        id: "web",
        version: "1",
        capability: "fetch",
        async fetch() {
          return [];
        },
      },
      {
        id: "feed",
        version: "1",
        capability: "feed",
        async list() {
          return [];
        },
      },
    ],
  }).produce(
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
      requestedAt: "2026-08-04T00:00:00.000Z",
      materials: [
        {
          id: "material-1",
          mediaType: "webpage",
          title: "资料",
          content: "工具调用提高适应性",
          retrievedAt: "2026-08-04T00:00:00.000Z",
          contentHash: "hash",
        },
      ],
    },
    new TaskRunner(new MemoryTaskStore()).forJob("no-adhoc-search-agent"),
  );

  expect(systemPrompt).toContain("Agent");
  expect(systemPrompt).not.toContain("search_web");
  expect(systemPrompt).toContain("fetch_url");
  expect(systemPrompt).toContain("browse_feed");
});

test("repair_master_content deep-merges same-type locator patches so source/start/end are kept", async () => {
  let calls = 0;
  const model: ChatClient = {
    async complete() {
      calls += 1;
      const call =
        calls === 1
          ? {
              id: "submit-1",
              name: "submit_master_content",
              arguments: JSON.stringify({
                topic: "Agent",
                angle: "工程影响",
                synopsis: "解释变化",
                thesis: "工具调用提高适应性",
                outline: ["变化", "影响"],
                title: "Agent 工具调用意味着什么",
                digest: "解释新的内容生产方式",
                bodyMarkdown: "工具调用提高适应性。",
                claims: [{ id: "claim-1", statement: "提高适应性", evidenceIds: ["evidence-1"] }],
                evidence: [
                  {
                    id: "evidence-1",
                    statement: "工具调用提高适应性",
                    materialId: "material-1",
                    locator: { type: "text", source: "content", start: 0, end: 9 },
                  },
                ],
              }),
            }
          : {
              id: "repair-1",
              name: "repair_master_content",
              arguments: JSON.stringify({
                bodyMarkdown: "工具调用提高适应性。[来源](evidence://evidence-1)",
                evidence: [{ id: "evidence-1", locator: { type: "text", start: 0, end: 9 } }],
              }),
            };
      return { content: "", toolCalls: [call] };
    },
  };

  const result = await new ContentReactAgent({
    model,
    modelConnectionId: "model-1",
    strategyId: "brief",
    strategyInstructions: "准确提交",
  }).produce(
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
      requestedAt: "2026-08-04T00:00:00.000Z",
      materials: [
        {
          id: "material-1",
          mediaType: "webpage",
          title: "资料",
          content: "工具调用提高适应性，并且降低成本。",
          retrievedAt: "2026-08-04T00:00:00.000Z",
          contentHash: "hash",
        },
      ],
    },
    new TaskRunner(new MemoryTaskStore()).forJob("deep-merge-locator-agent"),
  );

  expect(calls).toBe(2);
  expect(result.brief.evidence[0]?.locator).toEqual({
    type: "text",
    excerpt: "工具调用提高适应性",
  });
});

test("repair_master_content can delete invalid evidence via removeEvidenceIds", async () => {
  let calls = 0;
  let repairSchema = "";
  const model: ChatClient = {
    async complete(input) {
      calls += 1;
      repairSchema =
        JSON.stringify(
          input.tools?.find((tool) => tool.name === "repair_master_content")?.inputSchema,
        ) ?? repairSchema;
      const call =
        calls === 1
          ? {
              id: "submit-1",
              name: "submit_master_content",
              arguments: JSON.stringify({
                ...submission("工具调用提高适应性"),
                evidence: [
                  {
                    id: "evidence-1",
                    statement: "工具调用提高适应性",
                    materialId: "material-1",
                    locator: { type: "text", excerpt: "工具调用提高适应性" },
                  },
                  {
                    id: "evidence-2",
                    statement: "编造的证据",
                    materialId: "material-1",
                    locator: { type: "text", excerpt: "完全不存在的摘录" },
                  },
                ],
              }),
            }
          : {
              id: "repair-delete",
              name: "repair_master_content",
              arguments: JSON.stringify({ removeEvidenceIds: ["evidence-2"] }),
            };
      return { content: "", toolCalls: [call] };
    },
  };

  const result = await new ContentReactAgent({
    model,
    modelConnectionId: "model-1",
    strategyId: "brief",
    strategyInstructions: "准确提交",
  }).produce(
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
      requestedAt: "2026-08-04T00:00:00.000Z",
      materials: [
        {
          id: "material-1",
          mediaType: "webpage",
          title: "资料",
          content: "工具调用提高适应性",
          retrievedAt: "2026-08-04T00:00:00.000Z",
          contentHash: "hash",
        },
      ],
    },
    new TaskRunner(new MemoryTaskStore()).forJob("remove-evidence-agent"),
  );

  expect(calls).toBe(2);
  expect(repairSchema).toContain("removeEvidenceIds");
  expect(result.brief.evidence.map((item) => item.id)).toEqual(["evidence-1"]);
});

test("read_material_content reads content or transcript and falls back when content is empty", async () => {
  const longTranscript = "只有转录内容TEXT".repeat(60);
  const observations = new Map<string, string>();
  const model: ChatClient = {
    async complete(input) {
      for (const message of input.messages) {
        if (message.role === "tool" && message.toolCallId) {
          observations.set(message.toolCallId, message.content);
        }
      }
      const callById = (id: string) => observations.has(id);
      const nextCall = !callById("read-default")
        ? {
            id: "read-default",
            name: "read_material_content",
            arguments: JSON.stringify({ materialId: "material-both" }),
          }
        : !callById("read-transcript")
          ? {
              id: "read-transcript",
              name: "read_material_content",
              arguments: JSON.stringify({
                materialId: "material-both",
                source: "transcript",
              }),
            }
          : !callById("read-empty")
            ? {
                id: "read-empty",
                name: "read_material_content",
                arguments: JSON.stringify({ materialId: "material-empty", maxChars: 500 }),
              }
            : !callById("list-materials")
              ? {
                  id: "list-materials",
                  name: "read_workspace_materials",
                  arguments: "{}",
                }
              : {
                  id: "submit",
                  name: "submit_master_content",
                  arguments: JSON.stringify({
                    ...submission("正文内容ABC"),
                    bodyMarkdown: "正文内容ABC。[来源](evidence://evidence-1)",
                    claims: [
                      { id: "claim-1", statement: "正文内容ABC", evidenceIds: ["evidence-1"] },
                    ],
                    evidence: [
                      {
                        id: "evidence-1",
                        statement: "正文内容ABC",
                        materialId: "material-both",
                        locator: { type: "text", excerpt: "正文内容ABC" },
                      },
                    ],
                  }),
                };
      return { content: "", toolCalls: [nextCall] };
    },
  };

  const result = await new ContentReactAgent({
    model,
    modelConnectionId: "model-1",
    strategyId: "brief",
    strategyInstructions: "准确提交",
  }).produce(
    {
      identity: {
        id: "identity-1",
        name: "技术作者",
        positioning: "工程解释",
        audience: "开发者",
        tone: "清晰",
        revision: 1,
      },
      requestedTopic: "转录",
      requestedAt: "2026-08-04T00:00:00.000Z",
      materials: [
        {
          id: "material-both",
          mediaType: "webpage",
          title: "双文本文档",
          content: "正文内容ABC",
          transcript: "转录内容XYZ",
          retrievedAt: "2026-08-04T00:00:00.000Z",
          contentHash: "hash-both",
        },
        {
          id: "material-empty",
          mediaType: "audio",
          title: "纯转录材料",
          content: "",
          transcript: longTranscript,
          retrievedAt: "2026-08-04T00:00:00.000Z",
          contentHash: "hash-empty",
        },
      ],
    },
    new TaskRunner(new MemoryTaskStore()).forJob("material-window-agent"),
  );

  type ToolResult = { result: Record<string, unknown> };
  const readDefault = JSON.parse(observations.get("read-default")!) as ToolResult;
  expect(readDefault.result).toMatchObject({
    source: "content",
    content: "正文内容ABC",
    transcript: null,
    totalLength: 7,
    truncated: false,
  });
  const readTranscript = JSON.parse(observations.get("read-transcript")!) as ToolResult;
  expect(readTranscript.result).toMatchObject({
    source: "transcript",
    content: null,
    transcript: "转录内容XYZ",
    totalLength: 7,
  });
  const readEmpty = JSON.parse(observations.get("read-empty")!) as ToolResult;
  expect(readEmpty.result).toMatchObject({
    source: "transcript",
    content: null,
    transcript: longTranscript.slice(0, 500),
    contentLength: 0,
    transcriptLength: longTranscript.length,
    totalLength: longTranscript.length,
    truncated: true,
    nextOffset: 500,
  });
  const summaries = JSON.parse(observations.get("list-materials")!) as ToolResult;
  const summaryList = summaries.result as unknown as Array<Record<string, unknown>>;
  const emptySummary = summaryList.find((item) => item.id === "material-empty");
  expect(emptySummary).toMatchObject({
    contentLength: 0,
    transcriptLength: longTranscript.length,
    preview: `${longTranscript.slice(0, 500)}…`,
    truncated: true,
  });
  const bothSummary = summaryList.find((item) => item.id === "material-both");
  expect(bothSummary?.preview).toBe("正文内容ABC");
  expect(result.brief.evidence[0]?.locator).toEqual({
    type: "text",
    excerpt: "正文内容ABC",
  });
});

function quoteMaterial(content: string, transcript?: string): MaterialSnapshot {
  return {
    id: "material-quote",
    mediaType: "webpage",
    title: "检索测试",
    content,
    ...(transcript ? { transcript } : {}),
    retrievedAt: "2026-08-04T00:00:00.000Z",
    contentHash: "hash-quote",
  };
}

test("locateQuoteCandidates finds the relevant sentence in a long document with exact offsets", () => {
  const irrelevant = Array.from(
    { length: 80 },
    (_, index) =>
      `第${index + 1}段内容讨论的是完全不同的主题，例如城市交通、园林设计与海洋生态观察。`,
  ).join("\n");
  const target = "在新能源汽车的电池回收体系中，梯次利用可以显著降低储能系统的全生命周期成本。";
  const content = `${irrelevant}\n${target}\n${irrelevant}`;
  const candidates = locateQuoteCandidates(quoteMaterial(content), "梯次利用 全生命周期成本");
  expect(candidates[0]?.excerpt).toBe(target);
  expect(candidates[0]?.source).toBe("content");
  expect(content.slice(candidates[0]!.start, candidates[0]!.end)).toBe(target);
});

test("locateQuoteCandidates favors repeated query terms and length-normalizes long segments", () => {
  // Query terms appear as separate bigrams (not the contiguous phrase "向量检索"), so BM25
  // scoring — not the exact-substring shortcut — decides the ranking.
  const repeated = "全文检索与全文检索结合，让语义向量上的全文检索可以提升召回率。";
  const focused = "全文检索需要语义向量来提升结果相关性。";
  const diluted = `全文检索${"以及多种无关的说明文字和额外背景描述".repeat(8)}，语义向量。`;
  const content = `${repeated}\n${focused}\n${diluted}`;
  const candidates = locateQuoteCandidates(quoteMaterial(content), "向量检索");
  expect(candidates[0]?.excerpt).toBe(repeated);
  expect(candidates.some((candidate) => candidate.excerpt === focused)).toBe(true);
  expect(candidates.some((candidate) => candidate.excerpt === diluted)).toBe(false);
  for (const candidate of candidates) {
    expect(content.slice(candidate.start, candidate.end)).toBe(candidate.excerpt);
  }
});

test("locateQuoteCandidates matches short CJK keywords in long sentences", () => {
  const sentence =
    "日常护理里，很多人只关注擦得干不干净，却忽略了过度摩擦带来的刺激，其实温水轻柔清洁配合及时擦干，往往比反复用力擦拭更能维持局部皮肤的舒适状态，长期坚持对保持清爽和整体效果也有帮助。";
  const candidates = locateQuoteCandidates(quoteMaterial(sentence), "清洁效果");
  expect(candidates[0]?.excerpt).toBe(sentence);
  expect(candidates[0]?.start).toBe(0);
  expect(candidates[0]?.end).toBe(sentence.length);
});

test("locateQuoteCandidates keeps exact substring matching across transcript offsets", () => {
  const content = "无关内容：本文讲的是园艺修剪技巧与季节安排。";
  const transcript = "大家好，今天我们讨论如何通过缓存分层降低尾延迟。";
  const candidates = locateQuoteCandidates(
    quoteMaterial(content, transcript),
    "缓存分层降低尾延迟",
  );
  expect(candidates[0]?.source).toBe("transcript");
  expect(candidates[0]?.excerpt).toBe(transcript);
  expect(transcript.slice(candidates[0]!.start, candidates[0]!.end)).toBe(candidates[0]!.excerpt);
});

test("locateQuoteCandidates avoids false positives for unrelated queries", () => {
  const content = "今天天气晴朗，适合户外散步。\n傍晚可以去公园看看夕阳。";
  expect(locateQuoteCandidates(quoteMaterial(content), "清洁效果")).toEqual([]);
  expect(locateQuoteCandidates(quoteMaterial(content), "quantum entanglement")).toEqual([]);
  expect(locateQuoteCandidates(quoteMaterial(content), "清")).toEqual([]);
});
