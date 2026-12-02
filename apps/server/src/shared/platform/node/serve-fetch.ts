import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

export interface ServeFetchOptions {
  port: number;
  hostname?: string;
}

export function serveFetch(
  options: ServeFetchOptions,
  handler: (request: Request) => Response | Promise<Response>,
) {
  const server = createServer(async (incoming, outgoing) => {
    const abortController = new AbortController();
    const abort = () => {
      if (!abortController.signal.aborted) abortController.abort();
    };
    const onOutgoingClose = () => {
      if (!outgoing.writableEnded) abort();
    };
    incoming.on("aborted", abort);
    outgoing.on("close", onOutgoingClose);

    try {
      const request = toFetchRequest(incoming, options, abortController.signal);
      const response = await handler(request);
      if (outgoing.destroyed || outgoing.writableEnded) {
        await response.body?.cancel().catch(() => undefined);
        return;
      }
      await writeFetchResponse(outgoing, response, abortController.signal);
    } catch (error) {
      if (!abortController.signal.aborted) {
        console.error("[serve-fetch] request failed", error);
      }
      if (!outgoing.headersSent && !outgoing.writableEnded) {
        outgoing.statusCode = 500;
        outgoing.setHeader("Content-Type", "application/json");
        outgoing.end(JSON.stringify({ error: "Internal Server Error" }));
      } else if (!outgoing.writableEnded && !outgoing.destroyed) {
        outgoing.end();
      }
    } finally {
      incoming.off("aborted", abort);
      outgoing.off("close", onOutgoingClose);
    }
  });

  server.listen(options.port, options.hostname ?? "0.0.0.0");
  return server;
}

function toFetchRequest(
  incoming: IncomingMessage,
  options: ServeFetchOptions,
  signal: AbortSignal,
): Request {
  const host = incoming.headers.host ?? `localhost:${options.port}`;
  const url = new URL(incoming.url ?? "/", `http://${host}`);
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers)) {
    if (Array.isArray(value)) {
      for (const item of value) headers.append(name, item);
    } else if (value !== undefined) {
      headers.set(name, value);
    }
  }

  const method = incoming.method ?? "GET";
  const hasBody = !["GET", "HEAD"].includes(method.toUpperCase());
  return new Request(url, {
    method,
    headers,
    signal,
    body: hasBody ? incoming : undefined,
    duplex: hasBody ? "half" : undefined,
  } as unknown as RequestInit & { duplex?: "half" });
}

async function writeFetchResponse(
  outgoing: ServerResponse,
  response: Response,
  signal: AbortSignal,
): Promise<void> {
  outgoing.statusCode = response.status;
  const setCookies =
    typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  response.headers.forEach((value, name) => {
    if (name.toLowerCase() === "set-cookie" && setCookies.length > 0) return;
    outgoing.setHeader(name, value);
  });
  if (setCookies.length > 0) {
    outgoing.setHeader("set-cookie", setCookies);
  }

  if (!response.body) {
    outgoing.end();
    return;
  }

  const reader = response.body.getReader();
  const cancelReader = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", cancelReader, { once: true });
  outgoing.flushHeaders();

  try {
    while (true) {
      if (signal.aborted || outgoing.destroyed || outgoing.writableEnded) {
        await reader.cancel().catch(() => undefined);
        break;
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (signal.aborted || outgoing.destroyed || outgoing.writableEnded) {
        await reader.cancel().catch(() => undefined);
        break;
      }
      outgoing.write(value);
    }
    if (!outgoing.writableEnded && !outgoing.destroyed) {
      outgoing.end();
    }
  } finally {
    signal.removeEventListener("abort", cancelReader);
    reader.releaseLock();
  }
}
