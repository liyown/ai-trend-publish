import { expect, test } from "vitest";
import type { ChatClient } from "#connectors";
import { extractWritingStyle } from "./writing-style-extraction.ts";

const validExtraction = {
  name: "深巷口语技术评",
  description: "像朋友当面讲清楚一件技术事，短句、有转折、克制不浮夸。",
  rules: {
    register: "conversational",
    sentenceRhythm: "short",
    structure: "narrative",
    emojiDensity: "light",
    lengthTarget: "medium",
    titlePattern: "口语直给、带具体场景",
    guidance: "开头先抛一个读者会关心的具体问题，再慢慢拆解。",
  },
  samples: [{ title: "旧文一", text: "说白了，这次升级就是把两套链路并成一套。" }],
};

function modelReturning(payload: unknown): ChatClient {
  return {
    async complete() {
      return {
        content: "",
        toolCalls: [
          {
            id: "extract-1",
            name: "submit_extracted_style",
            arguments: JSON.stringify(payload),
          },
        ],
      };
    },
  };
}

test("extracts writing style rules and few-shot samples from reference articles", async () => {
  const result = await extractWritingStyle({
    samples: [{ text: "说白了，这次升级就是把两套链路并成一套。我们一步步看。" }],
    model: modelReturning(validExtraction),
    signal: new AbortController().signal,
    traceId: "job-extract",
  });

  expect(result.name).toBe("深巷口语技术评");
  expect(result.rules.register).toBe("conversational");
  expect(result.rules.sentenceRhythm).toBe("short");
  expect(result.samples[0]?.text).toContain("说白了");
});

test("rejects extraction output that violates the rules contract", async () => {
  await expect(
    extractWritingStyle({
      samples: [{ text: "样文" }],
      model: modelReturning({
        ...validExtraction,
        rules: { ...validExtraction.rules, register: "poetic" },
      }),
      signal: new AbortController().signal,
      traceId: "job-extract",
    }),
  ).rejects.toThrow(/不符合契约/);
});

test("rejects non-JSON extraction output", async () => {
  const model: ChatClient = {
    async complete() {
      return { content: "这不是 JSON" };
    },
  };
  await expect(
    extractWritingStyle({
      samples: [{ text: "样文" }],
      model,
      signal: new AbortController().signal,
      traceId: "job-extract",
    }),
  ).rejects.toThrow(/未返回有效 JSON/);
});

test("retries and rejects non-verbatim extracted samples with feedback", async () => {
  let calls = 0;
  let sawFeedback = false;
  const model: ChatClient = {
    async complete(input) {
      calls += 1;
      sawFeedback ||= input.messages.some(
        (message) =>
          message.role === "tool" &&
          typeof message.content === "string" &&
          message.content.includes("逐字"),
      );
      return {
        content: "",
        toolCalls: [
          {
            id: `extract-${calls}`,
            name: "submit_extracted_style",
            arguments: JSON.stringify(
              calls === 1
                ? {
                    ...validExtraction,
                    samples: [{ title: "改写", text: "这次升级把两条链路合二为一了。" }],
                  }
                : {
                    ...validExtraction,
                    samples: [
                      {
                        title: "原文",
                        text: "说白了，这次升级就是把两套链路并成一套。我们一步步看。",
                      },
                    ],
                  },
            ),
          },
        ],
      };
    },
  };

  const result = await extractWritingStyle({
    samples: [{ text: "说白了，这次升级就是把两套链路并成一套。\n\n我们一步步看。" }],
    model,
    signal: new AbortController().signal,
    traceId: "job-extract-verbatim-retry",
  });

  expect(calls).toBe(2);
  expect(sawFeedback).toBe(true);
  expect(result.samples[0]?.text).toContain("两套链路并成一套");
});

test("rejects extraction when samples remain non-verbatim after retry", async () => {
  const model = modelReturning({
    ...validExtraction,
    samples: [{ text: "模型自己编造的样文摘录。" }],
  });
  await expect(
    extractWritingStyle({
      samples: [{ text: "真实参考样文内容。" }],
      model,
      signal: new AbortController().signal,
      traceId: "job-extract-verbatim-reject",
    }),
  ).rejects.toThrow(/逐字/);
});
