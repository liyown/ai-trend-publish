import {
  ConnectorError,
  ConnectorOutcome,
  describeConnectorError,
  type ImageClient,
  type ImageInput,
  type ImageOutput,
  type ImageSubmitResult,
} from "#connectors";
import { TaskEffect, UnknownTaskOutcomeError, type TaskContext } from "#runtime";

export interface GenerateImageWithPollingInput {
  image: ImageClient;
  request: ImageInput;
  signal: AbortSignal;
  traceId: string;
  taskId?: string;
  /** Optional runtime TaskContext; checkpoints remote submission so crash recovery never double-bills. */
  task?: TaskContext;
  pollIntervalMs?: number;
  maxPolls?: number;
}

const DEFAULT_POLL_INTERVAL_MS = 2_000;
const DEFAULT_MAX_POLLS = 60;

/**
 * Orchestrates one-call image `submit` + runtime polling outside connectors.
 * When `task` is provided, the submission checkpoint persists any asynchronous `remoteTaskId`
 * so retries/restarts resume polling instead of re-submitting a second paid generation.
 */
export async function generateImageWithPolling(
  input: GenerateImageWithPollingInput,
): Promise<ImageOutput> {
  const submit = async (signal: AbortSignal, taskId?: string): Promise<ImageSubmitResult> => {
    try {
      if (input.image.submit) {
        return await input.image.submit(input.request, {
          signal,
          traceId: input.traceId,
          taskId,
        });
      }
      const output = await input.image.generate(input.request, {
        signal,
        traceId: input.traceId,
        taskId,
      });
      return {
        status: "completed",
        images: output.images,
        ...(output.taskId ? { taskId: output.taskId } : {}),
        ...(output.raw !== undefined ? { raw: output.raw } : {}),
      };
    } catch (error) {
      if (signal.aborted) throw error;
      // A lost/timed-out response for an Unsafe paid submission has an unknown outcome; preserve
      // that so TaskRunner marks it Unknown instead of treating it as a deterministic failure.
      if (error instanceof ConnectorError && error.outcome === ConnectorOutcome.Unknown) {
        throw new UnknownTaskOutcomeError(
          `图片生成提交结果未知：${describeConnectorError(error)}`,
          { cause: error },
        );
      }
      throw new Error(`图片生成提交失败：${describeConnectorError(error)}`, { cause: error });
    }
  };

  const submitted = input.task
    ? await input.task.run(
        {
          id: "submit",
          version: "1",
          input: input.request,
          effect: TaskEffect.Unsafe,
        },
        (signal, submitTask) => submit(signal, submitTask.taskId),
      )
    : await submit(input.signal, input.taskId);

  if (submitted.status === "completed") {
    return {
      images: submitted.images,
      ...(submitted.taskId ? { taskId: submitted.taskId } : {}),
      ...(submitted.raw !== undefined ? { raw: submitted.raw } : {}),
    };
  }

  if (!input.image.poll) {
    throw new Error("异步图片生成连接未实现 poll 查询能力");
  }

  const pollIntervalMs = Math.max(0, input.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS);
  const maxPolls = Math.max(1, input.maxPolls ?? DEFAULT_MAX_POLLS);
  for (let attempt = 1; attempt <= maxPolls; attempt += 1) {
    if (pollIntervalMs > 0) {
      await waitForPoll(pollIntervalMs, input.signal);
    }
    let polled;
    try {
      polled = await input.image.poll(submitted.taskId, {
        signal: input.signal,
        traceId: input.traceId,
        taskId: input.taskId,
      });
    } catch (error) {
      if (input.signal.aborted) throw error;
      throw new Error(`图片生成状态查询失败：${describeConnectorError(error)}`, { cause: error });
    }
    input.task?.emit("image.poll", {
      remoteTaskId: submitted.taskId,
      attempt,
      status: polled.status,
    });
    if (polled.status === "failed") {
      throw new Error(`图片生成任务失败：${polled.message}`);
    }
    if (polled.status === "completed") {
      return {
        images: polled.images,
        taskId: polled.taskId,
        ...(polled.raw !== undefined ? { raw: polled.raw } : {}),
      };
    }
  }
  throw new Error(`等待异步图片生成任务完成超时（taskId=${submitted.taskId}）`);
}

function waitForPoll(durationMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, durationMs);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
