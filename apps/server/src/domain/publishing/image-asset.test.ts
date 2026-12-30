import { expect, test } from "vitest";
import {
  createStandaloneConnectorClients,
  dashScopeConnector,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
  type ImageClient,
} from "#connectors";
import { MemoryTaskStore, RuntimeEventHub, TaskRunner } from "#runtime";
import { generateImageWithPolling } from "./image-asset.ts";

test("async image submit is checkpointed so crash recovery resumes polling without re-submitting", async () => {
  const store = new MemoryTaskStore();
  const events = new RuntimeEventHub();
  const pollEvents: unknown[] = [];
  events.subscribe((event) => {
    if (event.type === "image.poll") pollEvents.push(event.data);
  });

  let submitCalls = 0;
  let pollCalls = 0;
  const image: ImageClient = {
    async submit() {
      submitCalls += 1;
      return { status: "pending", taskId: "remote-task-42" };
    },
    async poll(taskId) {
      pollCalls += 1;
      expect(taskId).toBe("remote-task-42");
      if (pollCalls === 1) throw new Error("simulated crash mid-poll");
      if (pollCalls === 2) return { status: "pending", taskId };
      return {
        status: "completed",
        taskId,
        images: [{ url: "https://cdn.example.com/final.png" }],
      };
    },
    async generate() {
      throw new Error("generate should not be called when submit is present");
    },
  };

  // Run 1: submits remote task, commits checkpoint, then crashes on first poll.
  await expect(
    generateImageWithPolling({
      image,
      request: { prompt: "极简编辑插画", aspect_ratio: "16:9" },
      signal: new AbortController().signal,
      traceId: "job-img-1",
      task: new TaskRunner(store, { events }).forJob("job-img-1").scope("cover"),
      pollIntervalMs: 0,
      maxPolls: 5,
    }),
  ).rejects.toThrow("simulated crash mid-poll");
  expect(submitCalls).toBe(1);
  expect(pollCalls).toBe(1);

  // Run 2: replays submit checkpoint (submitCalls stays 1) and finishes polling existing taskId.
  const output = await generateImageWithPolling({
    image,
    request: { prompt: "极简编辑插画", aspect_ratio: "16:9" },
    signal: new AbortController().signal,
    traceId: "job-img-1",
    task: new TaskRunner(store, { events }).forJob("job-img-1").scope("cover"),
    pollIntervalMs: 0,
    maxPolls: 5,
  });

  expect(submitCalls).toBe(1);
  expect(pollCalls).toBe(3);
  expect(output.taskId).toBe("remote-task-42");
  expect(output.images).toEqual([{ url: "https://cdn.example.com/final.png" }]);
  expect(pollEvents).toEqual([
    { remoteTaskId: "remote-task-42", attempt: 1, status: "pending" },
    { remoteTaskId: "remote-task-42", attempt: 2, status: "completed" },
  ]);
});

test("DashScope wanx models expose one-call submit and poll without blocking loops", async () => {
  const requests: HttpRequest[] = [];
  const responses: Array<Record<string, unknown>> = [
    { output: { task_id: "wanx-job-99" } },
    { output: { task_status: "RUNNING" } },
    {
      output: {
        task_status: "SUCCEEDED",
        results: [{ url: "https://cdn.dashscope.example/wanx-99.png" }],
      },
    },
  ];
  const transport: HttpTransport = {
    async send(request): Promise<HttpResponse> {
      requests.push(request);
      const body = responses.shift() ?? {};
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        text: JSON.stringify(body),
        json: <T>() => body as T,
      };
    },
  };
  const clients = createStandaloneConnectorClients(dashScopeConnector, {
    id: "dashscope-wanx",
    settings: { apiHost: "https://dashscope.aliyuncs.com", model: "wanx-v1" },
    credentials: { apiKey: "secret-key" },
    transport,
  });

  const submitted = await clients.image!.submit!({ prompt: "山水插画" });
  expect(submitted).toMatchObject({ status: "pending", taskId: "wanx-job-99" });
  expect(requests).toHaveLength(1);
  expect(requests[0]?.headers?.["X-DashScope-Async"]).toBe("enable");

  const running = await clients.image!.poll!("wanx-job-99");
  expect(running).toMatchObject({ status: "pending", taskId: "wanx-job-99" });

  const completed = await clients.image!.poll!("wanx-job-99");
  expect(completed).toMatchObject({
    status: "completed",
    taskId: "wanx-job-99",
    images: [{ url: "https://cdn.dashscope.example/wanx-99.png" }],
  });
  expect(requests).toHaveLength(3);

  await expect(clients.image!.generate({ prompt: "山水插画" })).rejects.toThrow(
    "连接器不执行阻塞轮询",
  );
});

test("unknown image submit outcomes are checkpointed as needs-attention instead of failed", async () => {
  const { ConnectorError, ConnectorOutcome } = await import("#connectors");
  const store = new MemoryTaskStore();
  const image: ImageClient = {
    async submit() {
      throw new ConnectorError({
        kind: "timeout",
        message: "外部服务请求超时",
        retryable: true,
        outcome: ConnectorOutcome.Unknown,
      });
    },
    async generate() {
      throw new Error("generate should not be called when submit is present");
    },
  };
  await expect(
    generateImageWithPolling({
      image,
      request: { prompt: "封面", aspect_ratio: "16:9" },
      signal: new AbortController().signal,
      traceId: "job-img-unknown",
      task: new TaskRunner(store).forJob("job-img-unknown").scope("cover"),
      pollIntervalMs: 0,
      maxPolls: 1,
    }),
  ).rejects.toThrow(/图片生成提交结果未知/);
  const [record] = await store.list("job-img-unknown");
  expect(record?.status).toBe("unknown");
});

test("submitted image responses without task IDs or images are classified unknown", async () => {
  const { ConnectorOutcome } = await import("#connectors");
  const missingTaskId: ImageClient = {
    async submit() {
      return { status: "pending" } as never;
    },
    async generate() {
      throw new Error("generate should not be called when submit is present");
    },
  };
  const store = new MemoryTaskStore();
  await expect(
    generateImageWithPolling({
      image: missingTaskId,
      request: { prompt: "封面", aspect_ratio: "16:9" },
      signal: new AbortController().signal,
      traceId: "job-img-missing-id",
      task: new TaskRunner(store).forJob("job-img-missing-id").scope("cover"),
      pollIntervalMs: 0,
      maxPolls: 1,
    }),
  ).rejects.toThrow(/未返回任务 ID/);
  const missingIdRecords = await store.list("job-img-missing-id");
  expect(missingIdRecords.some((record) => record.status === "unknown")).toBe(true);

  const missingImages: ImageClient = {
    async submit() {
      return { status: "completed", images: [] };
    },
    async generate() {
      throw new Error("generate should not be called when submit is present");
    },
  };
  const missingImageStore = new MemoryTaskStore();
  await expect(
    generateImageWithPolling({
      image: missingImages,
      request: { prompt: "封面", aspect_ratio: "16:9" },
      signal: new AbortController().signal,
      traceId: "job-img-missing-images",
      task: new TaskRunner(missingImageStore).forJob("job-img-missing-images").scope("cover"),
      pollIntervalMs: 0,
      maxPolls: 1,
    }),
  ).rejects.toThrow(/未返回素材/);
  expect(
    (await missingImageStore.list("job-img-missing-images")).some(
      (record) => record.status === "unknown",
    ),
  ).toBe(true);

  const transport: HttpTransport = {
    async send(): Promise<HttpResponse> {
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        text: JSON.stringify({ output: {} }),
        json: <T>() => ({ output: {} }) as T,
      };
    },
  };
  const clients = createStandaloneConnectorClients(dashScopeConnector, {
    id: "dashscope-missing-id",
    settings: { apiHost: "https://dashscope.aliyuncs.com", model: "wanx-v1" },
    credentials: { apiKey: "secret-key" },
    transport,
  });
  await expect(clients.image!.submit!({ prompt: "山水插画" })).rejects.toMatchObject({
    kind: "invalid_response",
    outcome: ConnectorOutcome.Unknown,
  });
});

test("poll timeout is reported as unknown and keeps the remote task ID", async () => {
  const { UnknownTaskOutcomeError } = await import("#runtime");
  const store = new MemoryTaskStore();
  const image: ImageClient = {
    async submit() {
      return { status: "pending", taskId: "task-77" };
    },
    async poll(taskId) {
      return { status: "pending", taskId };
    },
    async generate() {
      throw new Error("generate should not be called when submit is present");
    },
  };

  let captured: unknown;
  try {
    await generateImageWithPolling({
      image,
      request: { prompt: "封面", aspect_ratio: "16:9" },
      signal: new AbortController().signal,
      traceId: "job-img-timeout",
      task: new TaskRunner(store).forJob("job-img-timeout").scope("cover"),
      pollIntervalMs: 0,
      maxPolls: 2,
    });
  } catch (error) {
    captured = error;
  }
  expect(captured).toBeInstanceOf(UnknownTaskOutcomeError);
  expect((captured as Error).message).toContain("task-77");
  const records = await store.list("job-img-timeout");
  expect(records.find((record) => record.taskId.endsWith("submit"))?.status).toBe("succeeded");
});

test("poll completion without images is classified unknown", async () => {
  const image: ImageClient = {
    async submit() {
      return { status: "pending", taskId: "task-empty" };
    },
    async poll(taskId) {
      return { status: "completed", taskId, images: [] };
    },
    async generate() {
      throw new Error("generate should not be called when submit is present");
    },
  };
  await expect(
    generateImageWithPolling({
      image,
      request: { prompt: "封面", aspect_ratio: "16:9" },
      signal: new AbortController().signal,
      traceId: "job-img-poll-empty",
      pollIntervalMs: 0,
      maxPolls: 1,
    }),
  ).rejects.toThrow(/未返回素材/);
});
