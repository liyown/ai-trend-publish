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

export const cancelRun = (runId: string): Promise<RunDetail> =>
  parseJson(api.api.runs[":runId"].cancel.$post({ param: { runId } }));

export function runDiagnosticsFilename(runId: string): string {
  return `trendpublish-diagnostics-${runId.replace(/[^a-zA-Z0-9._-]+/g, "-")}.json`;
}

export function formatRunDiagnosticsBundle(
  runId: string,
  bundle: unknown,
): {
  filename: string;
  content: string;
} {
  return {
    filename: runDiagnosticsFilename(runId),
    content: JSON.stringify(bundle, null, 2),
  };
}

export async function downloadRunDiagnostics(runId: string): Promise<string> {
  const bundle = await parseJson<unknown>(
    api.api.runs[":runId"].diagnostics.$get({ param: { runId } }),
  );
  const { filename, content } = formatRunDiagnosticsBundle(runId, bundle);
  const blob = new Blob([content], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
  return filename;
}

export const retryRunDestination = (
  runId: string,
  destinationId: string,
): Promise<{ run: RunRecord }> =>
  parseJson(
    api.api.runs[":runId"].destinations[":destinationId"].retry.$post({
      param: { runId, destinationId },
    }),
  );

export type ReconcileDestinationResolution =
  | { outcome: "not_created" }
  | { outcome: "created"; externalId: string; url?: string };

export interface ReconcileDestinationInput {
  outcome: "not_created" | "created";
  externalId?: string;
  url?: string;
}

/** Validates the manual reconciliation form before calling the reconcile endpoint. */
export function buildReconcileResolution(
  input: ReconcileDestinationInput,
): ReconcileDestinationResolution {
  if (input.outcome === "not_created") return { outcome: "not_created" };
  const externalId = input.externalId?.trim() ?? "";
  if (!externalId) throw new Error("请填写渠道侧外部 ID");
  const url = input.url?.trim() ?? "";
  if (url) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error("链接必须是合法的 http(s) 地址");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("链接必须是合法的 http(s) 地址");
    }
  }
  return { outcome: "created", externalId, ...(url ? { url } : {}) };
}

export const reconcileRunDestination = (
  runId: string,
  destinationId: string,
  resolution: ReconcileDestinationResolution,
): Promise<{ status: string; run: RunRecord }> =>
  parseJson(
    api.api.runs[":runId"].destinations[":destinationId"].reconcile.$post({
      param: { runId, destinationId },
      json: resolution,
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
