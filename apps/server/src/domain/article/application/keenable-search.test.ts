import { expect, test } from "vitest";
import {
  ConnectorClientResolver,
  ConnectorManager,
  HttpResponse,
  MemoryConnectionStore,
  MemoryCredentialStore,
  createBuiltInConnectorRegistry,
  type HttpRequest,
  type HttpTransport,
} from "#connectors";
import { ResearchRouter } from "./research-router.ts";

class Transport implements HttpTransport {
  readonly requests: HttpRequest[] = [];
  constructor(
    public keenableResponse: unknown = {
      results: [
        {
          title: "First",
          url: "https://example.com/1",
          snippet: "First snippet",
          description: "unused description",
        },
        { title: "Second", url: "https://example.com/2", snippet: "Second snippet" },
        { title: "Third", url: "https://example.com/3", description: "unused description" },
      ],
    },
  ) {}

  async send(request: HttpRequest): Promise<HttpResponse> {
    this.requests.push(request);
    let body: unknown;
    if (request.url === "https://api.keenable.ai/v1/search") {
      body = this.keenableResponse;
    } else if (request.url === "https://api.tavily.com/search") {
      body = {
        results: [
          { title: "Tavily result", url: "https://example.com/tavily", content: "Tavily text" },
        ],
      };
    } else if (request.url.includes("bocha")) {
      body = {
        data: {
          webPages: {
            value: [
              { name: "Bocha result", url: "https://example.com/bocha", summary: "Bocha text" },
            ],
          },
        },
      };
    } else {
      throw new Error("Unexpected request: " + request.url);
    }
    return new HttpResponse(
      200,
      new Headers({ "content-type": "application/json" }),
      new TextEncoder().encode(JSON.stringify(body)),
    );
  }

  async stream(): Promise<never> {
    throw new Error("streaming not used");
  }
}

async function setup(providers: string[], preferredConnectionIds: string[] = []) {
  const transport = new Transport();
  const registry = createBuiltInConnectorRegistry();
  const connections = new MemoryConnectionStore();
  const credentials = new MemoryCredentialStore();
  const connectors = new ConnectorClientResolver({ registry, connections, credentials, transport });
  const connectionManager = new ConnectorManager(connectors, registry, connections, credentials);
  for (const provider of providers) {
    await connectionManager.save({
      id: provider,
      connectorId: provider,
      name: provider,
      enabled: true,
      settings: {},
      credentials: { apiKey: provider + "-key" },
    });
  }
  return {
    transport,
    connectionManager,
    router: new ResearchRouter({ connectors, connectionManager, preferredConnectionIds }),
  };
}

const context = {
  task: { jobId: "job-1", taskId: "task-1" },
} as never;

test("Keenable is first for English searches and preserves every title and URL", async () => {
  const { router, transport } = await setup(["tavily-search", "keenable-search"]);
  const results = await router.searchWeb("topic", context, { limit: 3 });
  expect(results).toEqual([
    expect.objectContaining({
      title: "First",
      url: "https://example.com/1",
      snippet: "First snippet",
    }),
    expect.objectContaining({
      title: "Second",
      url: "https://example.com/2",
      snippet: "Second snippet",
    }),
    expect.objectContaining({ title: "Third", url: "https://example.com/3" }),
  ]);
  expect(JSON.stringify(results)).not.toContain("unused description");
  expect(transport.requests).toHaveLength(1);
  const request = transport.requests[0]!;
  expect(new Headers(request.headers).get("X-API-Key")).toBe("keenable-search-key");
  expect(JSON.parse(typeof request.body === "string" ? request.body : "{}")).toEqual({
    query: "topic",
    max_results: 3,
    mode: "realtime",
    snippet_max_length: 4000,
    disable_cards: true,
  });
});

test("Tavily continues to work alone and when a user prefers its connection", async () => {
  const onlyTavily = await setup(["tavily-search"]);
  const first = await onlyTavily.router.searchWeb("topic", context);
  expect(first[0]?.url).toBe("https://example.com/tavily");
  expect(new Headers(onlyTavily.transport.requests[0]!.headers).get("Authorization")).toBe(
    "Bearer tavily-search-key",
  );

  const both = await setup(["tavily-search", "keenable-search"]);
  const explicit = await both.router.searchWeb("topic", context, {
    preferredConnectionId: "tavily-search",
  });
  expect(explicit[0]?.url).toBe("https://example.com/tavily");

  const plan = await setup(["tavily-search", "keenable-search"], ["tavily-search"]);
  const preferred = await plan.router.searchWeb("topic", context);
  expect(preferred[0]?.url).toBe("https://example.com/tavily");
});

test("Chinese searches keep Bocha first and Keenable errors fall back to Tavily", async () => {
  const chinese = await setup(["keenable-search", "bocha-search", "tavily-search"]);
  const results = await chinese.router.searchWeb("中文查询", context);
  expect(results[0]?.url).toBe("https://example.com/bocha");

  const invalid = await setup(["keenable-search", "tavily-search"]);
  invalid.transport.keenableResponse = {};
  const fallback = await invalid.router.searchWeb("topic", context);
  expect(fallback[0]?.url).toBe("https://example.com/tavily");
  expect(invalid.transport.requests.map((request) => request.url)).toEqual([
    "https://api.keenable.ai/v1/search",
    "https://api.tavily.com/search",
  ]);
});
