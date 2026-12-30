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

function abortedContext(reason = new DOMException("任务已取消", "AbortError")) {
  const controller = new AbortController();
  controller.abort(reason);
  return {
    task: { jobId: "job-router", taskId: "task-router" },
    signal: controller.signal,
    now: () => new Date("2026-12-30T00:00:00.000Z"),
  } as never;
}

test("fetchUrl rethrows an aborted signal without calling any connector", async () => {
  let configuredCalls = 0;
  let autoCalls = 0;
  const router = routerWithFetchers({
    configured: async () => {
      configuredCalls += 1;
      return [];
    },
    auto: async () => {
      autoCalls += 1;
      return [];
    },
  });

  await expect(
    router.fetchUrl("https://example.com/article", abortedContext()),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(configuredCalls).toBe(0);
  expect(autoCalls).toBe(0);
});

test("fetchUrl does not continue the fallback chain after an abort error", async () => {
  let preferredCalls = 0;
  let autoCalls = 0;
  const router = new ResearchRouter({
    connectors: {
      async get() {
        return {
          fetch: async () => {
            preferredCalls += 1;
            throw new DOMException("任务已取消", "AbortError");
          },
        };
      },
      hasBuiltIn(id: string) {
        return id === "auto";
      },
      getBuiltIn() {
        return {
          fetch: async () => {
            autoCalls += 1;
            return [];
          },
        };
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

  await expect(router.fetchUrl("https://example.com/article", context())).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(preferredCalls).toBe(1);
  expect(autoCalls).toBe(0);
});

test("extension capture is not enqueued when the signal aborts during status lookup", async () => {
  const controller = new AbortController();
  let statusCalls = 0;
  let enqueueCalls = 0;
  let fetchCalls = 0;
  const router = new ResearchRouter({
    connectors: {
      async get() {
        fetchCalls += 1;
        return { fetch: async () => [] };
      },
      hasBuiltIn() {
        return false;
      },
      getBuiltIn() {
        return { fetch: async () => [] };
      },
    } as never,
    connectionManager: {
      async listByCapability() {
        return [
          {
            id: "extension-1",
            connectorId: "browser-extension",
            name: "Extension",
            enabled: true,
            settings: {},
          },
        ];
      },
      async list() {
        return [];
      },
    } as never,
    executors: {
      async getExecutorStatus() {
        statusCalls += 1;
        controller.abort(new DOMException("任务已取消", "AbortError"));
        return { online: true };
      },
      async enqueueCapture() {
        enqueueCalls += 1;
        throw new Error("aborted capture must not be enqueued");
      },
      async waitForCapture() {
        throw new Error("aborted capture must not wait");
      },
    } as never,
  });

  await expect(
    router.fetchUrl(
      "https://example.com/article",
      {
        task: { jobId: "job-router", taskId: "task-router" },
        signal: controller.signal,
        now: () => new Date("2026-12-30T00:00:00.000Z"),
      } as never,
      { useExtension: true },
    ),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(statusCalls).toBe(1);
  expect(enqueueCalls).toBe(0);
  expect(fetchCalls).toBe(0);
});

test("searchWeb rethrows an aborted signal before consulting search connections", async () => {
  let listed = 0;
  const router = new ResearchRouter({
    connectors: {
      hasBuiltIn() {
        return false;
      },
    } as never,
    connectionManager: {
      async listByCapability() {
        listed += 1;
        return [];
      },
      async list() {
        return [];
      },
    } as never,
  });

  await expect(router.searchWeb("Agent", abortedContext())).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(listed).toBe(0);
});
