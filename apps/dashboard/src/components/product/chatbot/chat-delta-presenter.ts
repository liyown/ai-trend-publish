import type { ChatTurnStreamEvent } from "#platform/api/types.ts";

const CHUNK_SIZE = 48;

export class ChatDeltaPresenter {
  private pending = Promise.resolve();

  constructor(
    private readonly emit: (event: ChatTurnStreamEvent) => void | Promise<void>,
    private readonly immediate: () => boolean = () => false,
  ) {}

  present(event: ChatTurnStreamEvent): Promise<void> {
    const delivery = this.pending.then(() => this.deliver(event));
    this.pending = delivery.catch(() => undefined);
    return delivery;
  }

  private async deliver(event: ChatTurnStreamEvent): Promise<void> {
    if (event.type !== "model.delta" && event.type !== "tool_call.delta") {
      await this.emit(event);
      return;
    }
    const chunks = splitStreamDelta(event.delta);
    if (chunks.length === 1 || this.immediate()) {
      await this.emit(event);
      return;
    }
    let consumed = 0;
    for (const [index, chunk] of chunks.entries()) {
      if (index > 0 && this.immediate()) {
        await this.emit(withDelta(event, event.delta.slice(consumed), event.delta.length));
        return;
      }
      consumed += chunk.length;
      await this.emit(withDelta(event, chunk, consumed));
      if (index < chunks.length - 1) await nextFrame();
    }
  }
}

function withDelta(
  event: Extract<ChatTurnStreamEvent, { type: "model.delta" | "tool_call.delta" }>,
  delta: string,
  consumed: number,
): ChatTurnStreamEvent {
  if (event.type === "model.delta") {
    return {
      ...event,
      delta,
      accumulatedCharacters: event.accumulatedCharacters - event.delta.length + consumed,
    };
  }
  return {
    ...event,
    delta,
    accumulatedArguments:
      event.accumulatedArguments.slice(0, event.accumulatedArguments.length - event.delta.length) +
      event.delta.slice(0, consumed),
  };
}

export function splitStreamDelta(value: string): string[] {
  if (value.length <= CHUNK_SIZE) return [value];
  const chunks: string[] = [];
  for (let start = 0; start < value.length; ) {
    let end = Math.min(start + CHUNK_SIZE, value.length);
    const last = value.charCodeAt(end - 1);
    if (end < value.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
    chunks.push(value.slice(start, end));
    start = end;
  }
  return chunks;
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 12));
}
