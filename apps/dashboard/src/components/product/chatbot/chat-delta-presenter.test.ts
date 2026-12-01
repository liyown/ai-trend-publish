import { expect, test } from "vite-plus/test";
import type { ChatTurnStreamEvent } from "#platform/api/types.ts";
import { ChatDeltaPresenter } from "./chat-delta-presenter.ts";

test("Chat delta presenter expands a large Unicode delta without corruption", async () => {
  const received: ChatTurnStreamEvent[] = [];
  const delta = `开始${"内容".repeat(60)}🙂结束`;
  const presenter = new ChatDeltaPresenter((event) => {
    received.push(event);
  });

  await presenter.present({
    type: "model.delta",
    turnId: "turn-1",
    modelCallId: "model-1",
    round: 1,
    delta,
    accumulatedCharacters: delta.length,
  });

  expect(received.length).toBeGreaterThan(1);
  expect(received.map((event) => (event.type === "model.delta" ? event.delta : "")).join("")).toBe(
    delta,
  );
  expect(received.at(-1)).toMatchObject({ accumulatedCharacters: delta.length });
});

test("Chat delta presenter emits burst content immediately when motion is reduced", async () => {
  const received: ChatTurnStreamEvent[] = [];
  const delta = "x".repeat(200);
  const presenter = new ChatDeltaPresenter(
    (event) => {
      received.push(event);
    },
    () => true,
  );

  await presenter.present({
    type: "model.delta",
    turnId: "turn-1",
    modelCallId: "model-1",
    round: 1,
    delta,
    accumulatedCharacters: delta.length,
  });

  expect(received).toHaveLength(1);
  expect(received[0]).toMatchObject({ delta });
});

test("Chat delta presenter keeps terminal events behind the active presentation buffer", async () => {
  const received: string[] = [];
  const presenter = new ChatDeltaPresenter((event) => {
    received.push(event.type);
  });
  const delta = "x".repeat(160);

  const presenting = presenter.present({
    type: "tool_call.delta",
    turnId: "turn-1",
    modelCallId: "model-1",
    round: 1,
    callIndex: 0,
    callId: "call-1",
    name: "ask_user",
    delta,
    accumulatedArguments: delta,
  });
  const terminal = presenter.present({
    type: "stream.error",
    turnId: "turn-1",
    error: { code: "connection_interrupted", message: "断开", retryable: true },
  });
  await Promise.all([presenting, terminal]);

  expect(received.at(-1)).toBe("stream.error");
  expect(received.filter((type) => type === "tool_call.delta").length).toBeGreaterThan(1);
});
