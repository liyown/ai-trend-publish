import { expect, test } from "vite-plus/test";
import type { ChatArtifact } from "./types.ts";
import { splitStreamDelta } from "#components/product/chatbot/chat-delta-presenter.ts";
import { previewChatArtifact } from "./chatbots.ts";

test("large ChatBot stream deltas are split without changing their content", () => {
  const source = `${"参数".repeat(30)}\ud83d\ude00${"内容".repeat(30)}`;
  const chunks = splitStreamDelta(source);

  expect(chunks.length).toBeGreaterThan(1);
  expect(chunks.join("")).toBe(source);
  expect(chunks.every((chunk) => !/[\ud800-\udbff]$/.test(chunk))).toBe(true);
});

test("template preview streams real progress before returning the artifact", async () => {
  const originalFetch = globalThis.fetch;
  const artifact = { id: "artifact-preview" } as ChatArtifact;
  const progress: string[] = [];
  globalThis.fetch = async () =>
    new Response(
      [
        `data: ${JSON.stringify({
          type: "progress",
          progress: { stage: "planning", label: "正在分析文章并规划微信排版" },
        })}\n\n`,
        `data: ${JSON.stringify({ type: "completed", artifact })}\n\n`,
      ].join(""),
      { headers: { "Content-Type": "text/event-stream; charset=utf-8" } },
    );

  try {
    const result = await previewChatArtifact("session-1", artifact.id, "package-1", {
      onProgress: (item) => progress.push(item.label),
    });

    expect(progress).toEqual(["正在分析文章并规划微信排版"]);
    expect(result.artifact).toEqual(artifact);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
