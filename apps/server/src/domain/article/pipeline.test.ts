import { expect, test } from "vitest";
import { ArticleSchemaVersion, ArticleSourceFormat } from "@trendpublish/contracts";
import { MemoryTaskStore, TaskFingerprintConflictError, TaskRunner } from "#runtime";
import type { ArticleReactAgent } from "./extensions.ts";
import { ArticlePipeline, type ArticleExecutionPlan } from "./pipeline.ts";
import type { ArticleInput, EditorialBrief } from "./domain.ts";

const input: ArticleInput = {
  identity: {
    id: "identity-1",
    name: "技术观察",
    positioning: "解释基础设施变化",
    audience: "软件工程师",
    tone: "冷静专业",
    revision: 1,
  },
  requestedAt: "2026-07-18T00:00:00.000Z",
};

const brief: EditorialBrief = {
  topic: "公开测试",
  angle: "分析真实变化",
  rationale: "读者需要理解影响",
  thesis: "公开测试降低了采用门槛",
  outline: ["发生了什么", "为什么重要"],
  materials: [
    {
      id: "material-1",
      mediaType: "webpage",
      title: "资料",
      content: "产品已经进入公开测试阶段。",
      retrievedAt: "2026-07-18T00:00:00.000Z",
      contentHash: "material-hash",
    },
  ],
  evidence: [
    {
      id: "evidence-1",
      statement: "产品已经进入公开测试阶段",
      materialId: "material-1",
      locator: { type: "text", excerpt: "产品已经进入公开测试阶段" },
    },
  ],
  gaps: [],
};

test("pipeline runs the ReAct agent and checkpoints compilation and packaging", async () => {
  const store = new MemoryTaskStore();
  const pipeline = new ArticlePipeline({ now: fixedNow, idFactory: sequentialIds() });
  const result = await pipeline.run({
    input,
    plan: plan(),
    task: new TaskRunner(store, { now: fixedNow }).forJob("article-happy"),
  });

  expect(result.kind).toBe("content-package");
  expect(result.contentPackage.schemaVersion).toBe("content-package.v5");
  expect(result.contentPackage.source.title).toBe("公开测试意味着什么");
  expect(result.contentPackage.document.title).toBe("公开测试意味着什么");
  expect(result.contentPackage.assets).toEqual([]);
  expect(result.contentPackage.id.startsWith("content_")).toBe(true);
  expect(result.contentPackage.checksum.length).toBe(64);

  const taskIds = (await store.list("article-happy")).map((record) => record.taskId);
  expect(taskIds).toContain("build/compiler");
  expect(taskIds).toContain("build/package");
});

test("blocking compiler diagnostics prevent building a content package", async () => {
  const pipeline = new ArticlePipeline({ now: fixedNow, idFactory: sequentialIds() });
  await expect(
    pipeline.run({
      input,
      plan: plan({
        agent: makeAgent({
          bodyMarkdown:
            "<script>alert(1)</script>\n\n产品已经进入公开测试阶段。[来源](evidence://evidence-1)",
        }),
      }),
      task: new TaskRunner(new MemoryTaskStore(), { now: fixedNow }).forJob("article-blocker"),
    }),
  ).rejects.toThrow("文章来源不能包含原始 HTML");
});

test("plan revision participates in every pipeline checkpoint fingerprint", async () => {
  const store = new MemoryTaskStore();
  const pipeline = new ArticlePipeline({ now: fixedNow, idFactory: sequentialIds() });
  const task = new TaskRunner(store, { now: fixedNow }).forJob("article-plan-revision");
  await pipeline.run({ input, plan: plan(), task });

  await expect(
    pipeline.run({ input, plan: { ...plan(), revision: 2 }, task }),
  ).rejects.toBeInstanceOf(TaskFingerprintConflictError);
});

function makeAgent(overrides: { title?: string; bodyMarkdown?: string } = {}): ArticleReactAgent {
  const title = overrides.title ?? "公开测试意味着什么";
  const bodyMarkdown =
    overrides.bodyMarkdown ?? "产品已经进入公开测试阶段。[来源](evidence://evidence-1)";
  return {
    async produce() {
      return {
        master: {
          schemaVersion: ArticleSchemaVersion.MasterContent,
          topic: brief.topic,
          angle: brief.angle,
          synopsis: brief.rationale,
          narrativeMarkdown: bodyMarkdown,
          claims: [{ id: "claim-1", statement: "产品进入公开测试", evidenceIds: ["evidence-1"] }],
          requestedModalities: [],
          agent: { strategyId: "daily-brief", modelConnectionId: "chat-1", maxTurns: 24 },
        },
        brief,
        article: {
          source: {
            format: ArticleSourceFormat.Markdown,
            title,
            digest: "解释变化",
            bodyMarkdown,
          },
          assetRequests: [],
        },
      };
    },
  };
}

function plan(overrides: Partial<ArticleExecutionPlan> = {}): ArticleExecutionPlan {
  return {
    id: "plan-1",
    revision: 1,
    agent: makeAgent(),
    ...overrides,
  };
}

function fixedNow(): Date {
  return new Date("2026-07-18T00:00:00.000Z");
}

function sequentialIds(): () => string {
  let value = 0;
  return () => `00000000-0000-4000-8000-${String((value += 1)).padStart(12, "0")}`;
}
