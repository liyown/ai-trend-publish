import { test } from "vitest";
import { deepStrictEqual, equal, rejects } from "./test-assert.ts";
import {
  buildConnectorRequest,
  ConnectorExecutor,
  FetchHttpTransport,
  HttpStreamResponse,
  resolveProxyEnvironment,
  type OperationEndEvent,
  type HttpTransport,
} from "./http.ts";
import { ConnectorError, ConnectorOutcome } from "./errors.ts";

test("request overrides merge JSON and credentials are applied last", () => {
  const request = buildConnectorRequest(
    {
      url: "https://api.example.com/chat?version=1",
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "base" },
      body: JSON.stringify({ model: "base", nested: { a: 1 }, items: [1, 2] }),
    },
    {
      headers: { "X-Tenant": "editorial" },
      query: { version: "2" },
      body: { nested: { b: 2 }, items: [3] },
    },
    { Authorization: "Bearer secret" },
  );

  equal(request.url, "https://api.example.com/chat?version=2");
  equal(request.headers?.Authorization, "Bearer secret");
  equal(request.headers?.["X-Tenant"], "editorial");
  equal(typeof request.body, "string");
  deepStrictEqual(JSON.parse(request.body as string), {
    model: "base",
    nested: { a: 1, b: 2 },
    items: [3],
  });
});

test("request overrides reject protected headers", async () => {
  for (const header of [
    "Authorization",
    "x-goog-api-key",
    "x-auth-token",
    "x-trendpublish-signature",
  ]) {
    await rejects(
      async () =>
        buildConnectorRequest(
          { url: "https://api.example.com" },
          { headers: { [header]: "unsafe" } },
        ),
      ConnectorError,
    );
  }
});

test("request overrides reject protected credential query parameters", async () => {
  for (const key of ["access_token", "secret", "appid", "api_key", "token", "sign"]) {
    await rejects(
      async () =>
        buildConnectorRequest(
          { url: "https://api.weixin.qq.com/cgi-bin/draft/add?access_token=real" },
          { query: { [key]: "injected" } },
        ),
      /保留查询参数/,
    );
  }
});

test("request overrides reject protected top-level body fields", async () => {
  await rejects(
    async () =>
      buildConnectorRequest(
        {
          url: "https://api.example.com/chat",
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: "base" }),
        },
        { body: { api_key: "injected" } },
      ),
    /保留请求体字段/,
  );
});

test("buffered requests apply a default timeout reported as an unknown outcome", async () => {
  const transport = new FetchHttpTransport(
    (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      }),
    20,
  );
  await rejects(
    () => transport.send({ url: "https://api.example.com/slow" }, {}),
    (error: unknown) => {
      equal(error instanceof ConnectorError, true);
      equal((error as ConnectorError).kind, "timeout");
      equal((error as ConnectorError).outcome, ConnectorOutcome.Unknown);
      return true;
    },
  );
});

test("body overrides only affect JSON object operations", () => {
  const bodyless = buildConnectorRequest(
    { url: "https://api.example.com/models", method: "GET" },
    { body: { temperature: 0.7 } },
  );
  equal(bodyless.body, undefined);

  const multipart = new FormData();
  multipart.set("file", new Blob(["image"]), "cover.jpg");
  const upload = buildConnectorRequest(
    { url: "https://api.example.com/upload", method: "POST", body: multipart },
    { body: { temperature: 0.7 } },
  );
  equal(upload.body, multipart);
});

test("executor always performs exactly one physical request", async () => {
  let calls = 0;
  const transport: HttpTransport = {
    async send() {
      calls += 1;
      throw new ConnectorError({ kind: "network", message: "offline", retryable: true });
    },
  };
  const executor = new ConnectorExecutor("test", "connection", transport);
  await rejects(
    () =>
      executor.send(
        { name: "image.generate", capability: "image" },
        { url: "https://api.example.com" },
      ),
    ConnectorError,
  );
  equal(calls, 1);
});

test("stream executor finalizes before transport EOF and ignores semantic cleanup cancellation", async () => {
  let sourceCancellations = 0;
  const operationEnds: OperationEndEvent[] = [];
  const executor = new ConnectorExecutor(
    "test",
    "connection",
    {
      send() {
        throw new Error("buffered request was not expected");
      },
      stream() {
        return Promise.resolve(
          new HttpStreamResponse(
            200,
            new Headers({ "content-type": "text/event-stream" }),
            new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode("first"));
              },
              cancel() {
                sourceCancellations += 1;
              },
            }),
          ),
        );
      },
    },
    { onOperationEnd: (event) => operationEnds.push(event) },
  );

  const response = await executor.stream(
    { name: "chat.complete", capability: "chat" },
    { url: "https://api.example.com/chat" },
  );
  equal(operationEnds.length, 0);

  const reader = response.body.getReader();
  equal(new TextDecoder().decode((await reader.read()).value), "first");
  equal(operationEnds.length, 0);

  response.finalize();
  response.finalize();
  await reader.cancel("semantic completion");
  equal(sourceCancellations, 1);
  deepStrictEqual(
    operationEnds.map(({ success, statusCode, errorKind }) => ({
      success,
      statusCode,
      errorKind,
    })),
    [{ success: true, statusCode: 200, errorKind: undefined }],
  );
});

test("stream executor reports genuine consumer cancellation as one failure", async () => {
  let sourceCancellations = 0;
  const operationEnds: OperationEndEvent[] = [];
  const executor = new ConnectorExecutor(
    "test",
    "connection",
    {
      send() {
        throw new Error("buffered request was not expected");
      },
      stream() {
        return Promise.resolve(
          new HttpStreamResponse(
            200,
            new Headers({ "content-type": "text/event-stream" }),
            new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode("first"));
              },
              cancel() {
                sourceCancellations += 1;
              },
            }),
          ),
        );
      },
    },
    { onOperationEnd: (event) => operationEnds.push(event) },
  );

  const response = await executor.stream(
    { name: "chat.complete", capability: "chat" },
    { url: "https://api.example.com/chat" },
  );
  const reader = response.body.getReader();
  await reader.cancel("caller stopped reading");
  response.finalize();

  equal(sourceCancellations, 1);
  deepStrictEqual(
    operationEnds.map(({ success, statusCode, errorKind }) => ({
      success,
      statusCode,
      errorKind,
    })),
    [{ success: false, statusCode: undefined, errorKind: "network" }],
  );
});

test("stream executor reports one contextual semantic failure after transport EOF", async () => {
  const operationEnds: OperationEndEvent[] = [];
  const executor = new ConnectorExecutor(
    "test",
    "connection",
    {
      send() {
        throw new Error("buffered request was not expected");
      },
      stream() {
        return Promise.resolve(
          new HttpStreamResponse(
            200,
            new Headers({ "content-type": "text/event-stream" }),
            new ReadableStream({
              start(controller) {
                controller.close();
              },
            }),
          ),
        );
      },
    },
    { onOperationEnd: (event) => operationEnds.push(event) },
  );

  const response = await executor.stream(
    { name: "chat.complete", capability: "chat" },
    { url: "https://api.example.com/chat" },
  );
  equal((await response.body.getReader().read()).done, true);
  equal(operationEnds.length, 0);

  const error = response.fail(
    new ConnectorError({
      kind: "invalid_response",
      message: "stream ended before protocol completion",
    }),
  );
  equal(error.connectorId, "test");
  equal(error.connectionId, "connection");
  equal(error.operation, "chat.complete");
  response.fail(error);
  deepStrictEqual(
    operationEnds.map(({ success, statusCode, errorKind }) => ({
      success,
      statusCode,
      errorKind,
    })),
    [{ success: false, statusCode: undefined, errorKind: "invalid_response" }],
  );
});

test("stream executor normalizes body read failures and reports one failed operation", async () => {
  let sourceController!: ReadableStreamDefaultController<Uint8Array>;
  const operationEnds: OperationEndEvent[] = [];
  const executor = new ConnectorExecutor(
    "test",
    "connection",
    {
      send() {
        throw new Error("buffered request was not expected");
      },
      stream() {
        return Promise.resolve(
          new HttpStreamResponse(
            200,
            new Headers({ "content-type": "text/event-stream" }),
            new ReadableStream({
              start(controller) {
                sourceController = controller;
                controller.enqueue(new TextEncoder().encode("first"));
              },
            }),
          ),
        );
      },
    },
    { onOperationEnd: (event) => operationEnds.push(event) },
  );

  const response = await executor.stream(
    { name: "chat.complete", capability: "chat" },
    { url: "https://api.example.com/chat" },
  );
  const reader = response.body.getReader();
  await reader.read();
  sourceController.error(new Error("socket reset"));

  await rejects(reader.read(), (error: unknown) => {
    equal(error instanceof ConnectorError, true);
    equal((error as ConnectorError).kind, "network");
    equal((error as Error).message.includes("读取外部服务响应流失败"), true);
    equal((error as Error).message.includes("Connector：test"), true);
    return true;
  });
  deepStrictEqual(
    operationEnds.map(({ success, errorKind }) => ({ success, errorKind })),
    [{ success: false, errorKind: "network" }],
  );
});

test("fetch transport performs one physical request", async () => {
  let calls = 0;
  const transport = new FetchHttpTransport(async () => {
    calls += 1;
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  const response = await transport.send({ url: "https://api.example.com" }, {});
  deepStrictEqual(response.json(), { ok: true });
  equal(calls, 1);
});

test("HTTP failures preserve safe upstream diagnostics", async () => {
  const transport = new FetchHttpTransport(async () =>
    Promise.resolve(
      new Response(JSON.stringify({ error: "site blocked", token: "provider-secret-value" }), {
        status: 403,
        statusText: "Forbidden",
        headers: { "content-type": "application/json", "x-request-id": "request-403" },
      }),
    ),
  );

  await rejects(
    () =>
      transport.send(
        {
          url: "https://api.example.com/scrape?api_key=request-secret&url=private",
          method: "POST",
        },
        {},
      ),
    (error: unknown) => {
      equal(error instanceof ConnectorError, true);
      const message = (error as Error).message;
      equal(message.includes("HTTP 403 Forbidden"), true);
      equal(
        message.includes(
          "POST https://api.example.com/scrape?api_key=%5BREDACTED%5D&url=%5BREDACTED%5D",
        ),
        true,
      );
      equal(message.includes("请求 ID：request-403"), true);
      equal(message.includes("site blocked"), true);
      equal(message.includes("provider-secret-value"), false);
      equal(message.includes("request-secret"), false);
      return true;
    },
  );
});

test("executor adds connector and operation context to root errors", async () => {
  const executor = new ConnectorExecutor("firecrawl", "connection-main", {
    async send() {
      throw new ConnectorError({
        kind: "permission",
        statusCode: 403,
        message: "外部服务返回 HTTP 403 Forbidden",
      });
    },
  });

  await rejects(
    () =>
      executor.send(
        { name: "source.fetch", capability: "source-fetch" },
        { url: "https://api.firecrawl.dev/v1/scrape" },
      ),
    (error: unknown) => {
      const message = (error as Error).message;
      equal(message.includes("Connector：firecrawl"), true);
      equal(message.includes("连接：connection-main"), true);
      equal(message.includes("操作：source.fetch（source-fetch）"), true);
      return true;
    },
  );
});

test("fetch transport preserves the underlying network cause and redacts request secrets", async () => {
  const cause = Object.assign(new Error("getaddrinfo ENOTFOUND api.example.com"), {
    code: "ENOTFOUND",
    hostname: "api.example.com",
  });
  const transport = new FetchHttpTransport(async () => {
    throw Object.assign(new TypeError("fetch failed"), { cause });
  });
  await rejects(
    () =>
      transport.send(
        {
          url: "https://api.example.com/v1/chat/completions?api_key=request-secret",
          method: "POST",
        },
        {},
      ),
    (error: unknown) => {
      equal(error instanceof ConnectorError, true);
      const message = (error as Error).message;
      equal((error as ConnectorError).kind, "network");
      equal(message.includes("无法连接外部服务"), true);
      equal(message.includes("ENOTFOUND"), true);
      equal(message.includes("getaddrinfo ENOTFOUND api.example.com"), true);
      equal(message.includes("POST https://api.example.com/v1/chat/completions"), true);
      equal(message.includes("request-secret"), false);
      return true;
    },
  );
});

test("fetch transport reports each aggregate connection failure code", async () => {
  const transport = new FetchHttpTransport(async () => {
    const errors = [
      Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:443"), { code: "ECONNREFUSED" }),
      Object.assign(new Error("connect ECONNREFUSED ::1:443"), { code: "ECONNREFUSED" }),
    ];
    throw Object.assign(new TypeError("fetch failed"), {
      cause: new AggregateError(errors, "tries"),
    });
  });
  await rejects(
    () => transport.send({ url: "https://api.example.com/v1/chat/completions" }, {}),
    (error: unknown) => {
      const message = (error as Error).message;
      equal(message.includes("ECONNREFUSED"), true);
      equal(message.includes("127.0.0.1:443"), true);
      return true;
    },
  );
});

test("proxy environment resolution prefers explicit proxy vars and falls back to ALL_PROXY", () => {
  deepStrictEqual(
    resolveProxyEnvironment({
      HTTPS_PROXY: "http://proxy.example.com:8080",
      NO_PROXY: "localhost,127.0.0.1",
    }),
    {
      httpsProxy: "http://proxy.example.com:8080",
      noProxy: "localhost,127.0.0.1",
    },
  );
  deepStrictEqual(resolveProxyEnvironment({ ALL_PROXY: "http://all.example.com:8080" }), {
    httpProxy: "http://all.example.com:8080",
    httpsProxy: "http://all.example.com:8080",
  });
  deepStrictEqual(
    resolveProxyEnvironment({
      all_proxy: "http://all.example.com:8080",
      http_proxy: "http://http.example.com:8080",
      https_proxy: "http://https.example.com:8080",
    }),
    {
      httpProxy: "http://http.example.com:8080",
      httpsProxy: "http://https.example.com:8080",
    },
  );
  equal(resolveProxyEnvironment({ NO_PROXY: "example.com" }), null);
});
