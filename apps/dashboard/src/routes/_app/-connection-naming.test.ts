import { expect, test } from "vitest";
import { suggestConnectionName } from "./-connection-naming.ts";

test("uses the connector name when it is unused", () => {
  expect(suggestConnectionName("MiniMax", ["OpenAI"])).toBe("MiniMax");
});

test("uses the smallest available suffix for repeated connectors", () => {
  expect(suggestConnectionName("MiniMax", ["MiniMax", "MiniMax 2", "MiniMax 4"])).toBe("MiniMax 3");
});

test("normalizes connection names before comparing them", () => {
  expect(suggestConnectionName("MiniMax", [" minimax ", "MINIMAX 2"])).toBe("MiniMax 3");
});
