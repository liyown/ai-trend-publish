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
