import { expect, test } from "vite-plus/test";
import { splitStreamDelta } from "./chatbots.ts";

test("large ChatBot stream deltas are split without changing their content", () => {
  const source = `${"参数".repeat(30)}\ud83d\ude00${"内容".repeat(30)}`;
  const chunks = splitStreamDelta(source);

  expect(chunks.length).toBeGreaterThan(1);
  expect(chunks.join("")).toBe(source);
  expect(chunks.every((chunk) => !/[\ud800-\udbff]$/.test(chunk))).toBe(true);
});
