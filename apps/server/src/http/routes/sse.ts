import type { SSEStreamingApi } from "hono/streaming";

/**
 * Holds an SSE connection open with periodic comment heartbeats until the client disconnects.
 * Hono's streamSSE owns the transport (framing, headers, abort); this only adds the idle keep-alive
 * that long-lived activity/event streams need so proxies do not drop an otherwise silent connection.
 */
export async function keepSseAlive(stream: SSEStreamingApi, intervalMs = 15_000): Promise<void> {
  while (!stream.aborted) {
    await stream.sleep(intervalMs);
    if (!stream.aborted) await stream.write(": heartbeat\n\n");
  }
}
