import { deepStrictEqual, equal, rejects } from "../test-assert.ts";
import { test } from "vitest";
import { ConnectorError } from "../errors.ts";
import { FetchHttpTransport } from "../http.ts";
import { createStandaloneConnectorClients } from "../runtime.ts";
import type { SourceFetchClient } from "../types.ts";
import { sourceConnectors } from "./sources.ts";

const publicLookup = async () => ["93.184.216.34"];

test("source connectors use the shared executor and retain provider error details", async () => {
  const definition = sourceConnectors.find((connector) => connector.id === "firecrawl")!;
  let calls = 0;
  const clients = createStandaloneConnectorClients(definition, {
    id: "firecrawl-main",
    settings: {},
    credentials: { apiKey: "secret-key" },
    transport: new FetchHttpTransport(
      async () => {
        calls += 1;
        return new Response(
          JSON.stringify({ success: false, code: "SCRAPE_BLOCKED", error: "Target denied access" }),
          {
            status: 403,
            statusText: "Forbidden",
            headers: { "x-request-id": "firecrawl-request" },
          },
        );
      },
      undefined,
      publicLookup,
    ),
  });
  const client = clients["source-fetch"] as SourceFetchClient;

  await rejects(
    () => client.fetch("https://example.com/private"),
    (error: unknown) => {
      equal(error instanceof ConnectorError, true);
      const message = (error as Error).message;
      equal(message.includes("SCRAPE_BLOCKED"), true);
      equal(message.includes("Target denied access"), true);
      equal(message.includes("Connector：firecrawl"), true);
      equal(message.includes("连接：firecrawl-main"), true);
      equal(message.includes("操作：source.fetch（source-fetch）"), true);
      return true;
    },
  );
  equal(calls, 1);
});

test("Firecrawl retains raw HTML for transient style extraction", async () => {
  const definition = sourceConnectors.find((connector) => connector.id === "firecrawl")!;
  let requestedFormats: unknown;
  const clients = createStandaloneConnectorClients(definition, {
    id: "firecrawl-main",
    settings: {},
    credentials: { apiKey: "secret-key" },
    transport: new FetchHttpTransport(
      async (_url, init) => {
        if (typeof init?.body !== "string") throw new Error("Firecrawl 请求体格式无效");
        requestedFormats = (JSON.parse(init.body) as { formats?: unknown }).formats;
        return new Response(
          JSON.stringify({
            data: {
              markdown: "# 正文",
              rawHtml: '<section style="color:#123456">正文</section>',
              metadata: { title: "历史文章" },
            },
          }),
        );
      },
      undefined,
      publicLookup,
    ),
  });

  const documents = await (clients["source-fetch"] as SourceFetchClient).fetch(
    "https://mp.weixin.qq.com/s/example",
  );

  deepStrictEqual(requestedFormats, ["markdown", "rawHtml"]);
  equal(documents[0]?.content, "# 正文");
  equal(documents[0]?.rawHtml, '<section style="color:#123456">正文</section>');
});

test("source fetch rejects internal and metadata targets before any network call", async () => {
  const definition = sourceConnectors.find((connector) => connector.id === "auto")!;
  let calls = 0;
  const clients = createStandaloneConnectorClients(definition, {
    id: "auto-ssrf",
    settings: {},
    credentials: {},
    transport: new FetchHttpTransport(
      async () => {
        calls += 1;
        throw new Error("network must not be reached for a blocked target");
      },
      undefined,
      publicLookup,
    ),
  });
  const client = clients["source-fetch"] as SourceFetchClient;

  for (const target of [
    "http://169.254.169.254/latest/meta-data/",
    "http://10.0.0.1/internal",
    "http://192.168.1.1/admin",
    "http://127.0.0.1:8080/",
    "http://localhost:3000/",
    "http://metadata.google.internal/",
    "http://[::1]/",
    "ftp://example.com/file",
  ]) {
    await rejects(
      () => client.fetch(target),
      (error: unknown) => {
        equal(error instanceof ConnectorError, true);
        equal((error as ConnectorError).kind, "configuration");
        return true;
      },
    );
  }
  equal(calls, 0);
});

test("source fetch validates the proxied target URL for jina and firecrawl", async () => {
  for (const id of ["jina", "firecrawl"]) {
    const definition = sourceConnectors.find((connector) => connector.id === id)!;
    const clients = createStandaloneConnectorClients(definition, {
      id: `${id}-ssrf`,
      settings: {},
      credentials: { apiKey: "secret-key" },
      transport: new FetchHttpTransport(
        async () => {
          throw new Error("network must not be reached for a blocked target");
        },
        undefined,
        publicLookup,
      ),
    });
    await rejects(
      () => (clients["source-fetch"] as SourceFetchClient).fetch("http://169.254.169.254/"),
      /内网或保留地址/,
    );
  }
});

test("source fetch still allows public targets through the SSRF guard", async () => {
  const definition = sourceConnectors.find((connector) => connector.id === "auto")!;
  const clients = createStandaloneConnectorClients(definition, {
    id: "auto-public",
    settings: {},
    credentials: {},
    transport: new FetchHttpTransport(
      async () => new Response("<p>公开正文</p>"),
      undefined,
      publicLookup,
    ),
  });
  const documents = await (clients["source-fetch"] as SourceFetchClient).fetch(
    "https://example.com/article",
  );
  equal(documents[0]?.content, "公开正文");
});
