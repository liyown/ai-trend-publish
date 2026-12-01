import { deepStrictEqual, equal, rejects } from "../test-assert.ts";
import { test } from "vite-plus/test";
import { ConnectorError } from "../errors.ts";
import { FetchHttpTransport } from "../http.ts";
import { createStandaloneConnectorClients } from "../runtime.ts";
import type { SourceFetchClient } from "../types.ts";
import { sourceConnectors } from "./sources.ts";

test("source connectors use the shared executor and retain provider error details", async () => {
  const definition = sourceConnectors.find((connector) => connector.id === "firecrawl")!;
  let calls = 0;
  const clients = createStandaloneConnectorClients(definition, {
    id: "firecrawl-main",
    settings: {},
    credentials: { apiKey: "secret-key" },
    transport: new FetchHttpTransport(async () => {
      calls += 1;
      return new Response(
        JSON.stringify({ success: false, code: "SCRAPE_BLOCKED", error: "Target denied access" }),
        {
          status: 403,
          statusText: "Forbidden",
          headers: { "x-request-id": "firecrawl-request" },
        },
      );
    }),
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
    transport: new FetchHttpTransport(async (_url, init) => {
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
    }),
  });

  const documents = await (clients["source-fetch"] as SourceFetchClient).fetch(
    "https://mp.weixin.qq.com/s/example",
  );

  deepStrictEqual(requestedFormats, ["markdown", "rawHtml"]);
  equal(documents[0]?.content, "# 正文");
  equal(documents[0]?.rawHtml, '<section style="color:#123456">正文</section>');
});
