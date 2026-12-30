import { expect, test } from "vitest";
import { WorkspaceKind } from "@trendpublish/contracts";
import { createWorkspaceEntity, MemoryWorkspaceRepository } from "#workspace";
import {
  finishJob,
  JobCancellationRegistry,
  JobStatus,
  MemoryJobStore,
  MemoryTaskStore,
} from "#runtime";
import { ArticleApplication } from "./article-application.ts";

test("cancelling a running generation aborts its task and finishes the job as cancelled", async () => {
  const workspace = new MemoryWorkspaceRepository();
  await workspace.save(
    WorkspaceKind.Identity,
    createWorkspaceEntity({
      id: "identity-cancel",
      name: "作者",
      enabled: true,
      positioning: "解释",
      audience: "读者",
      tone: "清晰",
      revision: 1,
    }),
  );
  await workspace.save(
    WorkspaceKind.ContentPlan,
    createWorkspaceEntity({
      id: "plan-cancel",
      name: "取消测试",
      enabled: true,
      identityId: "identity-cancel",
      knowledgeBaseIds: [],
      sourceIds: [],
      sourceTags: [],
      connections: { chat: "chat-1" },
      publishing: { destinations: [] },
    }),
  );
  const jobs = new MemoryJobStore();
  const tasks = new MemoryTaskStore();
  const cancellations = new JobCancellationRegistry();
  let markStarted: () => void = () => {};
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const application = new ArticleApplication({
    workspace,
    jobs,
    tasks,
    cancellations,
    planResolver: {
      async resolve(plan) {
        return {
          id: plan.id,
          revision: plan.revision,
          agent: {
            async produce() {
              (await tasks) === undefined ? undefined : Promise.resolve();
              return {} as never;
            },
          } as never,
        };
      },
    },
    pipeline: {
      async run(request) {
        await request.task.run(
          { id: "agent/wait", version: "1", input: { planId: request.plan.id } },
          async (signal) => {
            markStarted();
            return await new Promise<string>((_resolve, reject) => {
              if (signal.aborted) reject(signal.reason);
              else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
            });
          },
        );
        return {} as never;
      },
    } as never,
  });

  const generating = application.generate({ planId: "plan-cancel", requestedTopic: "测试" });
  await Promise.race([
    started,
    generating.then((job) => {
      throw new Error(`generation finished before start: ${job.status} ${job.error ?? ""}`);
    }),
  ]);
  const running = (await jobs.list()).find((job) => job.status === JobStatus.Running);
  expect(running).toBeTruthy();
  await jobs.update(
    finishJob(running!, JobStatus.Cancelled, { error: "用户取消运行" }, new Date()),
  );
  cancellations.cancel(running!.id);

  const finished = await generating;
  expect(finished.status).toBe(JobStatus.Cancelled);
  const records = await tasks.list(running!.id);
  expect(records[0]?.error).toBe("任务已取消");
});
