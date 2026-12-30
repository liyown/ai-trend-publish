import { expect, test } from "vitest";
import { ResearchRouter } from "./research-router.ts";
import type { SourceDocument } from "#connectors";
import type { ResearchFetchOptions } from "../extensions.ts";

function context() {
  return {
    task: { jobId: "job-router", taskId: "task-router" },
    signal: new AbortController().signal,
    now: () => new Date("2026-12-30T00:00:00.000Z"),
  } as never;
}

function routerWithFetchers(options: {
  configured: () => Promise<SourceDocument[]>;
  auto: () => Promise<SourceDocument[]>;
}) {
  return new ResearchRouter({
    connectors: {
      async get() {
        return { fetch: options.configured };
      },
      hasBuiltIn(id: string) {
        return id === "auto";
      },
      getBuiltIn() {
        return { fetch: options.auto };
      },
    } as never,
    connectionManager: {
      async listByCapability() {
        return [
          {
            id: "connection-firecrawl",
            connectorId: "firecrawl",
            name: "Firecrawl",
            enabled: true,
            settings: {},
          },
        ];
      },
      async list() {
        return [];
      },
    } as never,
  });
}

test("fetchUrl returns the configured extractor result without a hardcoded length filter", async () => {
  let configuredCalls = 0;
  let autoCalls = 0;
  const thin: SourceDocument[] = [
    {
      id: "firecrawl-0",
      title: "网易",
      url: "https://example.com/article",
      content: "[导航链接](https://news.example.com/special)",
    },
  ];
  const router = routerWithFetchers({
    configured: async () => {
      configuredCalls += 1;
      return thin;
    },
    auto: async () => {
      autoCalls += 1;
      return [];
    },
  });

  const materials = await router.fetchUrl("https://example.com/article", context());

  expect(configuredCalls).toBe(1);
  expect(autoCalls).toBe(0);
  expect(materials).toHaveLength(1);
  expect(materials[0]?.id).toBe("material:connection-firecrawl:firecrawl-0");
  expect(materials[0]?.content).toContain("导航链接");
});

test("agent can force useBuiltIn to skip configured extractors and try the built-in fetcher", async () => {
  let configuredCalls = 0;
  let autoCalls = 0;
  const configured: SourceDocument[] = [
    {
      id: "firecrawl-0",
      title: "网易",
      url: "https://example.com/article",
      content: "只有导航链接的抓取结果",
    },
  ];
  const builtIn: SourceDocument[] = [
    {
      id: "auto-0",
      title: "湿厕纸怎么选",
      url: "https://example.com/article",
      content: "湿厕纸的清洁与护理要点。".repeat(40),
    },
  ];
  const router = routerWithFetchers({
    configured: async () => {
      configuredCalls += 1;
      return configured;
    },
    auto: async () => {
      autoCalls += 1;
      return builtIn;
    },
  });

  const options: ResearchFetchOptions = { useBuiltIn: true };
  const materials = await router.fetchUrl("https://example.com/article", context(), options);

  expect(configuredCalls).toBe(0);
  expect(autoCalls).toBe(1);
  expect(materials).toHaveLength(1);
  expect(materials[0]?.id).toBe("material:builtin:auto:auto-0");
  expect(materials[0]?.metadata).toEqual({ sourceRef: "builtin:auto" });
});
