import type {
  ChannelPublicationPreview,
  ModelStreamEvent,
  RunActivity,
  RunDetail,
  RunRecord,
} from "./types.ts";
import { api, parseJson } from "./client.ts";
import { openEventStream, type EventStreamOptions } from "./sse.ts";

export interface RunPage {
  items: RunRecord[];
  total: number;
  page: number;
  pageSize: number;
}

export const listRuns = (page = 1, pageSize = 20, planId?: string): Promise<RunPage> =>
  parseJson(
    api.api.runs.$get({
      query: {
        page: String(page),
        pageSize: String(pageSize),
        ...(planId ? { planId } : {}),
      },
    }),
  );

export const getRun = (runId: string): Promise<RunDetail> =>
  parseJson(api.api.runs[":runId"].$get({ param: { runId } }));

export const channelPublicationPreviewKey = (runId: string | null, sessionId: string | undefined) =>
  ["runs", runId, "sessions", sessionId, "preview"] as const;

export const getChannelPublicationPreview = (
  runId: string,
  sessionId: string,
): Promise<ChannelPublicationPreview> =>
  parseJson(
    api.api.runs[":runId"].sessions[":sessionId"].preview.$get({
      param: { runId, sessionId },
    }),
  );

export const listRunActivities = (
  runId: string,
  afterSequence = 0,
): Promise<{ activities: RunActivity[]; afterSequence: number }> =>
  parseJson(
    api.api.runs[":runId"].activities.$get({
      param: { runId },
      query: { afterSequence: String(afterSequence) },
    }),
  );

export const resumeRun = (runId: string): Promise<RunDetail> =>
  parseJson(api.api.runs[":runId"].resume.$post({ param: { runId } }));

export const retryRunDestination = (
  runId: string,
  destinationId: string,
): Promise<{ run: RunRecord }> =>
  parseJson(
    api.api.runs[":runId"].destinations[":destinationId"].retry.$post({
      param: { runId, destinationId },
    }),
  );

export function streamRunActivities(
  runId: string,
  options: EventStreamOptions<RunActivity> & { afterSequence?: number },
): Promise<void> {
  return openEventStream(
    `/api/runs/${encodeURIComponent(runId)}/events?afterSequence=${options.afterSequence ?? 0}`,
    options,
  );
}

export function streamRunModelOutput(
  runId: string,
  options: EventStreamOptions<ModelStreamEvent>,
): Promise<void> {
  return openEventStream(`/api/runs/${encodeURIComponent(runId)}/model-stream`, options);
}
