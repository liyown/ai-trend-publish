import { expect, test } from "vitest";
import { ConnectorOutcome } from "../errors.ts";
import { FetchHttpTransport } from "../http.ts";
import { createStandaloneConnectorClients } from "../runtime.ts";
import { notionPublishConnector, type NotionPublishClient } from "./publishing-extended.ts";

test("Notion block append failure after page creation is classified as unknown", async () => {
  const requests: string[] = [];
  const transport = new FetchHttpTransport(
    async (url, init) => {
      requests.push(`${(init?.method ?? "GET").toUpperCase()} ${url}`);
      if (url === "https://api.notion.com/v1/pages") {
        return new Response(JSON.stringify({ id: "page-1", url: "https://www.notion.so/page-1" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url === "https://api.notion.com/v1/blocks/page-1/children") {
        return new Response(JSON.stringify({ code: "validation_error", message: "bad block" }), {
          status: 400,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`unexpected request ${url}`);
    },
    undefined,
    async () => ["93.184.216.34"],
  );
  const clients = createStandaloneConnectorClients(notionPublishConnector, {
    id: "notion-append-unknown",
    settings: {
      apiBaseUrl: "https://api.notion.com",
      databaseId: "database-1",
      titleProperty: "Name",
      summaryProperty: "",
    },
    credentials: { token: "notion-secret" },
    transport,
  });
  const client = clients["notion-publish"] as NotionPublishClient;
  const blocks = Array.from({ length: 101 }, (_, index) => ({
    object: "block",
    type: "paragraph",
    paragraph: {
      rich_text: [{ type: "text", text: { content: `block-${index}` } }],
    },
  }));

  await expect(client.createPage({ title: "标题", blocks })).rejects.toMatchObject({
    outcome: ConnectorOutcome.Unknown,
    kind: "invalid_request",
    message: expect.stringContaining("page-1"),
  });
  expect(requests).toEqual([
    "POST https://api.notion.com/v1/pages",
    "PATCH https://api.notion.com/v1/blocks/page-1/children",
  ]);
});
