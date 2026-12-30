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
