import { sessionAuthStore } from "../storage/session-auth-store.ts";
import { ApiError, EventStreamError } from "./errors.ts";

/** A small incremental SSE parser that accepts LF, CRLF and CR line endings. */
export class SseParser {
  private line = "";
  private pendingCarriageReturn = false;
  private dataLines: string[] = [];

  constructor(private readonly onData: (data: string) => void) {}

  push(chunk: string): void {
    for (const character of chunk) {
      if (this.pendingCarriageReturn) {
        this.pendingCarriageReturn = false;
        this.finishLine();
        if (character === "\n") continue;
      }
      if (character === "\r") {
        this.pendingCarriageReturn = true;
      } else if (character === "\n") {
        this.finishLine();
      } else {
        this.line += character;
      }
    }
  }

  finish(): void {
    if (this.pendingCarriageReturn) {
      this.pendingCarriageReturn = false;
      this.finishLine();
    }
    // An event is dispatched only after a blank line. A partial frame at EOF is intentionally
    // ignored so that a truncated response cannot be mistaken for a complete runtime event.
  }

  private finishLine(): void {
    const line = this.line;
    this.line = "";
    if (!line) {
      if (this.dataLines.length) this.onData(this.dataLines.join("\n"));
      this.dataLines = [];
      return;
    }
    if (line.startsWith(":")) return;
    const separator = line.indexOf(":");
    const field = separator === -1 ? line : line.slice(0, separator);
    let value = separator === -1 ? "" : line.slice(separator + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "data") this.dataLines.push(value);
  }
}

export async function consumeSse(
  stream: ReadableStream<Uint8Array>,
  onData: (data: string) => unknown,
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const queued: string[] = [];
  const parser = new SseParser((data) => queued.push(data));
  const drain = async () => {
    for (const data of queued.splice(0)) await onData(data);
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (value) parser.push(decoder.decode(value, { stream: !done }));
      await drain();
      if (done) {
        parser.push(decoder.decode());
        parser.finish();
        await drain();
        return;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export function isEventStreamContentType(contentType: string | null): boolean {
  return contentType?.split(";", 1)[0]?.trim().toLowerCase() === "text/event-stream";
}

export interface EventStreamOptions<T> {
  signal: AbortSignal;
  lastEventId?: string;
  onOpen(): void;
  onEvent(event: T): void;
}

export async function openEventStream<T>(
  path: string,
  options: EventStreamOptions<T>,
): Promise<void> {
  const apiKey = sessionAuthStore.read();
  const headers = new Headers({ Authorization: `Bearer ${apiKey}`, Accept: "text/event-stream" });
  if (options.lastEventId) headers.set("Last-Event-ID", options.lastEventId);

  const response = await fetch(path, { headers, signal: options.signal });
  if (!response.ok) {
    throw new ApiError({
      message: `${response.status}`,
      status: response.status,
      statusText: response.statusText,
      path: response.url,
    });
  }
  if (!isEventStreamContentType(response.headers.get("content-type"))) {
    throw new EventStreamError("实时事件接口返回了无效的 Content-Type", false);
  }
  if (!response.body) {
    throw new EventStreamError("浏览器没有提供 SSE 响应流", false);
  }

  options.onOpen();
  await consumeSse(response.body, (data) => {
    options.onEvent(JSON.parse(data) as T);
  });
}
