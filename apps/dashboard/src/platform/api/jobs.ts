import { JobType } from "@trendpublish/contracts";
import { api, parseJson } from "./client.ts";
import { openEventStream, type EventStreamOptions } from "./sse.ts";
import type { JobRecord, RuntimeEvent, TaskRecord } from "./types.ts";

export const listJobs = (
  page = 1,
  pageSize = 20,
): Promise<{ items: JobRecord[]; total: number; page: number; pageSize: number }> =>
  parseJson(
    api.api.jobs.$get({
      query: { page: String(page), pageSize: String(pageSize) },
    }),
  );

export const getJob = (jobId: string): Promise<{ job: JobRecord; tasks: TaskRecord[] }> =>
  parseJson(api.api.jobs[":jobId"].$get({ param: { jobId } }));

export const resumeJob = (job: Pick<JobRecord, "id" | "type">) => {
  if (job.type === JobType.RunAutomation) {
    return parseJson<{ job: JobRecord }>(
      api.api["automation-runs"][":jobId"].resume.$post({ param: { jobId: job.id } }),
    );
  }
  if (job.type === JobType.PublishContent) {
    return parseJson<{ job: JobRecord }>(
      api.api.publications[":jobId"].resume.$post({ param: { jobId: job.id } }),
    );
  }
  if (job.type === JobType.GenerateArticle || job.type === JobType.CompleteArticle) {
    return parseJson<{ job: JobRecord }>(
      api.api.articles[":jobId"].resume.$post({ param: { jobId: job.id } }),
    );
  }
  throw new Error(`任务类型 ${job.type} 不支持继续执行`);
};

export function streamJobEvents(
  jobId: string,
  options: EventStreamOptions<RuntimeEvent>,
): Promise<void> {
  return openEventStream(`/api/jobs/${encodeURIComponent(jobId)}/events`, options);
}
