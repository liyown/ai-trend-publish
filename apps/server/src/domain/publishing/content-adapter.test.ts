import { expect, test } from "vitest";
import {
  ArticleDocumentSchemaVersion,
  ArticleSchemaVersion,
  ArticleSourceFormat,
  type ContentPackage,
} from "@trendpublish/contracts";
import type { ChatClient } from "#connectors";
import { adaptContentForWritingStyle } from "./content-adapter.ts";
import { findBuiltInWritingStyle } from "./writing-styles.ts";

const style = findBuiltInWritingStyle("preset:xiaohongshu-card")!;

function samplePackage(): ContentPackage {
  return {
    schemaVersion: ArticleSchemaVersion.ContentPackage,
    id: "content_adapt_test",
    checksum: "a".repeat(64),
    source: {
      format: ArticleSourceFormat.Markdown,
      title: "新的编译管线将构建耗时降低了 40%",
      digest: "从工程角度拆解这次构建性能升级。",
      bodyMarkdown:
        "团队在最新基准中确认，新的编译管线将构建耗时降低了 40%。[来源](evidence://e-1)\n\n工程团队需要同步调整缓存目录配置。",
    },
    document: {
      schemaVersion: ArticleDocumentSchemaVersion.Current,
      title: "新的编译管线将构建耗时降低了 40%",
      digest: "从工程角度拆解这次构建性能升级。",
      root: {
        id: "node:root",
        type: "root",
        children: [
          {
            id: "node:p-1",
            type: "paragraph",
            children: [
              { type: "text", text: "团队在最新基准中确认，新的编译管线将构建耗时降低了 40%。" },
              { type: "citation", evidenceId: "e-1", label: "来源" },
            ],
          },
        ],
      },
    },
    evidence: [
      {
        id: "e-1",
        statement: "新的编译管线将构建耗时降低了 40%",
        materialId: "mat-1",
        locator: { type: "text", excerpt: "新的编译管线将构建耗时降低了 40%" },
      },
    ],
    materials: [
      {
        id: "mat-1",
        mediaType: "webpage",
        title: "发布日志",
        sourceUrl: "https://example.com/release",
        content: "新的编译管线将构建耗时降低了 40%",
        retrievedAt: "2026-08-04T00:00:00.000Z",
        contentHash: "hash-1",
      },
    ],
    assets: [],
    identity: {
      id: "identity-1",
      name: "工程观察",
      positioning: "克制专业的软件工程解读",
      audience: "研发工程师",
      tone: "严谨清晰",
      revision: 1,
    },
    build: {
      sourceHash: "b".repeat(64),
      compilerVersion: "1",
    },
    quality: {
      reportId: "quality_1",
      policyVersion: "content-plan:plan-1@1",
      warnings: [],
    },
    origin: {
      jobId: "job-1",
      planId: "plan-1",
      planRevision: 1,
    },
    createdAt: "2026-08-04T00:00:00.000Z",
  };
}

test("adapts content to WritingStyle while preserving frozen evidence citations", async () => {
  const model: ChatClient = {
    async complete() {
      return {
        content: "",
        toolCalls: [
          {
            id: "adapt-1",
            name: "submit_adapted_content",
            arguments: JSON.stringify({
              title: "构建快了 40%！新管线实测看点",
              digest: "3 分钟看懂新编译管线的核心提速与缓存调整。",
              bodyMarkdown:
                "✨ 重点先说：新编译管线把构建耗时直接打下来 40%！[来源](evidence://e-1)\n\n- 第一步：检查 CI 缓存目录\n- 第二步：观察冷启动耗时变化",
            }),
          },
        ],
      };
    },
  };

  const result = await adaptContentForWritingStyle({
    contentPackage: samplePackage(),
    writingStyle: style,
    model,
    signal: new AbortController().signal,
    traceId: "job-adapt",
    taskId: "adapt",
  });

  expect(result.adaptation.styleId).toBe(style.id);
  expect(result.adaptation.styleName).toBe(style.name);
  expect(result.source.title).toBe("构建快了 40%！新管线实测看点");
  expect(result.document.title).toBe("构建快了 40%！新管线实测看点");
  expect(JSON.stringify(result.document)).toContain('"evidenceId":"e-1"');
});

test("injects writing style samples as few-shot voice anchors", async () => {
  let sawSamples = false;
  let sawDirective = false;
  const model: ChatClient = {
    async complete(input) {
      const user = input.messages.find((message) => message.role === "user");
      sawSamples =
        typeof user?.content === "string" &&
        user.content.includes("voiceSamples") &&
        user.content.includes("样文锚点文本");
      sawDirective = input.messages.some(
        (message) => message.role === "system" && message.content.includes("voiceSamples"),
      );
      return {
        content: "",
        toolCalls: [
          {
            id: "adapt-samples",
            name: "submit_adapted_content",
            arguments: JSON.stringify({
              title: "构建快了 40%！",
              digest: "速览",
              bodyMarkdown: "新管线降耗 40%。[来源](evidence://e-1)",
            }),
          },
        ],
      };
    },
  };

  await adaptContentForWritingStyle({
    contentPackage: samplePackage(),
    writingStyle: { ...style, samples: [{ title: "旧文", text: "样文锚点文本" }] },
    model,
    signal: new AbortController().signal,
    traceId: "job-adapt",
    taskId: "adapt",
  });

  expect(sawSamples).toBe(true);
  expect(sawDirective).toBe(true);
});

test("retries with compiler feedback when first adaptation drops or hallucinates citations", async () => {
  let calls = 0;
  let receivedErrorFeedback = false;
  const model: ChatClient = {
    async complete(input) {
      calls += 1;
      receivedErrorFeedback ||= input.messages.some(
        (message) => message.role === "tool" && message.content.includes("不存在的证据"),
      );
      return {
        content: "",
        toolCalls: [
          {
            id: `adapt-${calls}`,
            name: "submit_adapted_content",
            arguments: JSON.stringify(
              calls === 1
                ? {
                    title: "构建快了 40%！",
                    digest: "速览",
                    bodyMarkdown: "新管线降耗 40%。[来源](evidence://hallucinated)",
                  }
                : {
                    title: "构建快了 40%！",
                    digest: "速览",
                    bodyMarkdown: "新管线降耗 40%。[来源](evidence://e-1)",
                  },
            ),
          },
        ],
      };
    },
  };

  const result = await adaptContentForWritingStyle({
    contentPackage: samplePackage(),
    writingStyle: style,
    model,
    signal: new AbortController().signal,
    traceId: "job-adapt-retry",
    taskId: "adapt",
  });

  expect(calls).toBe(2);
  expect(receivedErrorFeedback).toBe(true);
  expect(result.source.bodyMarkdown).toContain("evidence://e-1");
});

test("rejects adaptation when citations are persistently dropped", async () => {
  const model: ChatClient = {
    async complete() {
      return {
        content: "",
        toolCalls: [
          {
            id: "adapt-bad",
            name: "submit_adapted_content",
            arguments: JSON.stringify({
              title: "构建快了 40%",
              digest: "速览",
              bodyMarkdown: "没有保留任何证据标记的改写正文。",
            }),
          },
        ],
      };
    },
  };

  await expect(
    adaptContentForWritingStyle({
      contentPackage: samplePackage(),
      writingStyle: style,
      model,
      signal: new AbortController().signal,
      traceId: "job-adapt-fail",
      taskId: "adapt",
    }),
  ).rejects.toThrow("必须保留对应事实的 [来源](evidence://证据ID) 标记");
});

test("requires every original cited evidence ID and feeds missing IDs back", async () => {
  const pkg = samplePackage();
  pkg.evidence.push({
    id: "e-2",
    statement: "工程团队需要同步调整缓存目录配置",
    materialId: "mat-2",
    locator: { type: "text", excerpt: "工程团队需要同步调整缓存目录配置" },
  });
  pkg.materials.push({
    id: "mat-2",
    mediaType: "webpage",
    title: "配置说明",
    sourceUrl: "https://example.com/cache",
    content: "工程团队需要同步调整缓存目录配置。",
    retrievedAt: "2026-08-04T00:00:00.000Z",
    contentHash: "hash-2",
  });
  const paragraph = pkg.document.root.children[0] as {
    children: Array<Record<string, unknown>>;
  };
  paragraph.children.push({ type: "citation", evidenceId: "e-2", label: "来源" });

  let calls = 0;
  const feedback: string[] = [];
  const model: ChatClient = {
    async complete(input) {
      calls += 1;
      for (const message of input.messages) {
        if (message.role === "tool") feedback.push(message.content);
      }
      return {
        content: "",
        toolCalls: [
          {
            id: `adapt-set-${calls}`,
            name: "submit_adapted_content",
            arguments: JSON.stringify({
              title: "构建快了 40%！",
              digest: "速览",
              bodyMarkdown:
                calls === 1
                  ? "新编译管线降耗 40%。[来源](evidence://e-1)"
                  : "新编译管线降耗 40%。[来源](evidence://e-1)\n\n记得同步调整缓存目录。[来源](evidence://e-2)",
            }),
          },
        ],
      };
    },
  };

  const result = await adaptContentForWritingStyle({
    contentPackage: pkg,
    writingStyle: style,
    model,
    signal: new AbortController().signal,
    traceId: "job-adapt-set",
    taskId: "adapt",
  });

  expect(calls).toBe(2);
  expect(feedback.some((message) => message.includes("e-2"))).toBe(true);
  expect(result.source.bodyMarkdown).toContain("evidence://e-1");
  expect(result.source.bodyMarkdown).toContain("evidence://e-2");
});

test("rejects adaptation when any of the original cited evidence IDs is persistently missing", async () => {
  const pkg = samplePackage();
  pkg.evidence.push({
    id: "e-2",
    statement: "工程团队需要同步调整缓存目录配置",
    materialId: "mat-2",
    locator: { type: "text", excerpt: "工程团队需要同步调整缓存目录配置" },
  });
  pkg.materials.push({
    id: "mat-2",
    mediaType: "webpage",
    title: "配置说明",
    sourceUrl: "https://example.com/cache",
    content: "工程团队需要同步调整缓存目录配置。",
    retrievedAt: "2026-08-04T00:00:00.000Z",
    contentHash: "hash-2",
  });
  const paragraph = pkg.document.root.children[0] as {
    children: Array<Record<string, unknown>>;
  };
  paragraph.children.push({ type: "citation", evidenceId: "e-2", label: "来源" });

  const model: ChatClient = {
    async complete() {
      return {
        content: "",
        toolCalls: [
          {
            id: "adapt-missing-e2",
            name: "submit_adapted_content",
            arguments: JSON.stringify({
              title: "构建快了 40%！",
              digest: "速览",
              bodyMarkdown: "新编译管线降耗 40%。[来源](evidence://e-1)",
            }),
          },
        ],
      };
    },
  };

  await expect(
    adaptContentForWritingStyle({
      contentPackage: pkg,
      writingStyle: style,
      model,
      signal: new AbortController().signal,
      traceId: "job-adapt-missing-e2",
      taskId: "adapt",
    }),
  ).rejects.toThrow(/e-2/);
});
